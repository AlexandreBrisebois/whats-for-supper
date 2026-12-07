using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public partial class ScheduleService(RecipeDbContext dbContext, ILogger<ScheduleService> logger, IScheduleEventPublisher publisher, GroceryRecomputeService groceryRecomputeService, IClock clock, DeploymentCalendar calendar, HistoricalInterestService historicalInterest, GroceryCheckCoordinator groceryChecks, SupperProjectionInvalidation projectionInvalidation, GroceryExtraService? groceryExtras = null, GroceryExtraRolloverService? groceryExtraRollover = null, GroceryPresentationService? groceryPresentation = null, FoodVocabularyStore? groceryVocabulary = null, RecoveryBoundary? groceryRecoveryBoundary = null)
{
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly ILogger<ScheduleService> _logger = logger;
    private readonly IScheduleEventPublisher _publisher = publisher;
    private readonly GroceryRecomputeService _groceryRecomputeService = groceryRecomputeService;
    private readonly IClock _clock = clock;
    private readonly DeploymentCalendar _calendar = calendar;
    private readonly HistoricalInterestService _historicalInterest = historicalInterest;
    private readonly GroceryExtraService? _groceryExtras = groceryExtras;
    private readonly GroceryExtraRolloverService? _groceryExtraRollover = groceryExtraRollover;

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
