using RecipeApi.Dto;
using RecipeApi.Services;

namespace RecipeApi.Infrastructure;

public class SseEventPublisher : IScheduleEventPublisher
{
    private readonly SseConnectionManager _manager;
    private readonly VotingSession? _session;
    private readonly GroceryPresentationService? _presentation;

    public SseEventPublisher(SseConnectionManager manager, VotingSession? session = null, GroceryPresentationService? presentation = null)
    {
        _manager = manager;
        _session = session;
        _presentation = presentation;
    }

    public Task PublishSlotUpdatedAsync(DateOnly date, int status, SupperPlanDto plan, string? excludeConnectionId = null, Guid? occurrenceId = null, long revision = 0)
        => PublishAndRefreshAsync("slot_updated", new
        {
            date = date.ToString("yyyy-MM-dd"),
            plan,
            status,
            occurrenceId,
            revision
        }, excludeConnectionId, DeploymentCalendar.Monday(date));

    public Task PublishWeekUpdatedAsync(ScheduleDays schedule, string? excludeConnectionId = null)
        => PublishAndRefreshAsync(
            "week_updated",
            new { schedule },
            excludeConnectionId, schedule.WeekStartDate);

    public Task PublishVotingSessionUpdatedAsync(VotingSessionSnapshot session)
        => _manager.BroadcastAsync("voting_session_updated", new { session });

    public Task PublishVoteUpdatedAsync(Guid recipeId, int voteCount, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("vote_updated", new { recipeId, voteCount }, excludeConnectionId);

    public Task PublishSmartDefaultsUpdatedAsync(int weekOffset, SmartDefaultsDto defaults, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("smart_defaults_updated", new { weekOffset, defaults }, excludeConnectionId);

    public Task PublishFillTheGapInvalidatedAsync(int weekOffset, DateOnly weekStartDate, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("fill_the_gap_invalidated", new { weekOffset, weekStartDate }, excludeConnectionId);

    public Task PublishDemoResetAsync(Guid generation)
        => _manager.BroadcastAsync("demo_reset", new { generation });

    public Task PublishAllSuggestionsInvalidatedAsync()
        => PublishAndRefreshAsync("fill_the_gap_invalidated", new { allWeeks = true });

    public Task PublishRecipeReadyAsync(Guid recipeId, string name, string? imageUrl, string? excludeConnectionId = null, bool isSuspectedDuplicate = false)
        => _manager.BroadcastAsync("recipe_ready", new { recipeId, name, imageUrl, isSuspectedDuplicate }, excludeConnectionId);

    public Task PublishRecipeSearchableAsync(Guid recipeId, string name, bool isSuspectedDuplicate = false, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("recipe_searchable", new { recipeId, name, isSuspectedDuplicate }, excludeConnectionId);

    public Task PublishRecipeEnrichedAsync(Guid recipeId, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("recipe_enriched", new { recipeId }, excludeConnectionId);

    public Task PublishRecipeEnrichmentFailedAsync(Guid recipeId, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("recipe_enrichment_failed", new { recipeId }, excludeConnectionId);

    public Task PublishHeroUpdatedAsync(Guid recipeId, string? etag, DateTimeOffset updatedAt)
        => _manager.BroadcastAsync("hero_updated", new { recipeId, etag, updatedAt });

    public Task PublishCaptureStepUpdatedAsync(Guid workflowInstanceId, Guid? recipeId, string stepName, string? stepLabel, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("capture_step_updated", new { workflowInstanceId, recipeId, stepName, stepLabel }, excludeConnectionId);

    public Task PublishRecipeFailedAsync(Guid recipeId, Guid workflowInstanceId, string errorMessage, string failedStep, object? partialData, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("recipe_failed", new
        {
            recipeId,
            workflowInstanceId,
            errorMessage,
            failedStep,
            partialData
        }, excludeConnectionId);

    public Task PublishGroceryUpdatedAsync(int weekOffset, Dictionary<string, bool> groceryState, DateOnly weekStartDate, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("grocery_updated", new { weekOffset, weekStartDate, groceryState }, excludeConnectionId);

    public async Task PublishGroceryRowsUpdatedAsync(int weekOffset, GroceryMutationResult snapshot, string? excludeConnectionId = null)
    {
        if (_presentation is not null) snapshot = await _presentation.DecorateAsync(snapshot);
        await _manager.BroadcastAsync("grocery_updated", new
        {
            weekOffset,
            weekStartDate = snapshot.WeekStartDate,
            groceryListVersion = snapshot.ListVersion,
            groceryState = snapshot.Checks,
            groceryItems = snapshot.Rows,
            presentationVersion = snapshot.PresentationVersion,
            presentationEpoch = snapshot.PresentationEpoch,
        }, excludeConnectionId);
    }

    public Task PublishGroceryExtrasUpdatedAsync(DateOnly weekStartDate, IReadOnlyList<GroceryExtraDto> groceryExtras, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("grocery_extras_updated", new
        {
            weekStartDate,
            groceryExtras = groceryExtras.Select(x => new
            {
                id = x.Id,
                lineageId = x.LineageId,
                occurrenceWeekStartDate = x.OccurrenceWeekStartDate,
                name = x.Name,
                normalizedKey = x.NormalizedKey,
                grocerySection = x.GrocerySection,
                @checked = x.Checked,
                version = x.Version,
                source = x.Source,
                readOnly = x.ReadOnly
            })
        }, excludeConnectionId);

    public Task PublishHostingUpdatedAsync(Guid occasionId, DateOnly supperDate, DateOnly weekStartDate, long? revision, int occasionVersion, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("hosting_updated", new
        {
            occasionId,
            supperDate = supperDate.ToString("yyyy-MM-dd"),
            weekStartDate = weekStartDate.ToString("yyyy-MM-dd"),
            revision,
            occasionVersion
        }, excludeConnectionId);

    public Task PublishWeekUpdatedWithoutVotingRefreshAsync(ScheduleDays schedule, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("week_updated", new { schedule }, excludeConnectionId);

    public Task PublishAiStatusChangedAsync(string aiStatus, string? aiPausedReason = null, string? excludeConnectionId = null)
        => _manager.BroadcastAsync("ai_status_changed", new { aiStatus, aiPausedReason }, excludeConnectionId);

    private async Task PublishAndRefreshAsync(string eventType, object payload, string? excludeConnectionId = null, DateOnly? affectedWeek = null)
    {
        await _manager.BroadcastAsync(eventType, payload, excludeConnectionId);
        if (_session is not null) await _session.RefreshAfterMutationAsync(affectedWeek);
    }

}
