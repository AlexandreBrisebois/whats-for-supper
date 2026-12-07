using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class ScheduleHelpers
{
    private static readonly string[] DayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

    internal static Task<bool> IsActiveHostingEntryAsync(RecipeDbContext dbContext, Guid scheduleEntryId, CancellationToken ct = default) =>
        dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    internal static Task<bool> HasActiveHostingOnDateAsync(RecipeDbContext dbContext, DateOnly date, CancellationToken ct = default) =>
        dbContext.HostingOccasions.AsNoTracking()
            .AnyAsync(h => h.SupperDate == date && h.Status != "cancelled", ct);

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

    internal static int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;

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

    internal static bool IsRemovalToken(string? token) => token is { Length: 46 }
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

    internal static async Task RecalculateLastCookedDateAsync(RecipeDbContext dbContext, Guid recipeId, CancellationToken ct, DateTimeOffset? observedLegacyCookingAt = null)
    {
        var recipe = await dbContext.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return;
        var latest = await dbContext.SupperDishes
            .Where(d => d.RecipeId == recipeId
                && d.Occurrence!.Status != CalendarEventStatus.Skipped
                && (d.Occurrence.Status == CalendarEventStatus.Cooked
                    || (d.PreparedAtUtc != null && d.Occurrence.Dishes.Count > 1)))
            .Select(d => new { Date = d.PreparedOn ?? d.Occurrence!.Date, d.PreparedAtUtc })
            .ToListAsync(ct);
        // An explicit legacy action still means its captured instant, not a calendar-date
        // inference. Only a later observed preparation may protect newer history from it.
        recipe.LastCookedDate = observedLegacyCookingAt is { } observed
            ? latest.Select(e => e.PreparedAtUtc).Append(observed).Max()
            : latest.Select(e => (DateTimeOffset?)(e.PreparedAtUtc ?? new DateTimeOffset(e.Date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero))).Max();
    }

    internal static async Task SaveChangesAndRecalculateLastCookedDatesAsync(RecipeDbContext dbContext, IEnumerable<Guid> recipeIds, CancellationToken ct)
    {
        await using var transaction = dbContext.Database.IsRelational() && dbContext.Database.CurrentTransaction is null
            ? await dbContext.Database.BeginTransactionAsync(ct) : null;
        await dbContext.SaveChangesAsync(ct);

        foreach (var recipeId in recipeIds.Distinct())
            await RecalculateLastCookedDateAsync(dbContext, recipeId, ct);

        await dbContext.SaveChangesAsync(ct);
        if (transaction is not null)
        {
            await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            await transaction.CommitAsync(ct);
        }
    }

    internal static NonCookingPlanDto NormalizeNonCookingPlan(NonCookingPlanDto plan, bool allowMystery)
    {
        var label = plan.CustomLabel?.Trim();
        var validKind = plan.Kind is "order_in" or "eating_out" or "custom" || (allowMystery && plan.Kind == "mystery");
        if (!validKind ||
            (plan.Kind == "mystery"
                ? plan.CustomLabel != null
                : (plan.Kind == "custom" && string.IsNullOrWhiteSpace(label)) || (label?.EnumerateRunes().Count() ?? 0) > 80))
            throw new ArgumentException("Choose a valid non-cooking plan; messages must contain at most 80 characters and custom messages are required.");
        return plan with { CustomLabel = string.IsNullOrWhiteSpace(label) ? null : label };
    }
}
