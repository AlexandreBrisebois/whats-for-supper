using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class DishConflictException(string message) : Exception(message);

public static class SupperDishes
{
    public static string DeriveRole(IReadOnlyCollection<string>? mealTypes)
    {
        if (mealTypes is null or { Count: 0 }) return "main";
        if (mealTypes.Any(m => string.Equals(m, "Sides", StringComparison.OrdinalIgnoreCase))) return "side";
        if (mealTypes.Any(m => string.Equals(m, "Dessert", StringComparison.OrdinalIgnoreCase))) return "dessert";
        if (mealTypes.Any(m => string.Equals(m, "Appetizer", StringComparison.OrdinalIgnoreCase))) return "appetizer";
        if (mealTypes.Any(m => string.Equals(m, "Beverage", StringComparison.OrdinalIgnoreCase))) return "beverage";
        return "main";
    }

    public static int CourseRank(string role) => role switch
    {
        "appetizer" => 1,
        "main" => 2,
        "side" => 3,
        "dessert" => 4,
        "beverage" => 5,
        _ => 6,
    };

    public static List<SupperDish> Order(IEnumerable<SupperDish> dishes) =>
        dishes
            .OrderBy(d => d.Position == 0 ? 0 : 1)
            .ThenBy(d => CourseRank(d.Role))
            .ThenBy(d => d.Position)
            .ThenBy(d => d.RecipeId)
            .ToList();

    internal static void RenumberRemaining(CalendarEvent entry, SupperDish headline)
    {
        headline.Position = 0;
        short nextPos = 1;
        foreach (var dish in entry.Dishes
            .Where(d => d.RecipeId != headline.RecipeId)
            .OrderBy(d => d.Position)
            .ThenBy(d => d.RecipeId))
        {
            dish.Position = nextPos++;
        }
    }

    internal static async Task SetSingleDishAsync(RecipeDbContext db, CalendarEvent entry, Recipe recipe, CancellationToken ct)
    {
        var existing = await db.SupperDishes.Where(d => d.OccurrenceId == entry.Id).ToListAsync(ct);
        if (existing.Count > 0)
            db.SupperDishes.RemoveRange(existing);
        entry.Dishes.Clear();

        var dish = new SupperDish
        {
            OccurrenceId = entry.Id,
            RecipeId = recipe.Id,
            Role = DeriveRole(recipe.MealTypes),
            Position = 0,
            PreparedOn = entry.PreparedOn,
            PreparedAtUtc = entry.PreparedAtUtc,
            Recipe = recipe,
        };
        entry.Dishes.Add(dish);
        db.SupperDishes.Add(dish);
    }

    internal static void SetHeadline(CalendarEvent entry, SupperDish dish)
    {
        RenumberRemaining(entry, dish);
    }

    internal static async Task SetHeadlineAsync(RecipeDbContext db, CalendarEvent entry, Recipe recipe, CancellationToken ct)
    {
        if (db.Entry(entry).State != EntityState.Added && !db.Entry(entry).Collection(e => e.Dishes).IsLoaded)
        {
            await db.Entry(entry).Collection(e => e.Dishes).LoadAsync(ct);
        }

        var existing = entry.Dishes.SingleOrDefault(d => d.RecipeId == recipe.Id);
        var oldHeadline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).FirstOrDefault();

        if (existing is not null)
        {
            if (oldHeadline is not null && oldHeadline.RecipeId != existing.RecipeId)
            {
                entry.Dishes.Remove(oldHeadline);
                db.SupperDishes.Remove(oldHeadline);
            }
            RenumberRemaining(entry, existing);
            return;
        }

        if (oldHeadline is not null)
        {
            entry.Dishes.Remove(oldHeadline);
            db.SupperDishes.Remove(oldHeadline);
        }

