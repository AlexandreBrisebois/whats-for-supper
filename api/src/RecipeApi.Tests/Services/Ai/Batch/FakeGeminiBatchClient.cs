using System.Runtime.CompilerServices;
using RecipeApi.Models;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Tests.Services.Ai.Batch;

internal sealed class FakeGeminiBatchClient : IGeminiBatchClient
{
    private int _sequence;

    public List<string> Calls { get; } = [];
    public List<GeminiBatchRequest> Sent { get; } = [];
    public HashSet<string> Files { get; } = [];
    public HashSet<string> Jobs { get; } = [];
    public GeminiBatchJobState State { get; set; } = new(AiBatchJobStatus.Submitted);
    public Func<GeminiBatchRequest, GeminiBatchResult?> Answer { get; set; } = x => new(x.Key) { Image = [1] };
    public Func<string, Task> BeforeCall { get; set; } = _ => Task.CompletedTask;

    public void Complete(string status = AiBatchJobStatus.Succeeded) => State = new(status, "files/batch-out");

    public async Task<string> UploadRequestsAsync(string displayName, IAsyncEnumerable<GeminiBatchRequest> requests, CancellationToken ct)
    {
        await RecordAsync("upload");
        await foreach (var request in requests.WithCancellation(ct)) Sent.Add(request);
        var name = $"files/in-{++_sequence}";
        Files.Add(name);
        return name;
    }

    public async Task<string> CreateContentJobAsync(string modelId, string inputFileName, string displayName, CancellationToken ct)
    {
        await RecordAsync("create");
        return AddJob();
    }

    public async Task<string> CreateEmbeddingJobAsync(string modelId, IReadOnlyList<GeminiBatchRequest> requests, string displayName, CancellationToken ct)
    {
        await RecordAsync("create");
        Sent.AddRange(requests);
        return AddJob();
    }

    public async Task<GeminiBatchJobState> GetJobAsync(string jobName, CancellationToken ct)
    {
        await RecordAsync("get");
        return State;
    }

    public async IAsyncEnumerable<GeminiBatchResult> ReadContentResultsAsync(string outputFileName, [EnumeratorCancellation] CancellationToken ct)
    {
        await RecordAsync("read-content");
        foreach (var result in Sent.Select(Answer).OfType<GeminiBatchResult>()) yield return result;
    }

    public async IAsyncEnumerable<GeminiBatchResult> ReadEmbeddingResultsAsync(string jobName, [EnumeratorCancellation] CancellationToken ct)
    {
        await RecordAsync("read-embeddings");
        foreach (var result in Sent.Select(Answer).OfType<GeminiBatchResult>()) yield return result;
    }

    public async Task DeleteFileAsync(string fileName, CancellationToken ct)
    {
        await RecordAsync("delete-file");
        Files.Remove(fileName);
    }

    public async Task DeleteJobAsync(string jobName, CancellationToken ct)
    {
        await RecordAsync("delete-job");
        Jobs.Remove(jobName);
    }

    private string AddJob()
    {
        var name = $"batches/{++_sequence}";
        Jobs.Add(name);
        return name;
    }

    private Task RecordAsync(string call)
    {
        Calls.Add(call);
        return BeforeCall(call);
    }
}
