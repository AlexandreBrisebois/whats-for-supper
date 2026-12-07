using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

internal static class TestScheduleService
{
    public static ScheduleService Create(
        RecipeDbContext dbContext,
        IScheduleEventPublisher publisher,
        GroceryRecomputeService groceryRecomputeService,
        IClock clock,
        DeploymentCalendar calendar,
        HistoricalInterestService historicalInterest,
        SupperProjectionInvalidation projectionInvalidation,
        ScheduleReadService scheduleRead)
    {
        var gapFill = new ScheduleGapFillService(dbContext, clock, calendar, historicalInterest);
        var weekRefresh = new ScheduleWeekRefreshService(
            dbContext,
            groceryRecomputeService,
            projectionInvalidation,
            scheduleRead,
            publisher,
            NullLogger<ScheduleWeekRefreshService>.Instance);
        var lifecycle = new ScheduleLifecycleService(
            dbContext,
            NullLogger<ScheduleLifecycleService>.Instance,
            publisher,
            clock,
            calendar,
            weekRefresh);
        return new ScheduleService(scheduleRead, gapFill, lifecycle);
    }
}
