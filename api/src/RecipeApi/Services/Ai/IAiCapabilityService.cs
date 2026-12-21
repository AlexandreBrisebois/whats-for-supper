namespace RecipeApi.Services.Ai;

public enum AiCapabilityStatus
{
    Unconfigured,
    Paused,
    Active
}

public enum AiPausedReason
{
    LimitReached,
    ServiceUnavailable
}

public interface IAiCapabilityService
{
    AiCapabilityStatus Status { get; }
    AiPausedReason? PausedReason { get; }
    DateTimeOffset? CheckedAt { get; }
    bool IsActive { get; }
    Task<bool> RecordExceptionAsync(Exception ex, CancellationToken ct = default);
    Task<AiCapabilityStatus> CheckAgainAsync(CancellationToken ct = default);
}
