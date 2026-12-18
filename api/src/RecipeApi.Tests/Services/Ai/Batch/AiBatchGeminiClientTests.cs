using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Options;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using Xunit;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchGeminiClientTests : IDisposable
{
    private readonly GeminiWire _wire = new();
    private readonly GeminiBatchClient _client;

    public AiBatchGeminiClientTests() => _client = CreateClient(demo: false);

    public void Dispose() => _wire.Dispose();

    [Fact]
    public async Task Upload_StreamsOneJsonLinePerRequestAndReturnsTheFileName()
    {
        _wire.Reply(HttpMethod.Post, "/upload/", "{}", ("X-Goog-Upload-URL", "https://generativelanguage.googleapis.com/finalize"), ("X-Goog-Upload-Status", "active"));
        _wire.Reply(HttpMethod.Post, "/finalize", """{"file":{"name":"files/in-1","state":"ACTIVE"}}""", ("X-Goog-Upload-Status", "final"));

        var name = await _client.UploadRequestsAsync("job-1", new[]
        {
            new GeminiBatchRequest("a", "Plate \"it\"\nnicely", [1, 2, 3], "image/jpeg"),
            new GeminiBatchRequest("b", "Summary")
        }.ToAsyncEnumerable(), CancellationToken.None);

        Assert.Equal("files/in-1", name);
        Assert.Equal("application/jsonl", _wire.Requests[0].Headers["X-Goog-Upload-Header-Content-Type"]);
        var lines = _wire.Requests[1].Body.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(2, lines.Length);
        var first = JsonDocument.Parse(lines[0]).RootElement;
        Assert.Equal("a", first.GetProperty("key").GetString());
        var request = first.GetProperty("request");
        var parts = request.GetProperty("contents")[0].GetProperty("parts");
        Assert.Equal("user", request.GetProperty("contents")[0].GetProperty("role").GetString());
        Assert.Equal("Plate \"it\"\nnicely", parts[0].GetProperty("text").GetString());
        Assert.Equal("image/jpeg", parts[1].GetProperty("inlineData").GetProperty("mimeType").GetString());
        Assert.Equal([1, 2, 3], parts[1].GetProperty("inlineData").GetProperty("data").GetBytesFromBase64());
        Assert.False(request.GetProperty("generationConfig").TryGetProperty("maxOutputTokens", out _));
        var thinking = request.GetProperty("generationConfig").GetProperty("thinkingConfig");
        Assert.Equal("minimal", thinking.GetProperty("thinkingLevel").GetString());
        Assert.False(thinking.TryGetProperty("thinkingBudget", out _));
        Assert.False(thinking.TryGetProperty("includeThoughts", out _));
        Assert.Equal(1, JsonDocument.Parse(lines[1]).RootElement.GetProperty("request").GetProperty("contents")[0].GetProperty("parts").GetArrayLength());
    }

    [Fact]
    public async Task ContentJob_IsCreatedFromTheUploadedFile()
    {
        _wire.Reply(HttpMethod.Post, ":batchGenerateContent", """{"name":"batches/hero-1","metadata":{"state":"BATCH_STATE_PENDING"}}""");

        Assert.Equal("batches/hero-1", await _client.CreateContentJobAsync("gemini-nano-banana-3", "files/in-1", "job-1", CancellationToken.None));

        var batch = JsonDocument.Parse(_wire.Requests.Single().Body).RootElement.GetProperty("batch");
        Assert.Equal("files/in-1", batch.GetProperty("inputConfig").GetProperty("fileName").GetString());
        Assert.Equal("job-1", batch.GetProperty("displayName").GetString());
    }

    [Fact]
    public async Task EmbeddingJob_SendsInlineRequestsKeyedByItem()
    {
        _wire.Reply(HttpMethod.Post, "/v1beta/models/gemini-embedding-2:asyncBatchEmbedContent", """{"name":"batches/e-1"}""");

        var name = await _client.CreateEmbeddingJobAsync("gemini-embedding-2", [new("e1", "Chili"), new("e2", "Soup")], "job-1", CancellationToken.None);

        Assert.Equal("batches/e-1", name);
        var sent = _wire.Requests.Single();
        Assert.Equal("test-key", sent.Headers["x-goog-api-key"]);
        Assert.DoesNotContain("test-key", sent.Uri, StringComparison.Ordinal);
        var entries = JsonDocument.Parse(sent.Body).RootElement.GetProperty("batch").GetProperty("inputConfig").GetProperty("requests").GetProperty("requests");
        Assert.Equal(["e1", "e2"], entries.EnumerateArray().Select(x => x.GetProperty("metadata").GetProperty("key").GetString()));
        var request = entries[0].GetProperty("request");
        Assert.Equal("models/gemini-embedding-2", request.GetProperty("model").GetString());
        Assert.Equal("Chili", request.GetProperty("content").GetProperty("parts")[0].GetProperty("text").GetString());
        Assert.Equal(1536, request.GetProperty("outputDimensionality").GetInt32());
    }

    [Theory]
    [InlineData("BATCH_STATE_PENDING", AiBatchJobStatus.Submitted)]
    [InlineData("BATCH_STATE_RUNNING", AiBatchJobStatus.Running)]
    [InlineData("BATCH_STATE_SUCCEEDED", AiBatchJobStatus.Succeeded)]
    [InlineData("BATCH_STATE_FAILED", AiBatchJobStatus.Failed)]
    [InlineData("BATCH_STATE_CANCELLED", AiBatchJobStatus.Cancelled)]
    [InlineData("BATCH_STATE_EXPIRED", AiBatchJobStatus.Expired)]
    public async Task JobState_MapsProviderStates(string state, string expected)
    {
        _wire.Reply(HttpMethod.Get, "batches/hero-1",
            $$"""{"name":"batches/hero-1","metadata":{"state":"{{state}}","output":{"responsesFile":"files/batch-out"} } }""");

        var job = await _client.GetJobAsync("batches/hero-1", CancellationToken.None);

        Assert.Equal(expected, job.Status);
        Assert.Equal("files/batch-out", job.OutputFileName);
    }

    [Fact]
    public async Task ContentResults_SkipThoughtImagesAndReportLinesWithoutAFinalImage()
    {
        var draft = Convert.ToBase64String([1]);
        var final = Convert.ToBase64String([9, 9]);
        _wire.Reply(HttpMethod.Get, ":download", string.Join('\n',
            $$$"""{"key":"a","response":{"candidates":[{"content":{"parts":[{"thought":true,"text":"hm"},{"thought":true,"inlineData":{"mimeType":"image/png","data":"{{{draft}}}"}},{"inlineData":{"mimeType":"image/jpeg","data":"{{{final}}}"}}]}}]}}""",
            $$$"""{"key":"b","response":{"candidates":[{"content":{"parts":[{"thought":true,"inlineData":{"mimeType":"image/png","data":"{{{draft}}}"}},{"text":"I cannot draw that."}]}}]}}""",
            """{"key":"c","error":{"code":3,"message":"Unsupported photo"}}""",
            """{"key":"d","response":{"promptFeedback":{"blockReason":"SAFETY"}}}""",
            ""));

        var results = await _client.ReadContentResultsAsync("files/batch-out", CancellationToken.None).ToListAsync();

        Assert.Equal(["a", "b", "c", "d"], results.Select(x => x.Key));
        Assert.Equal([9, 9], results[0].Image);
        Assert.Equal("image/jpeg", results[0].ImageMimeType);
        Assert.Null(results[0].Error);
        Assert.Null(results[1].Image);
        Assert.Equal("I cannot draw that.", results[1].Text);
        Assert.Equal("Unsupported photo", results[2].Error);
        Assert.Null(results[3].Image);
    }

    [Fact]
    public async Task EmbeddingResults_AreReadInlineWithTheirKeys()
    {
        _wire.Reply(HttpMethod.Get, "/v1beta/batches/e-1",
            """{"name":"batches/e-1","response":{"inlinedResponses":{"inlinedResponses":[{"response":{"embedding":{"values":[0.5,-0.25]}},"metadata":{"key":"e1"}},{"error":{"message":"Too long"},"metadata":{"key":"e2"}}]}}}""");

        var results = await _client.ReadEmbeddingResultsAsync("batches/e-1", CancellationToken.None).ToListAsync();

        Assert.Equal([0.5f, -0.25f], results[0].Embedding!);
        Assert.Equal("e2", results[1].Key);
        Assert.Equal("Too long", results[1].Error);
    }

    [Fact]
    public async Task Deletion_TreatsAnAlreadyDeletedResourceAsDone()
    {
        _wire.Reply(HttpMethod.Delete, "files/in-1", "{}");
        _wire.Fail(HttpMethod.Delete, "batches/hero-1", HttpStatusCode.NotFound);

        await _client.DeleteFileAsync("files/in-1", CancellationToken.None);
        await _client.DeleteJobAsync("batches/hero-1", CancellationToken.None);

        Assert.Equal(2, _wire.Requests.Count);
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable)]
    [InlineData(HttpStatusCode.BadRequest)]
    public async Task ProviderFailure_SurfacesItsHttpStatus(HttpStatusCode status)
    {
        _wire.Fail(HttpMethod.Get, "batches/hero-1", status);
        _wire.Fail(HttpMethod.Post, ":asyncBatchEmbedContent", status);

        var content = await Assert.ThrowsAsync<HttpRequestException>(() => _client.GetJobAsync("batches/hero-1", CancellationToken.None));
        var embedding = await Assert.ThrowsAsync<HttpRequestException>(() =>
            _client.CreateEmbeddingJobAsync("gemini-embedding-2", [new("e1", "Chili")], "job-1", CancellationToken.None));

        Assert.Equal(status, content.StatusCode);
        Assert.Equal(status, embedding.StatusCode);
    }

    [Fact]
    public async Task DemoMode_MakesNoOutboundCalls()
    {
        var client = CreateClient(demo: true);
        var ct = CancellationToken.None;
        Func<Task>[] calls =
        [
            () => client.UploadRequestsAsync("job", AsyncEnumerable.Empty<GeminiBatchRequest>(), ct),
            () => client.CreateContentJobAsync("models/hero", "files/in-1", "job", ct),
            () => client.CreateEmbeddingJobAsync("embedding", [], "job", ct),
            () => client.GetJobAsync("batches/1", ct),
            () => client.ReadContentResultsAsync("files/out", ct).ToListAsync().AsTask(),
            () => client.ReadEmbeddingResultsAsync("batches/1", ct).ToListAsync().AsTask(),
            () => client.DeleteFileAsync("files/in-1", ct),
            () => client.DeleteJobAsync("batches/1", ct)
        ];

        foreach (var call in calls) await Assert.ThrowsAsync<DemoAiUnavailableException>(call);

        Assert.Empty(_wire.Requests);
    }

    private GeminiBatchClient CreateClient(bool demo) => new(
        _wire,
        Options.Create(new GeminiOptions { ApiKey = "test-key" }),
        new DemoModeOptions(new ConfigurationBuilder()
            .AddInMemoryCollection([new("DEMO_MODE", demo ? "true" : "false")]).Build()));

    private sealed record SentRequest(string Uri, string Body, Dictionary<string, string> Headers);

    private sealed class GeminiWire : HttpMessageHandler, IHttpClientFactory
    {
        private readonly List<(HttpMethod Method, string Fragment, Func<HttpResponseMessage> Respond)> _routes = [];
        public List<SentRequest> Requests { get; } = [];

        public HttpClient CreateClient(string name) => new(this, disposeHandler: false);

        public void Reply(HttpMethod method, string fragment, string body, params (string Name, string Value)[] headers) =>
            _routes.Add((method, fragment, () => Respond(HttpStatusCode.OK, body, headers)));

        public void Fail(HttpMethod method, string fragment, HttpStatusCode status) =>
            _routes.Add((method, fragment, () => Respond(status,
                $$"""{"error":{"code":{{(int)status}},"message":"provider says no","status":"{{status}}"} }""", [])));

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var uri = request.RequestUri!.ToString();
            var body = request.Content is null ? "" : await request.Content.ReadAsStringAsync(cancellationToken);
            Requests.Add(new(uri, body, request.Headers.ToDictionary(x => x.Key, x => string.Join(",", x.Value), StringComparer.OrdinalIgnoreCase)));
            var route = _routes.FirstOrDefault(x => x.Method == request.Method && uri.Contains(x.Fragment, StringComparison.Ordinal));
            Assert.True(route.Respond is not null, $"Unexpected provider call: {request.Method} {uri}");
            return route.Respond();
        }

        private static HttpResponseMessage Respond(HttpStatusCode status, string body, (string Name, string Value)[] headers)
        {
            var response = new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
            foreach (var (name, value) in headers) response.Headers.Add(name, value);
            return response;
        }
    }
}
