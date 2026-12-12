using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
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
