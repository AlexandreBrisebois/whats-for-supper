namespace RecipeApi.Services.Ai.Batch;

public sealed record AiBatchEnqueueRequest(
    string JobKind,
    string ModelId,
    string CoalescingProfile,
    Guid RecipeId,
    string Text)
{
    public int? OriginalImageIndex { get; init; }
    public Guid? WorkflowInstanceId { get; init; }
    public Guid? WorkflowTaskId { get; init; }
    public string? SourceFingerprint { get; init; }
}

internal sealed record AiBatchItemPayload(string Text, int? OriginalImageIndex, long EstimatedBytes);

public sealed record AiBatchFlushResult(int FlushedBuckets, int FlushedItems);

public enum AiBatchPromotionStatus { Promoted, NotFound, NotPromotable }

public sealed record AiBatchPromotionResult(AiBatchPromotionStatus Status, Guid? RecipeId = null);
