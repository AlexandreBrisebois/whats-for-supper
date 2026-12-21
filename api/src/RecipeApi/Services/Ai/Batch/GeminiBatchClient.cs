using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Google.GenAI;
using Google.GenAI.Types;
using Microsoft.Extensions.Options;
using RecipeApi.Models;
using File = System.IO.File;

namespace RecipeApi.Services.Ai.Batch;

[method: ActivatorUtilitiesConstructor]
public sealed class GeminiBatchClient(
    IHttpClientFactory httpClientFactory,
    IOptions<GeminiOptions> options,
    DemoModeOptions demoMode,
    IAiCapabilityService aiCapability) : IGeminiBatchClient
{
    public GeminiBatchClient(
        IHttpClientFactory httpClientFactory,
        IOptions<GeminiOptions> options,
        DemoModeOptions demoMode)
        : this(httpClientFactory, options, demoMode, ActiveAiCapabilityService.Instance)
    {
    }
    private const string HttpClientName = "gemini-batch";
    private const int TimeoutMilliseconds = 600_000;
    private readonly GeminiOptions _options = options.Value;

    public async Task<string> UploadRequestsAsync(string displayName, IAsyncEnumerable<GeminiBatchRequest> requests, CancellationToken ct)
    {
        demoMode.EnsureAiAvailable();
        var path = TemporaryPath();
        try
        {
            await using (var stream = File.Create(path))
                await foreach (var request in requests.WithCancellation(ct))
                    GeminiBatchJsonl.WriteRequest(stream, request);

            var uploaded = await CallAsync(client => client.Files.UploadAsync(
                path, new UploadFileConfig { MimeType = "application/jsonl", DisplayName = displayName }, ct));
            return uploaded.Name ?? throw new InvalidDataException("Gemini accepted the batch input without naming the file.");
        }
        finally { File.Delete(path); }
    }

    public async Task<string> CreateContentJobAsync(string modelId, string inputFileName, string displayName, CancellationToken ct)
    {
        var job = await CallAsync(client => client.Batches.CreateAsync(
            modelId,
            new BatchJobSource { FileName = inputFileName },
            new CreateBatchJobConfig { DisplayName = displayName },
            ct));
        return job.Name ?? throw new InvalidDataException("Gemini created a batch job without naming it.");
    }

    public async Task<string> CreateEmbeddingJobAsync(string modelId, IReadOnlyList<GeminiBatchRequest> requests, string displayName, CancellationToken ct)
    {
        var model = modelId.StartsWith("models/", StringComparison.Ordinal) ? modelId : "models/" + modelId;
        using var content = JsonContent.Create(new
        {
            batch = new
            {
                displayName,
                inputConfig = new
                {
                    requests = new
                    {
                        requests = requests.Select(x => new
                        {
                            request = new
                            {
                                model,
                                content = new { parts = new[] { new { text = x.Text } } },
                                outputDimensionality = _options.EmbeddingDimensions
                            },
                            metadata = new { key = x.Key }
                        })
                    }
                }
            }
        });
        using var job = await SendAsync(HttpMethod.Post, $"{model}:asyncBatchEmbedContent", content, ct);
        return job.RootElement.GetProperty("name").GetString()
            ?? throw new InvalidDataException("Gemini created an embedding batch job without naming it.");
    }

    public async Task<GeminiBatchJobState> GetJobAsync(string jobName, CancellationToken ct)
    {
        var job = await CallAsync(client => client.Batches.GetAsync(jobName, cancellationToken: ct));
        return new(MapStatus(job.State), job.Dest?.FileName, job.Error?.Message);
    }

    public async IAsyncEnumerable<GeminiBatchResult> ReadContentResultsAsync(
        string outputFileName, [EnumeratorCancellation] CancellationToken ct)
    {
        demoMode.EnsureAiAvailable();
        var path = TemporaryPath();
        try
        {
            await CallAsync(async client =>
            {
                await client.Files.DownloadToFileAsync(outputFileName, path, cancellationToken: ct);
                return true;
            });
            await foreach (var line in File.ReadLinesAsync(path, ct))
                if (!string.IsNullOrWhiteSpace(line))
                    yield return GeminiBatchJsonl.ReadContentResult(line);
        }
        finally { File.Delete(path); }
    }

    public async IAsyncEnumerable<GeminiBatchResult> ReadEmbeddingResultsAsync(
        string jobName, [EnumeratorCancellation] CancellationToken ct)
    {
        using var job = await SendAsync(HttpMethod.Get, jobName, null, ct);
        foreach (var entry in job.RootElement.GetProperty("response").GetProperty("inlinedResponses")
            .GetProperty("inlinedResponses").EnumerateArray())
            yield return GeminiBatchJsonl.ReadEmbeddingResult(entry);
    }

    public Task DeleteFileAsync(string fileName, CancellationToken ct) =>
        DeleteAsync(client => client.Files.DeleteAsync(fileName, cancellationToken: ct));

    public Task DeleteJobAsync(string jobName, CancellationToken ct) =>
        DeleteAsync(client => client.Batches.DeleteAsync(jobName, cancellationToken: ct));

    private async Task DeleteAsync<T>(Func<Client, Task<T>> delete)
    {
        try { await CallAsync(delete); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound) { }
    }

    private async Task<T> CallAsync<T>(Func<Client, Task<T>> call)
    {
        demoMode.EnsureAiAvailable();
        EnsureAiActive();
        using var client = new Client(
            apiKey: _options.ApiKey,
            httpOptions: new HttpOptions { Timeout = TimeoutMilliseconds },
            clientOptions: new ClientOptions
            {
                HttpClientFactory = () =>
                {
                    var http = httpClientFactory.CreateClient(HttpClientName);
                    http.Timeout = Timeout.InfiniteTimeSpan;
                    return http;
                }
            });
        try { return await call(client); }
        catch (ApiException ex)
        {
            await aiCapability.RecordExceptionAsync(ex);
            throw new HttpRequestException(ex.Message, ex, (HttpStatusCode)ex.StatusCode);
        }
        catch (Exception ex)
        {
            await aiCapability.RecordExceptionAsync(ex);
            throw;
        }
    }

    private async Task<JsonDocument> SendAsync(HttpMethod method, string resource, HttpContent? content, CancellationToken ct)
    {
        demoMode.EnsureAiAvailable();
        EnsureAiActive();
        using var client = httpClientFactory.CreateClient(HttpClientName);
        client.Timeout = TimeSpan.FromMilliseconds(TimeoutMilliseconds);
        var origin = new Uri(new Uri(_options.Endpoint).GetLeftPart(UriPartial.Authority));
        using var request = new HttpRequestMessage(method, new Uri(origin, "/v1beta/" + resource)) { Content = content };
        request.Headers.Add("x-goog-api-key", _options.ApiKey);
        using var response = await client.SendAsync(request, ct);
        if (!response.IsSuccessStatusCode)
        {
            var body = await response.Content.ReadAsStringAsync(ct);
            var ex = new HttpRequestException($"Gemini batch request failed with status {response.StatusCode}: {body}", null, response.StatusCode);
            await aiCapability.RecordExceptionAsync(ex, ct);
            throw ex;
        }
        return await JsonDocument.ParseAsync(await response.Content.ReadAsStreamAsync(ct), cancellationToken: ct);
    }

    private void EnsureAiActive()
    {
        if (!aiCapability.IsActive)
            throw new InvalidOperationException($"Gemini batch calls are unavailable while AI status is {aiCapability.Status}.");
    }

    private static string TemporaryPath() => Path.Combine(Path.GetTempPath(), $"gemini-batch-{Guid.NewGuid():N}.jsonl");

    private static string MapStatus(JobState? state)
    {
        if (state == JobState.JobStateSucceeded) return AiBatchJobStatus.Succeeded;
        if (state == JobState.JobStatePartiallySucceeded) return AiBatchJobStatus.PartiallySucceeded;
        if (state == JobState.JobStateFailed) return AiBatchJobStatus.Failed;
        if (state == JobState.JobStateCancelled) return AiBatchJobStatus.Cancelled;
        if (state == JobState.JobStateExpired) return AiBatchJobStatus.Expired;
        if (state == JobState.JobStatePending || state == JobState.JobStateQueued) return AiBatchJobStatus.Submitted;
        return AiBatchJobStatus.Running;
    }
}
