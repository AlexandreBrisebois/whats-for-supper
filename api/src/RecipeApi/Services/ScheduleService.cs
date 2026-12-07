using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class ScheduleService(
    ScheduleReadService scheduleRead,
    ScheduleGapFillService gapFill,
    ScheduleLifecycleService lifecycle)
{
    public Task<ScheduleDays> GetScheduleAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        scheduleRead.GetScheduleAsync(weekOffset, referenceWeekStartDate);

    internal Task<ScheduleDays> ReadScheduleAsync(int weekOffset, DeploymentCalendarContext context) =>
        scheduleRead.ReadScheduleAsync(weekOffset, context);

    public Task<SmartDefaultsDto> GetSmartDefaultsAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        scheduleRead.GetSmartDefaultsAsync(weekOffset, referenceWeekStartDate);

    public Task<List<ScheduleRecipeDto>> FillTheGapAsync(int weekOffset = 0, DateOnly? referenceWeekStartDate = null) =>
        gapFill.FillTheGapAsync(weekOffset, referenceWeekStartDate);

    public Task FinalizeOverdueMealsAsync(CancellationToken ct = default) =>
        lifecycle.FinalizeOverdueMealsAsync(ct);

    public Task<bool> ValidateDayAsync(string dateStr, ValidationDto dto, string? excludeConnectionId = null) =>
        lifecycle.ValidateDayAsync(dateStr, dto, excludeConnectionId);

    internal static Task<bool> IsActiveHostingEntryAsync(RecipeDbContext dbContext, Guid scheduleEntryId, CancellationToken ct = default) =>
        ScheduleHelpers.IsActiveHostingEntryAsync(dbContext, scheduleEntryId, ct);

    internal static Task<bool> HasActiveHostingOnDateAsync(RecipeDbContext dbContext, DateOnly date, CancellationToken ct = default) =>
        ScheduleHelpers.HasActiveHostingOnDateAsync(dbContext, date, ct);

    internal static Task EnsureWeekPlanExistsAsync(RecipeDbContext dbContext, IClock clock, ILogger logger, DateOnly monday) =>
        ScheduleHelpers.EnsureWeekPlanExistsAsync(dbContext, clock, logger, monday);

    internal static ScheduleDayDto BuildScheduleDayDto(
        DateOnly date,
        CalendarEvent? @event,
        HostingOccasion? hostingOccasion = null,
        IReadOnlyDictionary<Guid, FamilyMember>? liveMembers = null,
        IReadOnlySet<Guid>? liveRecipeIds = null) =>
        ScheduleHelpers.BuildScheduleDayDto(date, @event, hostingOccasion, liveMembers, liveRecipeIds);

    internal static DateOnly GetMonday(DateOnly date) => ScheduleHelpers.GetMonday(date);

    internal static void ClearPreparation(CalendarEvent entry) => ScheduleHelpers.ClearPreparation(entry);

    internal static void SwapPreparation(CalendarEvent left, CalendarEvent right) => ScheduleHelpers.SwapPreparation(left, right);

    internal static void CopyPreparation(CalendarEvent source, CalendarEvent destination) => ScheduleHelpers.CopyPreparation(source, destination);

    internal static SupperPreparationDto? Preparation(CalendarEvent? entry) => ScheduleHelpers.Preparation(entry);

    public static bool IsRemovalToken(string? token) => ScheduleHelpers.IsRemovalToken(token);

    internal static string PlanToken(CalendarEvent entry) => ScheduleHelpers.PlanToken(entry);

    internal static string PreparationPlanToken(CalendarEvent entry) => ScheduleHelpers.PreparationPlanToken(entry);

    internal static Task RecalculateLastCookedDateAsync(RecipeDbContext dbContext, Guid recipeId, CancellationToken ct, DateTimeOffset? observedLegacyCookingAt = null) =>
        ScheduleHelpers.RecalculateLastCookedDateAsync(dbContext, recipeId, ct, observedLegacyCookingAt);

    internal static Task SaveChangesAndRecalculateLastCookedDatesAsync(RecipeDbContext dbContext, IEnumerable<Guid> recipeIds, CancellationToken ct) =>
        ScheduleHelpers.SaveChangesAndRecalculateLastCookedDatesAsync(dbContext, recipeIds, ct);

    internal static NonCookingPlanDto NormalizeNonCookingPlan(NonCookingPlanDto plan, bool allowMystery) =>
        ScheduleHelpers.NormalizeNonCookingPlan(plan, allowMystery);
}