        var dish = new SupperDish
        {
            OccurrenceId = entry.Id,
            RecipeId = recipe.Id,
            Role = DeriveRole(recipe.MealTypes),
            Position = 0,
            PreparedOn = entry.PreparedOn,
            PreparedAtUtc = entry.PreparedAtUtc,
            Recipe = recipe,
        };
        entry.Dishes.Add(dish);
        db.SupperDishes.Add(dish);
        RenumberRemaining(entry, dish);
    }

    internal static async Task SwapDishesAsync(RecipeDbContext db, CalendarEvent fromEvent, CalendarEvent toEvent, CancellationToken ct)
    {
        var fromSnapshots = fromEvent.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId)
            .Select(d => (d.RecipeId, d.Role, d.Position, d.PreparedOn, d.PreparedAtUtc, d.Recipe)).ToList();
        var toSnapshots = toEvent.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId)
            .Select(d => (d.RecipeId, d.Role, d.Position, d.PreparedOn, d.PreparedAtUtc, d.Recipe)).ToList();

        db.SupperDishes.RemoveRange(fromEvent.Dishes.ToArray());
        db.SupperDishes.RemoveRange(toEvent.Dishes.ToArray());
        fromEvent.Dishes.Clear();
        toEvent.Dishes.Clear();
        await db.SaveChangesAsync(ct);

        foreach (var item in toSnapshots)
        {
            var dish = new SupperDish
            {
                OccurrenceId = fromEvent.Id,
                RecipeId = item.RecipeId,
                Role = item.Role,
                Position = item.Position,
                PreparedOn = item.PreparedOn,
                PreparedAtUtc = item.PreparedAtUtc,
                Recipe = item.Recipe,
            };
            fromEvent.Dishes.Add(dish);
            db.SupperDishes.Add(dish);
        }
        foreach (var item in fromSnapshots)
        {
            var dish = new SupperDish
            {
                OccurrenceId = toEvent.Id,
                RecipeId = item.RecipeId,
                Role = item.Role,
                Position = item.Position,
                PreparedOn = item.PreparedOn,
                PreparedAtUtc = item.PreparedAtUtc,
                Recipe = item.Recipe,
            };
            toEvent.Dishes.Add(dish);
            db.SupperDishes.Add(dish);
        }
    }

    internal static void MoveDishesToNewEntry(RecipeDbContext db, CalendarEvent source, CalendarEvent destination, bool preservePrepared)
    {
        foreach (var src in source.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).ToList())
        {
            var dish = new SupperDish
            {
                OccurrenceId = destination.Id,
                RecipeId = src.RecipeId,
                Role = src.Role,
                Position = src.Position,
                PreparedOn = preservePrepared ? src.PreparedOn : null,
                PreparedAtUtc = preservePrepared ? src.PreparedAtUtc : null,
                Recipe = src.Recipe,
            };
            destination.Dishes.Add(dish);
            db.SupperDishes.Add(dish);
        }
        db.SupperDishes.RemoveRange(source.Dishes.ToArray());
        source.Dishes.Clear();
    }

    internal static IReadOnlyList<Guid> ClearDishes(RecipeDbContext db, CalendarEvent entry)
    {
        var allPrepared = entry.Status == CalendarEventStatus.Cooked || entry.PreparedAtUtc is not null;
        var preparedRecipeIds = entry.Dishes
            .Where(d => allPrepared || d.PreparedAtUtc is not null)
            .Select(d => d.RecipeId)
            .Distinct()
            .ToArray();
        db.SupperDishes.RemoveRange(entry.Dishes.ToArray());
        entry.Dishes.Clear();
        return preparedRecipeIds;
    }
}

public partial class ScheduleService
{
    public async Task<ScheduleDayDto> UpsertSupperDishAsync(
        DateOnly date,
        Guid recipeId,
        UpsertSupperDishDto dto,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var context = _calendar.Capture(_clock.UtcNow);
        var monday = GetMonday(date);
        var weekOffset = GetWeekOffset(monday, context);
        ScheduleDayDto result;
        var changed = false;
        long revision = 0;
        Guid? updatedHostingId = null;
        int? updatedHostingVersion = null;

        await using (var transaction = await SupperServingsService.BeginAsync(_dbContext, ct))
        {
            var recipe = await _dbContext.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId, ct)
                ?? throw new KeyNotFoundException("Recipe not found.");

            var entry = await LoadSupperForDishMutationAsync(date, ct);
            var hostingOccasion = entry is null ? null : await GetActiveHostingOccasionAsync(entry.Id, ct);
            if (hostingOccasion is not null && !string.Equals(hostingOccasion.Status, "chosen", StringComparison.Ordinal))
                throw new DishConflictException("Open hosting occasions cannot be edited through dish endpoints.");
            ValidateEditableSupper(entry, date, dto.OccurrenceId, context.Today);

            if (hostingOccasion is not null && dto.Headline == true)
                throw new DishConflictException("The chosen hosting headline dish can only be changed via hosting.");

            var existing = entry.Dishes.SingleOrDefault(d => d.RecipeId == recipeId);
            var requestHeadline = dto.Headline == true;

            if (existing is not null)
            {
                if (requestHeadline && existing.Position != 0)
                {
                    SupperDishes.SetHeadline(entry, existing);
                    changed = true;
                }
            }
            else
            {
                var role = SupperDishes.DeriveRole(recipe.MealTypes);
                var currentHeadline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).FirstOrDefault();
                var makeHeadline = hostingOccasion is null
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
                _dbContext.SupperDishes.Add(newDish);

                if (makeHeadline)
                    SupperDishes.RenumberRemaining(entry, newDish);

                changed = true;
            }

