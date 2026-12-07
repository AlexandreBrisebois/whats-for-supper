using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Read-only weekly schedule projection, hosting-day join, and smart defaults reader.
/// </summary>
public sealed class ScheduleReadService(
    RecipeDbContext dbContext,
    IClock clock,
    DeploymentCalendar calendar,
    GroceryExtraService? groceryExtras,
    GroceryExtraRolloverService? groceryExtraRollover,
    GroceryPresentationService? groceryPresentation)
{
    public Task<ScheduleDays> GetScheduleAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadScheduleAsync(weekOffset, calendar.Capture(clock.UtcNow, referenceWeekStartDate));

    internal async Task<ScheduleDays> ReadScheduleAsync(int weekOffset, DeploymentCalendarContext context)
    {
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        if (monday == context.CurrentWeekStartDate && groceryExtraRollover is not null)
            await groceryExtraRollover.ReconcileAsync(context.CurrentWeekStartDate);

        // Rollover commits first. The returned calendar, check map and derived freshness
        // then come from one snapshot, independent of entities tracked by a prior write.
        await using var transaction = dbContext.Database.IsRelational() && dbContext.Database.CurrentTransaction is null
            ? await dbContext.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead) : null;
        var events = await dbContext.CalendarEvents.AsNoTracking()
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .Where(e => e.Date >= monday && e.Date <= sunday)
            .ToListAsync();

        var plan = await dbContext.WeeklyPlans.AsNoTracking().FirstOrDefaultAsync(p => p.WeekStartDate == monday);
        var isLocked = plan?.Status == WeeklyPlanStatus.Locked;
        var status = (int)(plan?.Status ?? WeeklyPlanStatus.Draft);

        var entryIds = events.Where(e => e.MealSlot == 0).Select(e => e.Id).ToArray();
        var hostingOccasions = entryIds.Length == 0
            ? new Dictionary<Guid, HostingOccasion>()
            : await dbContext.HostingOccasions.AsNoTracking()
                .Where(h => h.ScheduleEntryId != null && entryIds.Contains(h.ScheduleEntryId.Value) && h.Status != "cancelled")
                .ToDictionaryAsync(h => h.ScheduleEntryId!.Value);
        var liveMembers = hostingOccasions.Count == 0
            ? new Dictionary<Guid, FamilyMember>()
            : await dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id);
        var hostingRecipeIds = hostingOccasions.Count == 0
            ? new HashSet<Guid>()
            : await dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync();

        var days = new List<ScheduleDayDto>();
        for (int i = 0; i < 7; i++)
        {
            var date = monday.AddDays(i);
            var @event = events.FirstOrDefault(e => e.Date == date && e.MealSlot == 0);
            var occasion = @event is not null ? hostingOccasions.GetValueOrDefault(@event.Id) : null;
            days.Add(ScheduleService.BuildScheduleDayDto(date, @event, occasion, liveMembers, hostingRecipeIds));
        }

        var groceryState = plan?.GroceryState != null
            ? JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState)
            : new Dictionary<string, bool>();

        var groceryItems = plan?.GroceryItems != null
            ? JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems)
            : new List<GroceryLineItemDto>();
        if (plan is not null) GroceryRowState.RequireCurrent(plan, groceryItems ?? []);

        var round = await dbContext.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync();
        var roundId = plan?.VotingRoundId ?? plan?.LastClosedRoundId ??
            (round?.WeekStartDate is null || round.WeekStartDate == monday ? round?.RoundId : null);
        var extras = groceryExtras is null ? [] : await groceryExtras.ReadForViewAsync(monday, context.CurrentWeekStartDate);
        var revision = await ScheduleRevisionClock.ReadAsync(dbContext);
        if (transaction is not null) await transaction.CommitAsync();
        var presentation = groceryPresentation is null ? null : await groceryPresentation.DecorateAsync(
            new(clock.UtcNow, monday, plan?.GroceryListVersion ?? "1", groceryState ?? [], groceryItems ?? []));
        return new ScheduleDays(weekOffset, isLocked, status, days, context, monday, groceryState, presentation?.Rows ?? groceryItems,
            roundId, extras, SupperServingsService.Freshness(plan, "legacy"), plan?.GroceryListVersion)
        {
            PresentationVersion = presentation?.PresentationVersion ?? "0",
            PresentationEpoch = presentation?.PresentationEpoch ?? Guid.Empty,
            Revision = revision,
        };
    }

    public Task<SmartDefaultsDto> GetSmartDefaultsAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadSmartDefaultsAsync(weekOffset, calendar.Capture(clock.UtcNow, referenceWeekStartDate));

    private Task<SmartDefaultsDto> ReadSmartDefaultsAsync(int weekOffset, DeploymentCalendarContext context) =>
        new SmartDefaultsReader(dbContext).ReadAsync(weekOffset, context);
}
