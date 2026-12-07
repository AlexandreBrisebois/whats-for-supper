using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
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

    internal static Task<bool> IsActiveHostingEntryAsync(RecipeDbContext dbContext, Guid scheduleEntryId, CancellationToken ct = default) =>
        dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    internal static Task<bool> HasActiveHostingOnDateAsync(RecipeDbContext dbContext, DateOnly date, CancellationToken ct = default) =>
        dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.SupperDate == date && h.Status != "cancelled", ct);

    private async Task<SupperPlanDto> BuildHostingPlanAsync(HostingOccasion occasion, CalendarEvent? entry, CancellationToken ct = default)
    {
        var liveMembers = await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var liveRecipeIds = await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
        return HostingProjection.ToPlanDto(occasion, entry, liveMembers, liveRecipeIds);
    }

    internal static async Task EnsureWeekPlanExistsAsync(RecipeDbContext dbContext, IClock clock, ILogger logger, DateOnly monday)
    {
        var exists = await dbContext.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday);
        if (!exists)
        {
            dbContext.WeeklyPlans.Add(new WeeklyPlan
            {
                CreatedAt = clock.UtcNow,
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft
            });
            logger.LogInformation("Created WeeklyPlan for week starting {Date}", monday);
            await dbContext.SaveChangesAsync();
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

    internal static DateOnly GetMonday(DateOnly date) => date.AddDays(-((int)date.DayOfWeek + 6) % 7);

    internal static void ClearPreparation(CalendarEvent entry)
    {
        entry.PreparedOn = null;
        entry.PreparedAtUtc = null;
        entry.PreparedServings = null;
        entry.PreparedOriginalServings = null;
        entry.PreparationPlanToken = null;
        entry.PreparationServingVersion = null;
        foreach (var dish in entry.Dishes)
        {
            dish.PreparedOn = null;
            dish.PreparedAtUtc = null;
        }
    }

    internal static void SwapPreparation(CalendarEvent left, CalendarEvent right)
    {
        (left.PreparedOn, right.PreparedOn) = (right.PreparedOn, left.PreparedOn);
        (left.PreparedAtUtc, right.PreparedAtUtc) = (right.PreparedAtUtc, left.PreparedAtUtc);
        (left.PreparedServings, right.PreparedServings) = (right.PreparedServings, left.PreparedServings);
        (left.PreparedOriginalServings, right.PreparedOriginalServings) = (right.PreparedOriginalServings, left.PreparedOriginalServings);
        (left.PreparationPlanToken, right.PreparationPlanToken) = (right.PreparationPlanToken, left.PreparationPlanToken);
        (left.PreparationServingVersion, right.PreparationServingVersion) = (right.PreparationServingVersion, left.PreparationServingVersion);
    }

    internal static void CopyPreparation(CalendarEvent source, CalendarEvent destination)
    {
        destination.PreparedOn = source.PreparedOn;
        destination.PreparedAtUtc = source.PreparedAtUtc;
        destination.PreparedServings = source.PreparedServings;
        destination.PreparedOriginalServings = source.PreparedOriginalServings;
        destination.PreparationPlanToken = source.PreparationPlanToken;
        destination.PreparationServingVersion = source.PreparationServingVersion;
    }

    internal static SupperPreparationDto? Preparation(CalendarEvent? entry) => entry is { PreparedOn: { } on, PreparedAtUtc: { } at, PreparationPlanToken: { } plan, PreparationServingVersion: { } portions }
        ? new() { PreparedOn = on, PreparedAtUtc = at, Servings = entry.PreparedServings, PortionContext = entry.PreparedServings is null ? "original" : "dated", OriginalServings = entry.PreparedOriginalServings, PlanToken = plan, ServingVersion = portions } : null;

    public static bool IsRemovalToken(string? token) => token is { Length: 46 }
        && token.StartsWith("v1.", StringComparison.Ordinal)
        && token.AsSpan(3).IndexOfAnyExcept("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-".AsSpan()) < 0;

    internal static string PlanToken(CalendarEvent entry)
    {
        var dishes = SupperDishes.Order(entry.Dishes)
            .Select(d => new { d.RecipeId, d.Role, IsHeadline = d.Position == 0 })
            .ToArray();

        var snapshot = JsonSerializer.SerializeToUtf8Bytes(new
        {
            entry.Id,
            entry.Date,
            entry.MealSlot,
            entry.Status,
            entry.NonCookingKind,
            entry.NonCookingLabel,
            entry.VoteCount,
            entry.CandidateIds,
            entry.PreparedOn,
            entry.PreparedAtUtc,
            entry.PreparedServings,
            entry.PreparedOriginalServings,
            entry.PreparationPlanToken,
            entry.PreparationServingVersion,
            Dishes = dishes,
        });
        return "v1." + WebEncoders.Base64UrlEncode(SHA256.HashData(snapshot));
    }

    internal static string PreparationPlanToken(CalendarEvent entry)
    {
        var snapshot = JsonSerializer.SerializeToUtf8Bytes(new
        {
            entry.Id,
            entry.Date,
            entry.MealSlot,
            entry.Status,
            entry.NonCookingKind,
            entry.NonCookingLabel,
            entry.PreparedOn,
            entry.PreparedAtUtc,
            entry.PreparedServings,
            entry.PreparedOriginalServings,
            entry.PreparationPlanToken,
            entry.PreparationServingVersion,
        });
        return "v1." + WebEncoders.Base64UrlEncode(SHA256.HashData(snapshot));
    }

    private int GetWeekOffset(DateOnly monday, DeploymentCalendarContext? context = null) =>
        (monday.DayNumber - (context ?? _calendar.Capture(_clock.UtcNow)).ReferenceWeekStartDate.DayNumber) / 7;

    public async Task<List<ScheduleRecipeDto>> FillTheGapAsync(int weekOffset = 0, DateOnly? referenceWeekStartDate = null)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(_dbContext);
        var history = await _historicalInterest.CaptureAsync();
        var context = _calendar.Capture(_clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        var assignedIds = await _dbContext.SupperDishes
            .Where(d => d.Occurrence != null && d.Occurrence.Date >= monday && d.Occurrence.Date <= sunday)
            .Select(d => d.RecipeId)
            .ToHashSetAsync();

        var results = await _dbContext.RecipeMatches
            .Join(_dbContext.Recipes, m => m.RecipeId, r => r.Id, (m, r) => new { Match = m, Recipe = r })
            .Where(x => !assignedIds.Contains(x.Recipe.Id) && x.Recipe.IsReady && !x.Recipe.CookedSuppressed)
            .OrderBy(x => x.Recipe.LastCookedDate == null ? 0 : 1)
            .ThenBy(x => x.Recipe.LastCookedDate)
            .ThenByDescending(x => x.Match.LikeCount)
            .ThenBy(x => x.Recipe.Id)
            .Take(5)
            .ToListAsync();

        var dtos = results
            .Select(x => new ScheduleRecipeDto(
                x.Recipe.Id,
                x.Recipe.Name,
                $"/api/recipes/{x.Recipe.Id}/hero",
                x.Match.LikeCount,
                RecipeService.DeserializeIngredients(x.Recipe.Ingredients),
                x.Recipe.Description,
                x.Recipe.TotalTime))
            .ToList();

        if (dtos.Count < 5 && history.Counts.Count > 0)
        {
            var historicalIds = history.Counts.Keys.ToArray();
            var used = dtos.Select(x => x.Id).ToArray();
            var historical = await _dbContext.Recipes
                .Where(r => r.IsReady && !r.CookedSuppressed && historicalIds.Contains(r.Id) && !used.Contains(r.Id) && !assignedIds.Contains(r.Id))
                .OrderBy(r => r.LastCookedDate == null ? 0 : 1).ThenBy(r => r.LastCookedDate).ThenBy(r => r.Id)
                .Take(5 - dtos.Count).ToListAsync();
            dtos.AddRange(historical.Select(r => new ScheduleRecipeDto(r.Id, r.Name, $"/api/recipes/{r.Id}/hero", null,
                RecipeService.DeserializeIngredients(r.Ingredients), r.Description, r.TotalTime)));
        }

        if (dtos.Count < 5)
        {
            var remaining = 5 - dtos.Count;
            var usedIds = dtos.Select(x => x.Id).ToHashSet();

            var fallback = await _dbContext.DiscoveryRecipes
                .Where(r => !usedIds.Contains(r.Id) && !assignedIds.Contains(r.Id))
                .Where(r => !_dbContext.Recipes.Any(recipe => recipe.Id == r.Id && recipe.CookedSuppressed))
                .OrderBy(r => r.LastCookedDate == null ? 0 : 1)
                .ThenBy(r => r.LastCookedDate)
                .ThenByDescending(r => r.VoteCount)
                .ThenBy(r => r.Id)
                .Take(remaining)
                .ToListAsync();

            dtos.AddRange(fallback
                .Select(dr => new ScheduleRecipeDto(
                    dr.Id,
                    dr.Name,
                    $"/api/recipes/{dr.Id}/hero",
                    null,
                    RecipeService.DeserializeIngredients(dr.Ingredients),
                    dr.Description,
                    dr.TotalTime)));
        }

        return dtos;
    }
}