            if (changed)
            {
                if (hostingOccasion is not null)
                {
                    hostingOccasion = await BumpTrackedHostingVersionAsync(hostingOccasion, ct) ?? hostingOccasion;
                    updatedHostingId = hostingOccasion.Id;
                    updatedHostingVersion = hostingOccasion.Version;
                }
                await _dbContext.SaveChangesAsync(ct);
                await EnlistSupperWeeksAsync([monday], ct);
                revision = await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
                if (transaction is not null) await transaction.CommitAsync(ct);
            }

            if (hostingOccasion is not null)
            {
                var liveMembers = await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var liveRecipeIds = await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
                result = BuildScheduleDayDto(date, entry, hostingOccasion, liveMembers, liveRecipeIds);
            }
            else
            {
                result = BuildScheduleDayDto(date, entry);
            }
        }

        if (changed)
        {
            await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
            await PublishHostingUpdatedSafeAsync(
                updatedHostingId,
                date,
                monday,
                revision,
                updatedHostingVersion,
                excludeConnectionId);
            try { await _publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId); }
            catch (Exception ex) { _logger.LogWarning(ex, "Dish upsert committed; suggestion publication failed for {Week}", monday); }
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
        var context = _calendar.Capture(_clock.UtcNow);
        var monday = GetMonday(date);
        var weekOffset = GetWeekOffset(monday, context);
        ScheduleDayDto result;
        HostingOccasion? updatedHosting = null;
        long revision;
        int? updatedHostingVersion = null;

        await using (var transaction = await SupperServingsService.BeginAsync(_dbContext, ct))
        {
            var entry = await LoadSupperForDishMutationAsync(date, ct);
            var hostingOccasion = entry is null ? null : await GetActiveHostingOccasionAsync(entry.Id, ct);
            if (hostingOccasion is not null && !string.Equals(hostingOccasion.Status, "chosen", StringComparison.Ordinal))
                throw new DishConflictException("Open hosting occasions cannot be edited through dish endpoints.");
            ValidateEditableSupper(entry, date, occurrenceId, context.Today);

            var target = entry.Dishes.SingleOrDefault(d => d.RecipeId == recipeId)
                ?? throw new KeyNotFoundException("Dish not found on this supper.");

            if (hostingOccasion is not null && target.Position == 0)
                throw new DishConflictException("The chosen hosting headline dish can only be changed via hosting.");

            if (entry.Dishes.Count <= 1)
                throw new DishConflictException("Cannot remove the only dish of a supper; clear the supper instead.");

            var wasHeadline = target.Position == 0;
            entry.Dishes.Remove(target);
            _dbContext.SupperDishes.Remove(target);

            if (wasHeadline)
            {
                var nextHeadline = entry.Dishes
                    .Where(d => d.Role == "main")
                    .OrderBy(d => d.Position)
                    .ThenBy(d => d.RecipeId)
                    .FirstOrDefault()
                    ?? entry.Dishes
                        .OrderBy(d => SupperDishes.CourseRank(d.Role))
                        .ThenBy(d => d.Position)
                        .ThenBy(d => d.RecipeId)
                        .First();
                SupperDishes.RenumberRemaining(entry, nextHeadline);
            }
            else
            {
                var headline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).First();
                SupperDishes.RenumberRemaining(entry, headline);
            }

            if (entry.Dishes.Count > 0 &&
                entry.Dishes.All(d => d.PreparedAtUtc is not null) &&
                entry.Status != CalendarEventStatus.Cooked)
            {
                var remainingHeadline = entry.Dishes
                    .OrderBy(d => d.Position)
                    .ThenBy(d => d.RecipeId)
                    .First();
                var headlineRecipe = remainingHeadline.Recipe;
                var row = await _dbContext.SupperServings.AsNoTracking().SingleOrDefaultAsync(x => x.Date == date, ct);
                var usual = (await SupperServingsService.ReadUsualAsync(_dbContext, ct)).Count;
                var targetServings = SupperServingsService.Effective(row, usual, date, context.Today, entry);
                var lines = headlineRecipe is not null
                    ? SupperIngredientProjection.Read(headlineRecipe, targetServings)
                    : [];

                entry.Status = CalendarEventStatus.Cooked;
                entry.PreparedAtUtc = entry.Dishes.Max(d => d.PreparedAtUtc);
                entry.PreparedOn = entry.Dishes
                    .Where(d => d.PreparedOn.HasValue)
                    .Select(d => d.PreparedOn!.Value)
                    .DefaultIfEmpty(context.Today)
                    .Max();
                entry.PreparedServings = targetServings;
                entry.PreparedOriginalServings = headlineRecipe?.Servings;
                entry.PreparationPlanToken = PreparationPlanToken(entry);
                entry.PreparationServingVersion = headlineRecipe is not null
                    ? SupperProjectionInputs.DatedVersion(headlineRecipe, date, "assigned", entry.Id, targetServings, lines)
                    : null;
            }

            if (hostingOccasion is not null)
            {
                updatedHosting = await BumpTrackedHostingVersionAsync(hostingOccasion, ct) ?? hostingOccasion;
                updatedHostingVersion = updatedHosting.Version;
            }
            await _dbContext.SaveChangesAsync(ct);
            await EnlistSupperWeeksAsync([monday], ct);
            revision = await ScheduleRevisionClock.BumpAsync(_dbContext, ct);
            if (transaction is not null) await transaction.CommitAsync(ct);

            if (updatedHosting is not null)
            {
                var liveMembers = await _dbContext.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var liveRecipeIds = await _dbContext.Recipes.AsNoTracking().Select(r => r.Id).ToHashSetAsync(ct);
                result = BuildScheduleDayDto(date, entry, updatedHosting, liveMembers, liveRecipeIds);
            }
            else
            {
                result = BuildScheduleDayDto(date, entry);
            }
        }

        await RefreshCommittedWeekAsync(monday, context, excludeConnectionId);
        await PublishHostingUpdatedSafeAsync(
            updatedHosting?.Id,
            date,
            monday,
            revision,
            updatedHostingVersion,
            excludeConnectionId);
        try { await _publisher.PublishFillTheGapInvalidatedAsync(weekOffset, monday, excludeConnectionId); }
        catch (Exception ex) { _logger.LogWarning(ex, "Dish removal committed; suggestion publication failed for {Week}", monday); }

        return result;
    }

    private async Task<HostingOccasion?> BumpTrackedHostingVersionAsync(HostingOccasion hostingOccasion, CancellationToken ct)
    {
        var tracked = await _dbContext.HostingOccasions.SingleOrDefaultAsync(h => h.Id == hostingOccasion.Id, ct);
        if (tracked is null) return null;
        tracked.Version += 1;
        tracked.UpdatedAt = _clock.UtcNow;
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
            await _publisher.PublishHostingUpdatedAsync(id, date, weekStart, revision, version, excludeConnectionId);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Dish mutation committed; hosting_updated publication failed for {OccasionId}", id);
        }
    }

    private Task<CalendarEvent?> LoadSupperForDishMutationAsync(DateOnly date, CancellationToken ct) =>
        _dbContext.CalendarEvents
            .Include(e => e.Dishes)
            .ThenInclude(d => d.Recipe)
            .SingleOrDefaultAsync(e => e.Date == date && e.MealSlot == 0, ct);

    private static void ValidateEditableSupper([System.Diagnostics.CodeAnalysis.NotNull] CalendarEvent? entry, DateOnly date, Guid occurrenceId, DateOnly today)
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
        if (entry.Dishes.Count > 0 && entry.Dishes.All(d => d.PreparedAtUtc is not null))
            throw new DishConflictException("Prepared suppers cannot be modified.");
    }
}
