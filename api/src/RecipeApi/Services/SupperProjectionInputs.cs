using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>Effective ingredient inputs, independent of optimistic portions-save versions.</summary>
internal static class SupperProjectionInputs
{
    internal sealed record Occurrence(CalendarEvent Event, IReadOnlyList<IngredientProjectionLineDto> Lines, string Version, int? Basis, int? Target)
    {
        public Recipe? DishRecipe { get; init; }
        public Recipe EffectiveRecipe => DishRecipe!;
        public Guid EffectiveRecipeId => DishRecipe!.Id;
    }

    private static string IngredientVersion(Guid recipeId, int? basis, int? target, IReadOnlyList<IngredientProjectionLineDto> lines)
    {
        // Preserve the original semantic shape independently of derived presentation fields.
        var stableLines = lines.Select(line => new { line.OriginalText, line.Name, line.Quantity, line.UnitText, line.Status, line.Issues });
        var groceryOperands = lines.Select(line => line.GroceryObservation);
        // Saved FoodId changes purchase meaning even when source wording and
        // amount stay identical. Mapping/content/label revisions are not operands:
        // immutable vocabulary compatibility fixes qualifiers for each stable ID.
        // Keep the exact pre-identity bytes for wholly unmapped legacy inputs.
        if (lines.Any(line => line.GroceryFoodId is not null))
            return Hash(new
            {
                RecipeId = recipeId,
                Basis = basis,
                Target = target,
                Lines = stableLines,
                GroceryOperands = groceryOperands,
                GroceryIdentityPolicy = 1,
                SavedFoodIds = lines.Select(line => line.GroceryFoodId),
                PackageOperands = lines.Select(line => line.GroceryPackage)
            });
        return lines.Any(line => line.GroceryPackage is not null)
            ? Hash(new { RecipeId = recipeId, Basis = basis, Target = target, Lines = stableLines, GroceryOperands = groceryOperands, PackageOperands = lines.Select(line => line.GroceryPackage) })
            : Hash(new { RecipeId = recipeId, Basis = basis, Target = target, Lines = stableLines, GroceryOperands = groceryOperands });
    }

    internal static bool UsesDatedPortions(CalendarEvent occurrence) => occurrence.MealSlot == 0 && occurrence.Status != CalendarEventStatus.Skipped;

    internal static string PreviewVersion(Recipe recipe, int target, IReadOnlyList<IngredientProjectionLineDto> lines)
        => IngredientVersion(recipe.Id, recipe.Servings, target, lines);

    internal static string DatedVersion(Recipe recipe, DateOnly date, string context, Guid? occurrence, int? target, IReadOnlyList<IngredientProjectionLineDto> lines) =>
        Hash(new { Date = date, Context = context, Occurrence = occurrence, Ingredients = IngredientVersion(recipe.Id, recipe.Servings, target, lines) });

    internal static string WeekVersion(IEnumerable<Occurrence> inputs) => Hash(inputs.Select(x => new { x.Event.Id, x.Event.Date, Ingredients = x.Version }));

    internal static async Task<List<Occurrence>> ReadWeekAsync(RecipeDbContext db, DateOnly monday, DateOnly today, CancellationToken ct)
    {
        var sunday = monday.AddDays(6);
        var events = await db.CalendarEvents
            .Include(x => x.Dishes)
            .ThenInclude(d => d.Recipe)
            .Where(x => x.Date >= monday && x.Date <= sunday && x.Dishes.Count > 0)
            .OrderBy(x => x.Date)
            .ThenBy(x => x.Id)
            .ToListAsync(ct);
        var rows = await db.SupperServings.AsNoTracking().Where(x => x.Date >= monday && x.Date <= sunday).ToListAsync(ct);
        var usual = (await SupperServingsService.ReadUsualAsync(db, ct)).Count;
        var result = new List<Occurrence>();
        foreach (var evt in events)
        {
            var servingRow = rows.SingleOrDefault(x => x.Date == evt.Date);
            var target = UsesDatedPortions(evt) ? SupperServingsService.Effective(servingRow, usual, evt.Date, today, evt) : null;

            var dishRecipes = SupperDishes.Order(evt.Dishes)
                .Where(d => d.Recipe is not null)
                .Select(d => d.Recipe!)
                .ToList();

            foreach (var dishRecipe in dishRecipes)
            {
                var lines = SupperIngredientProjection.Read(dishRecipe, target);
                var basis = UsesDatedPortions(evt) ? dishRecipe.Servings : null;
                result.Add(new Occurrence(evt, lines, IngredientVersion(dishRecipe.Id, basis, target, lines), basis, target)
                {
                    DishRecipe = dishRecipe
                });
            }
        }
        return result;
    }

    private static string Hash<T>(T value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(JsonSerializer.Serialize(value))));
}
