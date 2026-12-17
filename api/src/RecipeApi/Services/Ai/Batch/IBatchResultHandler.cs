using RecipeApi.Models;

namespace RecipeApi.Services.Ai.Batch;

public interface IBatchResultHandler
{
    string JobKind { get; }
    Task<BatchItemOutcome> HandleAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct);
}

public sealed record BatchItemOutcome
{
    private BatchItemOutcome(string status) => Status = status;

    public string Status { get; }
    public object? TaskResult { get; private init; }
    public string? Error { get; private init; }
    public Func<CancellationToken, Task>? AfterCommit { get; init; }

    public static BatchItemOutcome Succeeded(object? taskResult = null) => new(AiBatchItemStatus.Succeeded) { TaskResult = taskResult };
    public static BatchItemOutcome Superseded(object? taskResult = null) => new(AiBatchItemStatus.Superseded) { TaskResult = taskResult };
    public static BatchItemOutcome Failed(string error) => new(AiBatchItemStatus.Failed) { Error = error };
}
