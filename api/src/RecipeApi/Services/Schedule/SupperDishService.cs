using System.Diagnostics.CodeAnalysis;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Owns multi-dish supper mutations (adding, promoting, and removing dishes) and hosting side-dish sync.
/// </summary>
public sealed class SupperDishService(
    RecipeDbContext dbContext,
    ILogger<SupperDishService> logger,
    IScheduleEventPublisher publisher,
    GroceryRecomputeService groceryRecomputeService,
    IClock clock,
    DeploymentCalendar calendar,
    SupperProjectionInvalidation projectionInvalidation,
    ScheduleReadService scheduleRead)
{
    public async Task<ScheduleDayDto> UpsertSupperDishAsync(
        DateOnly date,
        Guid recipeId,
        UpsertSupperDishDto dto,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var context = calendar.Capture(clock.UtcNow);
        var monday = GetMonday(date);
        var weekOffset = GetWeekOffset(monday, context);
        ScheduleDayDto result;
        var changed = false;
        long revision = 0;
        Guid? updatedHostingId = null;
        int? updatedHostingVersion = null;

        await using (var transaction = await SupperServingsService.BeginAsync(dbContext, ct))
        {
            var recipe = await dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId, ct)
                ?? throw new KeyNotFoundException("Recipe not found.");

            var (entry, hostingOccasion) = await LoadAndValidateEditableSupperAsync(date, dto.OccurrenceId, context.Today, ct);

            if (hostingOccasion is not null && dto.Headline == true)
                throw new DishConflictException("The chosen hosting headline dish can only be changed via hosting.");

            changed = ApplyDishUpsert(entry, recipe, dto.Headline == true, hostingOccasion is not null);

            if (changed)
            {
                if (hostingOccasion is not null)
                {
                    hostingOccasion = await BumpTrackedHostingVersionAsync(hostingOccasion, ct) ?? hostingOccasion;
                    updatedHostingId = hostingOccasion.Id;
                    updatedHostingVersion = hostingOccasion.Version;
                }

                await dbContext.SaveChangesAsync(ct);
                await EnlistSupperWeeksAsync([monday], ct);
                revision = await ScheduleRevisionClock.BumpAsync(dbContext, ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
            }

            result = await BuildScheduleDayDtoAsync(date, entry, hostingOccasion, ct);
        }

        if (changed)
        {
            await PublishMutationNotificationsAsync(
                date, monday, weekOffset, context, revision,
                updatedHostingId, updatedHostingVersion, excludeConnectionId,
                "Dish upsert committed; suggestion publication failed for {Week}");
        }

        return result;
    }

    public async Task<ScheduleDayDto> RemoveSupperDishAsync(
        DateOnly date,
        Guid recipeId,
        Guid occurrenceId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var context = calendar.Capture(clock.UtcNow);
        var monday = GetMonday(date);
        var weekOffset = GetWeekOffset(monday, context);
        ScheduleDayDto result;
        HostingOccasion? updatedHosting = null;
        long revision;
        int? updatedHostingVersion = null;

        await using (var transaction = await SupperServingsService.BeginAsync(dbContext, ct))
        {
            var (entry, hostingOccasion) = await LoadAndValidateEditableSupperAsync(date, occurrenceId, context.Today, ct);

            var target = entry.Dishes.SingleOrDefault(d => d.RecipeId == recipeId)
                ?? throw new KeyNotFoundException("Dish not found on this supper.");

            if (hostingOccasion is not null && target.Position == 0)
                throw new DishConflictException("The chosen hosting headline dish can only be changed via hosting.");

            if (entry.Dishes.Count <= 1)
                throw new DishConflictException("Cannot remove the only dish of a supper; clear the supper instead.");

            var wasHeadline = target.Position == 0;
            entry.Dishes.Remove(target);
            dbContext.SupperDishes.Remove(target);

            RebalanceAfterRemoval(entry, wasHeadline);
            await TryMarkCookedIfAllDishesPreparedAsync(entry, date, context.Today, ct);

            if (hostingOccasion is not null)
            {
                updatedHosting = await BumpTrackedHostingVersionAsync(hostingOccasion, ct) ?? hostingOccasion;
                updatedHostingVersion = updatedHosting.Version;
            }

            await dbContext.SaveChangesAsync(ct);
            await EnlistSupperWeeksAsync([monday], ct);
            revision = await ScheduleRevisionClock.BumpAsync(dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);

            result = await BuildScheduleDayDtoAsync(date, entry, updatedHosting, ct);
        }

        await PublishMutationNotificationsAsync(
            date, monday, weekOffset, context, revision,
            updatedHosting?.Id, updatedHostingVersion, excludeConnectionId,
            "Dish removal committed; suggestion publication failed for {Week}");

        return result;
    }

    private async Task<(CalendarEvent Entry, HostingOccasion? HostingOccasion)> LoadAndValidateEditableSupperAsync(
        DateOnly date,
        Guid occurrenceId,
        DateOnly today,
        CancellationToken ct)
    {
        var entry = await LoadSupperForDishMutationAsync(date, ct);
        var hostingOccasion = entry is null ? null : await GetActiveHostingOccasionAsync(entry.Id, ct);
        if (hostingOccasion is not null && !string.Equals(hostingOccasion.Status, "chosen", StringComparison.Ordinal))
            throw new DishConflictException("Open hosting occasions cannot be edited through dish endpoints.");

        ValidateEditableSupper(entry, date, occurrenceId, today);
        return (entry, hostingOccasion);
    }

    private bool ApplyDishUpsert(CalendarEvent entry, Recipe recipe, bool requestHeadline, bool isChosenHosting)
    {
        var existing = entry.Dishes.SingleOrDefault(d => d.RecipeId == recipe.Id);
        if (existing is not null)
        {
            if (requestHeadline && existing.Position != 0)
            {
                SupperDishes.SetHeadline(entry, existing);
                return true;
            }
            return false;
        }

        var role = SupperDishes.DeriveRole(recipe.MealTypes);
        var currentHeadline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).FirstOrDefault();
        var makeHeadline = !isChosenHosting
            && (requestHeadline || (role == "main" && currentHeadline is not null && currentHeadline.Role != "main"));

        var newDish = new SupperDish
        {
            OccurrenceId = entry.Id,
            RecipeId = recipe.Id,
            Role = role,
            Position = makeHeadline
                ? (short)0
                : (short)(entry.Dishes.Count == 0 ? 0 : entry.Dishes.Max(d => d.Position) + 1),
            Recipe = recipe,
        };
        entry.Dishes.Add(newDish);
        dbContext.SupperDishes.Add(newDish);

        if (makeHeadline)
            SupperDishes.RenumberRemaining(entry, newDish);

        return true;
    }

    private static void RebalanceAfterRemoval(CalendarEvent entry, bool wasHeadline)
    {
        var nextHeadline = wasHeadline
            ? entry.Dishes
                .Where(d => d.Role == "main")
                .OrderBy(d => d.Position)
                .ThenBy(d => d.RecipeId)
                .FirstOrDefault()
                ?? entry.Dishes
                    .OrderBy(d => SupperDishes.CourseRank(d.Role))
                    .ThenBy(d => d.Position)
                    .ThenBy(d => d.RecipeId)
                    .First()
            : entry.Dishes
                .OrderBy(d => d.Position)
                .ThenBy(d => d.RecipeId)
                .First();

        SupperDishes.RenumberRemaining(entry, nextHeadline);
    }

    private async Task TryMarkCookedIfAllDishesPreparedAsync(
        CalendarEvent entry,
        DateOnly date,
        DateOnly today,
        CancellationToken ct)
    {
        if (entry.Dishes.Count == 0
            || entry.Dishes.Any(d => d.PreparedAtUtc is null)
            || entry.Status == CalendarEventStatus.Cooked)
        {
            return;
        }

        var remainingHeadline = entry.Dishes
            .OrderBy(d => d.Position)
            .ThenBy(d => d.RecipeId)
            .First();
        var headlineRecipe = remainingHeadline.Recipe;
        var row = await dbContext.SupperServings.AsNoTracking().SingleOrDefaultAsync(x => x.Date == date, ct);
        var usual = (await SupperServingsService.ReadUsualAsync(dbContext, ct)).Count;
        var targetServings = SupperServingsService.Effective(row, usual, date, today, entry);
        var lines = headlineRecipe is not null
            ? SupperIngredientProjection.Read(headlineRecipe, targetServings)
            : [];

        entry.Status = CalendarEventStatus.Cooked;
        entry.PreparedAtUtc = entry.Dishes.Max(d => d.PreparedAtUtc);
        entry.PreparedOn = entry.Dishes
            .Where(d => d.PreparedOn.HasValue)
            .Select(d => d.PreparedOn!.Value)
            .DefaultIfEmpty(today)
            .Max();
        entry.PreparedServings = targetServings;
        entry.PreparedOriginalServings = headlineRecipe?.Servings;
        entry.PreparationPlanToken = ScheduleService.PreparationPlanToken(entry);
        entry.PreparationServingVersion = headlineRecipe is not null
            ? SupperProjectionInputs.DatedVersion(headlineRecipe, date, "assigned", entry.Id, targetServings, lines)
            : null;
    }

    private async Task<ScheduleDayDto> BuildScheduleDayDtoAsync(
        DateOnly date,
        CalendarEvent entry,
        HostingOccasion? hostingOccasion,
        CancellationToken ct)
    {
        if (hostingOccasion is null)
            return ScheduleService.BuildScheduleDayDto(date, entry);

        var liveMembers = await dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var liveRecipeIds = await HostingProjection.LiveRecipeIdsAsync(dbContext, [hostingOccasion], ct);
        return ScheduleService.BuildScheduleDayDto(date, entry, hostingOccasion, liveMembers, liveRecipeIds);
    }

    private async Task PublishMutationNotificationsAsync(
        DateOnly date,
        DateOnly monday,
        int weekOffset,
        DeploymentCalendarContext context,
        long revision,
        Guid? hostingId,
        int? hostingVersion,
        string? excludeConnectionId,
        string fillTheGapWarningMessage)
    {
        await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
        await PublishHostingUpdatedSafeAsync(hostingId, date, monday, revision, hostingVersion, excludeConnectionId);
        try { await publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId); }
        catch (Exception ex) { logger.LogWarning(ex, fillTheGapWarningMessage, monday); }
    }

    private static DateOnly GetMonday(DateOnly date) => date.AddDays(-((int)date.DayOfWeek + 6) % 7);

    private static int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;

    private Task<HostingOccasion?> GetActiveHostingOccasionAsync(Guid scheduleEntryId, CancellationToken ct) =>
        dbContext.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.ScheduleEntryId == scheduleEntryId && h.Status != "cancelled", ct);

    private async Task EnlistSupperWeeksAsync(IEnumerable<DateOnly> weeks, CancellationToken ct)
    {
        var mondays = weeks.Distinct().Order().ToArray();
        var usual = await SupperServingsService.ReadUsualAsync(dbContext, ct);
        await SupperServingsService.MaterializeInheritedAsync(dbContext, clock, calendar, usual.Count, ct, mondays, preserveOverrides: false);
        await projectionInvalidation.EnlistWeeksAsync(mondays, ct);
    }

    private async Task<bool> RefreshCommittedWeekAsync(DateOnly monday, DeploymentCalendarContext context, string? excludeConnectionId)
    {
        var complete = true;
        var workflowId = dbContext.WeeklyPlans.Local.SingleOrDefault(x => x.WeekStartDate == monday)?.ServingRefreshWorkflowId;
        try { await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, context); }
        catch (Exception ex)
        {
            complete = false;
            try
            {
                if (workflowId is { } ownedJob) await projectionInvalidation.MarkFailedAsync(monday, ownedJob, CancellationToken.None);
            }
            catch (Exception statusEx) { logger.LogWarning(statusEx, "Plan committed; refresh failure status could not be persisted for {Week}", monday); }
            logger.LogWarning(ex, "Plan committed; grocery refresh failed for {Week}", monday);
        }
        try { await publisher.PublishWeekUpdatedAsync(await scheduleRead.ReadScheduleAsync(GetWeekOffset(monday, context), context), excludeConnectionId); }
        catch (Exception ex) { complete = false; logger.LogWarning(ex, "Plan committed; schedule publication failed for {Week}", monday); }
        return complete;
    }

    private async Task<HostingOccasion?> BumpTrackedHostingVersionAsync(HostingOccasion hostingOccasion, CancellationToken ct)
    {
        var tracked = await dbContext.HostingOccasions.SingleOrDefaultAsync(h => h.Id == hostingOccasion.Id, ct);
        if (tracked is null) return null;
        tracked.Version += 1;
        tracked.UpdatedAt = clock.UtcNow;
        return tracked;
    }

    private async Task PublishHostingUpdatedSafeAsync(
        Guid? occasionId,
        DateOnly date,
        DateOnly weekStart,
        long revision,
        int? occasionVersion,
        string? excludeConnectionId)
    {
        if (occasionId is not { } id || occasionVersion is not { } version) return;
        try
        {
            await publisher.PublishHostingUpdatedAsync(id, date, weekStart, revision, version, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Dish mutation committed; hosting_updated publication failed for {OccasionId}", id);
        }
    }

    private Task<CalendarEvent?> LoadSupperForDishMutationAsync(DateOnly date, CancellationToken ct) =>
        dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .SingleOrDefaultAsync(e => e.Date == date && e.MealSlot == 0, ct);

    private static void ValidateEditableSupper([NotNull] CalendarEvent? entry, DateOnly date, Guid occurrenceId, DateOnly today)
    {
        if (entry is null)
            throw new DishConflictException("No supper exists for this date.");
        if (entry.Id != occurrenceId)
            throw new DishConflictException("This supper changed. Refresh the schedule before editing its dishes.");
        if (date < today)
            throw new DishConflictException("Past suppers cannot be modified.");
        if (entry.Status == CalendarEventStatus.Cooked || entry.PreparedAtUtc is not null)
            throw new DishConflictException("Cooked or prepared suppers cannot be modified.");
        if (entry.NonCookingKind is not null || entry.Dishes.Count == 0)
            throw new DishConflictException("This date does not hold a recipe-bearing supper.");
        if (entry.Dishes.All(d => d.PreparedAtUtc is not null))
            throw new DishConflictException("Prepared suppers cannot be modified.");
    }
}
