using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

public sealed record TestScheduleServices(
    ScheduleReadService Read,
    ScheduleGapFillService GapFill,
    ScheduleLifecycleService Lifecycle);

internal static class TestScheduleService
{
    public static TestScheduleServices Create(
        RecipeDbContext dbContext,
        IScheduleEventPublisher publisher,
        GroceryRecomputeService groceryRecomputeService,
        IClock clock,
        DeploymentCalendar calendar,
        HistoricalInterestService historicalInterest,
        SupperProjectionInvalidation projectionInvalidation,
        ScheduleReadService scheduleRead)
    {
        var gapFill = new ScheduleGapFillService(dbContext, clock, calendar, historicalInterest, TestAgentSuggestions.Create(dbContext, clock, publisher));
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
        return new TestScheduleServices(scheduleRead, gapFill, lifecycle);
    }
}
