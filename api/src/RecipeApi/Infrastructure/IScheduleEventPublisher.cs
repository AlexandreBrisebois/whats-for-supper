using RecipeApi.Dto;

namespace RecipeApi.Infrastructure;

public interface IScheduleEventPublisher
{
    Task PublishSlotUpdatedAsync(DateOnly date, int status, SupperPlanDto plan, string? excludeConnectionId = null, Guid? occurrenceId = null, long revision = 0);
    Task PublishWeekUpdatedAsync(ScheduleDays schedule, string? excludeConnectionId = null);
    Task PublishVotingSessionUpdatedAsync(VotingSessionSnapshot session) => Task.CompletedTask;
    Task PublishVoteUpdatedAsync(Guid recipeId, int voteCount, string? excludeConnectionId = null);
    Task PublishSmartDefaultsUpdatedAsync(int weekOffset, SmartDefaultsDto defaults, string? excludeConnectionId = null);
    Task PublishFillTheGapInvalidatedAsync(int weekOffset, DateOnly weekStartDate, string? excludeConnectionId = null);
    Task PublishAllSuggestionsInvalidatedAsync();
    Task PublishDemoResetAsync(Guid generation) => Task.CompletedTask;
    Task PublishRecipeReadyAsync(Guid recipeId, string name, string? imageUrl, string? excludeConnectionId = null, bool isSuspectedDuplicate = false);
    Task PublishRecipeSearchableAsync(Guid recipeId, string name, bool isSuspectedDuplicate = false, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishRecipeEnrichedAsync(Guid recipeId, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishRecipeEnrichmentFailedAsync(Guid recipeId, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishHeroUpdatedAsync(Guid recipeId, string? etag, DateTimeOffset updatedAt)
        => Task.CompletedTask;
    Task PublishCaptureStepUpdatedAsync(Guid workflowInstanceId, Guid? recipeId, string stepName, string? stepLabel, string? excludeConnectionId = null)
        => Task.CompletedTask;

    Task PublishRecipeFailedAsync(Guid recipeId, Guid workflowInstanceId, string errorMessage, string failedStep, object? partialData, string? excludeConnectionId = null);

    Task PublishGroceryUpdatedAsync(int weekOffset, Dictionary<string, bool> groceryState, DateOnly weekStartDate, string? excludeConnectionId = null);
    Task PublishGroceryRowsUpdatedAsync(int weekOffset, GroceryMutationResult snapshot, string? excludeConnectionId = null)
        => PublishGroceryUpdatedAsync(weekOffset, snapshot.Checks, snapshot.WeekStartDate, excludeConnectionId);
    Task PublishGroceryExtrasUpdatedAsync(DateOnly weekStartDate, IReadOnlyList<GroceryExtraDto> groceryExtras, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishHostingUpdatedAsync(Guid occasionId, DateOnly supperDate, DateOnly weekStartDate, long? revision, int occasionVersion, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishWeekUpdatedWithoutVotingRefreshAsync(ScheduleDays schedule, string? excludeConnectionId = null)
        => Task.CompletedTask;
    Task PublishAiStatusChangedAsync(string aiStatus, string? aiPausedReason = null, string? excludeConnectionId = null)
        => Task.CompletedTask;
}
