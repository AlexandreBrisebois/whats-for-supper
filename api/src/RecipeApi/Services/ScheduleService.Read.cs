using System.Data;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService
{
    public Task<ScheduleDays> GetScheduleAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadScheduleAsync(weekOffset, _calendar.Capture(_clock.UtcNow, referenceWeekStartDate));

    private async Task<ScheduleDays> ReadScheduleAsync(int weekOffset, DeploymentCalendarContext context)
    {
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        if (monday == context.CurrentWeekStartDate && _groceryExtraRollover is not null)
            await _groceryExtraRollover.ReconcileAsync(context.CurrentWeekStartDate);

        // Rollover commits first. The returned calendar, check map and derived freshness
        // then come from one snapshot, independent of entities tracked by a prior write.
        await using var transaction = _dbContext.Database.IsRelational() && _dbContext.Database.CurrentTransaction is null
            ? await _dbContext.Database.BeginTransactionAsync(IsolationLevel.RepeatableRead) : null;
        var events = await _dbContext.CalendarEvents.AsNoTracking()
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .Where(e => e.Date >= monday && e.Date <= sunday)
            .ToListAsync();

        var plan = await _dbContext.WeeklyPlans.AsNoTracking().FirstOrDefaultAsync(p => p.WeekStartDate == monday);
        var isLocked = plan?.Status == WeeklyPlanStatus.Locked;
        var status = (int)(plan?.Status ?? WeeklyPlanStatus.Draft);

        var entryIds = events.Where(e => e.MealSlot == 0).Select(e => e.Id).ToArray();
        var hostingOccasions = entryIds.Length == 0
            ? new Dictionary<Guid, HostingOccasion>()
            : await _dbContext.HostingOccasions.AsNoTracking()
                .Where(h => h.ScheduleEntryId != null && entryIds.Contains(h.ScheduleEntryId.Value) && h.Status != "cancelled")
                .ToDictionaryAsync(h => h.ScheduleEntryId!.Value);
        var liveMembers = hostingOccasions.Count == 0
            ? new Dictionary<Guid, FamilyMember>()
            : await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id);
        var hostingRecipeIds = hostingOccasions.Count == 0
            ? new HashSet<Guid>()
            : await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync();

        var days = new List<ScheduleDayDto>();
        for (int i = 0; i < 7; i++)
        {
            var date = monday.AddDays(i);
            var @event = events.FirstOrDefault(e => e.Date == date && e.MealSlot == 0);
            var occasion = @event is not null ? hostingOccasions.GetValueOrDefault(@event.Id) : null;
            days.Add(BuildScheduleDayDto(date, @event, occasion, liveMembers, hostingRecipeIds));
        }

        var groceryState = plan?.GroceryState != null
            ? JsonSerializer.Deserialize<Dictionary<string, bool>>(plan.GroceryState)
            : new Dictionary<string, bool>();

        var groceryItems = plan?.GroceryItems != null
            ? JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems)
            : new List<GroceryLineItemDto>();
        if (plan is not null) GroceryRowState.RequireCurrent(plan, groceryItems ?? []);

        var round = await _dbContext.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync();
        var roundId = plan?.VotingRoundId ?? plan?.LastClosedRoundId ??
            (round?.WeekStartDate is null || round.WeekStartDate == monday ? round?.RoundId : null);
        var extras = _groceryExtras is null ? [] : await _groceryExtras.ReadForViewAsync(monday, context.CurrentWeekStartDate);
        var revision = await ScheduleRevisionClock.ReadAsync(_dbContext);
        if (transaction is not null) await transaction.CommitAsync();
        var presentation = groceryPresentation is null ? null : await groceryPresentation.DecorateAsync(
            new(_clock.UtcNow, monday, plan?.GroceryListVersion ?? "1", groceryState ?? [], groceryItems ?? []));
        return new ScheduleDays(weekOffset, isLocked, status, days, context, monday, groceryState, presentation?.Rows ?? groceryItems,
            roundId, extras, SupperServingsService.Freshness(plan, "legacy"), plan?.GroceryListVersion)
        {
            PresentationVersion = presentation?.PresentationVersion ?? "0",
            PresentationEpoch = presentation?.PresentationEpoch ?? Guid.Empty,
            Revision = revision,
        };
    }

    public Task<SmartDefaultsDto> GetSmartDefaultsAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        ReadSmartDefaultsAsync(weekOffset, _calendar.Capture(_clock.UtcNow, referenceWeekStartDate));

    private Task<SmartDefaultsDto> ReadSmartDefaultsAsync(int weekOffset, DeploymentCalendarContext context) =>
        new SmartDefaultsReader(_dbContext).ReadAsync(weekOffset, context);

    private Task<HostingOccasion?> GetActiveHostingOccasionAsync(Guid scheduleEntryId, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private Task<bool> IsActiveHostingEntryAsync(Guid scheduleEntryId, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private Task<bool> HasActiveHostingOnDateAsync(DateOnly date, CancellationToken ct = default) =>
        _dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.SupperDate == date && h.Status != "cancelled", ct);

    private async Task<SupperPlanDto> BuildHostingPlanAsync(HostingOccasion occasion, CalendarEvent? entry, CancellationToken ct = default)
    {
        var liveMembers = await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var liveRecipeIds = await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
        return HostingProjection.ToPlanDto(occasion, entry, liveMembers, liveRecipeIds);
    }

}
