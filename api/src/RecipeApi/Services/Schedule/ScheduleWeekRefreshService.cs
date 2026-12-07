using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

public class ScheduleWeekRefreshService(
    RecipeDbContext dbContext,
    GroceryRecomputeService groceryRecomputeService,
    SupperProjectionInvalidation projectionInvalidation,
    ScheduleReadService scheduleRead,
    IScheduleEventPublisher publisher,
    ILogger<ScheduleWeekRefreshService> logger)
{
    public async Task<bool> RefreshCommittedWeekAsync(DateOnly monday, DeploymentCalendarContext context, string? excludeConnectionId)
    {
        var complete = true;
        var workflowId = dbContext.WeeklyPlans.Local.SingleOrDefault(x => x.WeekStartDate == monday)?.ServingRefreshWorkflowId;
        try { await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, context); }
        catch (Exception ex)
        {
            complete = false;
            try
            {
                if (workflowId is { } ownedJob) await projectionInvalidation.MarkFailedAsync(monday, ownedJob, CancellationToken.None);
            }
            catch (Exception statusEx) { logger.LogWarning(statusEx, "Plan committed; refresh failure status could not be persisted for {Week}", monday); }
            logger.LogWarning(ex, "Plan committed; grocery refresh failed for {Week}", monday);
        }
        try { await PublishWeekUpdatedAsync(monday, context, excludeConnectionId); }
        catch (Exception ex) { complete = false; logger.LogWarning(ex, "Plan committed; schedule publication failed for {Week}", monday); }
        return complete;
    }

    public async Task PublishWeekUpdatedAsync(DateOnly monday, DeploymentCalendarContext context, string? excludeConnectionId = null)
    {
        var offset = ScheduleHelpers.GetWeekOffset(monday, context);
        await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(offset, context), excludeConnectionId);
    }
}
