using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

public interface ISupperProjectionPublisher
{
    Task PublishAsync(IReadOnlyList<DateOnly> weeks);
}

public sealed class SupperProjectionPublisher(ScheduleReadService scheduleRead, IScheduleEventPublisher publisher, ILogger<SupperProjectionPublisher> logger) : ISupperProjectionPublisher
{
    public async Task PublishAsync(IReadOnlyList<DateOnly> weeks)
    {
        if (weeks.Count == 0)
        {
            try { await publisher.PublishWeekUpdatedAsync(await scheduleRead.GetScheduleAsync(0)); }
            catch (Exception ex) { logger.LogWarning(ex, "Recipe correction committed; could not publish ingredient-read hint"); }
            return;
        }
        foreach (var monday in weeks)
        {
            try { await publisher.PublishWeekUpdatedAsync(await scheduleRead.GetScheduleAsync(0, monday)); }
            catch (Exception ex) { logger.LogWarning(ex, "Recipe correction committed; could not publish week {Week}", monday); }
        }
    }
}
