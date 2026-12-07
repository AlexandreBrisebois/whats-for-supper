using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService(RecipeDbContext dbContext, ILogger<ScheduleService> logger, IScheduleEventPublisher publisher, GroceryRecomputeService groceryRecomputeService, IClock clock, DeploymentCalendar calendar, HistoricalInterestService historicalInterest, SupperProjectionInvalidation projectionInvalidation, ScheduleReadService scheduleRead)
{
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly ILogger<ScheduleService> _logger = logger;
    private readonly IScheduleEventPublisher _publisher = publisher;
    private readonly GroceryRecomputeService _groceryRecomputeService = groceryRecomputeService;
    private readonly IClock _clock = clock;
    private readonly DeploymentCalendar _calendar = calendar;
    private readonly HistoricalInterestService _historicalInterest = historicalInterest;

    public Task<ScheduleDays> GetScheduleAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        scheduleRead.GetScheduleAsync(weekOffset, referenceWeekStartDate);

    internal Task<ScheduleDays> ReadScheduleAsync(int weekOffset, DeploymentCalendarContext context) =>
        scheduleRead.ReadScheduleAsync(weekOffset, context);

    public Task<SmartDefaultsDto> GetSmartDefaultsAsync(int weekOffset, DateOnly? referenceWeekStartDate = null) =>
        scheduleRead.GetSmartDefaultsAsync(weekOffset, referenceWeekStartDate);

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

    private async Task EnsureWeekPlanExistsAsync(DateOnly monday)
    {
        var exists = await _dbContext.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday);
        if (!exists)
        {
            _dbContext.WeeklyPlans.Add(new WeeklyPlan
            {
                CreatedAt = _clock.UtcNow,
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft
            });
            _logger.LogInformation("Created WeeklyPlan for week starting {Date}", monday);
            await _dbContext.SaveChangesAsync();
        }
    }

    private static readonly string[] DayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

    internal static ScheduleDayDto BuildScheduleDayDto(
        DateOnly date,
        CalendarEvent? @event,
        HostingOccasion? hostingOccasion = null,
        IReadOnlyDictionary<Guid, FamilyMember>? liveMembers = null,
        IReadOnlySet<Guid>? liveRecipeIds = null) =>
        new(
            DayNames[((int)date.DayOfWeek + 6) % 7],
            date.ToString("yyyy-MM-dd"),
            (int)(@event?.Status ?? CalendarEventStatus.Planned),
            @event is null ? null : PlanToken(@event),
            @event?.Id,
            Preparation(@event))
        {
            Plan = hostingOccasion is not null
                ? HostingProjection.ToPlanDto(hostingOccasion, @event, liveMembers ?? new Dictionary<Guid, FamilyMember>(), liveRecipeIds ?? new HashSet<Guid>())
                : SupperPlan.From(@event),
        };

    private static DateOnly GetMonday(DateOnly date) => date.AddDays(-((int)date.DayOfWeek + 6) % 7);

    private int GetWeekOffset(DateOnly monday, DeploymentCalendarContext? context = null) =>
        (monday.DayNumber - (context ?? _calendar.Capture(_clock.UtcNow)).ReferenceWeekStartDate.DayNumber) / 7;
}
