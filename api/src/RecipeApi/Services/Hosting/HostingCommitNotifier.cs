using RecipeApi.Infrastructure;

namespace RecipeApi.Services.Hosting;

/// <summary>Best-effort broadcasts and refreshes that follow a committed hosting write.</summary>
public sealed class HostingCommitNotifier(
    IClock clock,
    DeploymentCalendar calendar,
    IScheduleEventPublisher publisher,
    ScheduleReadService scheduleRead,
    ILogger<HostingCommitNotifier> logger,
    GroceryRecomputeService? groceryRecomputeService)
{
    public async Task PublishHostingAndWeekAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        bool includeWeekUpdated,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        if (includeWeekUpdated)
        {
            await PublishWeekUpdatedBestEffortAsync(weekStart, excludeConnectionId);
        }
    }

    public async Task PublishHostingAndWeeksAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        IEnumerable<DateOnly> affectedMondays,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        foreach (var monday in affectedMondays.Distinct().Order())
        {
            await PublishWeekUpdatedBestEffortAsync(monday, excludeConnectionId);
        }
    }

    public async Task PublishWeekUpdatedBestEffortAsync(DateOnly weekStart, string? excludeConnectionId)
    {
        try
        {
            var currentMonday = calendar.Capture(clock.UtcNow).CurrentWeekStartDate;
            var weekOffset = (weekStart.DayNumber - currentMonday.DayNumber) / 7;
            var schedule = await scheduleRead.GetScheduleAsync(weekOffset);
            await publisher.PublishWeekUpdatedWithoutVotingRefreshAsync(schedule, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast week_updated for {WeekStart}", weekStart);
        }
    }

    public async Task RefreshGroceriesBestEffortAsync(DateOnly monday)
    {
        if (groceryRecomputeService is null) return;
        try
        {
            await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, calendar.Capture(clock.UtcNow));
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to refresh groceries for {Week}", monday);
        }
    }
}
