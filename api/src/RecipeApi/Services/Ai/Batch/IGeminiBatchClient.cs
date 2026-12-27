namespace RecipeApi.Services.Ai.Batch;

public interface IGeminiBatchClient
{
    Task<string> UploadRequestsAsync(string displayName, IAsyncEnumerable<GeminiBatchRequest> requests, CancellationToken ct);
    Task<string> CreateContentJobAsync(string modelId, string inputFileName, string displayName, CancellationToken ct);
    Task<string> CreateEmbeddingJobAsync(string modelId, IReadOnlyList<GeminiBatchRequest> requests, string displayName, CancellationToken ct);
    Task<GeminiBatchJobState> GetJobAsync(string jobName, CancellationToken ct);
    IAsyncEnumerable<GeminiBatchResult> ReadContentResultsAsync(string outputFileName, CancellationToken ct);
    IAsyncEnumerable<GeminiBatchResult> ReadEmbeddingResultsAsync(string jobName, CancellationToken ct);
    Task DeleteFileAsync(string fileName, CancellationToken ct);
    Task DeleteJobAsync(string jobName, CancellationToken ct);
}

public sealed record GeminiBatchRequest(string Key, string Text, byte[]? Image = null, string? ImageMimeType = null, bool IncludeImageConfig = true);

public sealed record GeminiBatchJobState(string Status, string? OutputFileName = null, string? ErrorMessage = null);

public sealed record GeminiBatchResult(string Key)
{
    public byte[]? Image { get; init; }
    public string? ImageMimeType { get; init; }
    public float[]? Embedding { get; init; }
    public string? Text { get; init; }
    public string? Error { get; init; }
}
