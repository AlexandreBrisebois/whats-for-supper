using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Utils;

namespace RecipeApi.Services;

internal sealed record GroceryWeekSupplySnapshot(
    List<SupperProjectionInputs.Occurrence> Inputs,
    List<GroceryRecomputedGroup> Grouped);

/// <summary>
/// Reads weekly supper projection inputs, validates retained food-vocabulary
/// authority, loads ingredient category overrides, and aggregates supply lines.
/// </summary>
public sealed class GroceryWeekSupplyCollector(
    AisleMapper aisleMapper,
    IClock clock,
    DeploymentCalendar calendar,
    ILogger<GroceryWeekSupplyCollector> logger,
    FoodVocabularyStore? vocabulary)
{
    internal async Task<GroceryWeekSupplySnapshot> CollectAsync(
        RecipeDbContext db, DateOnly monday, CancellationToken ct)
    {
        var inputs = await SupperProjectionInputs.ReadWeekAsync(db, monday, calendar.Capture(clock.UtcNow).Today, ct);
        // A saved UUID is usable only with its exact retained mapping authority.
        // Validate before any grocery row/check/baseline write; never rematch aliases.
        var savedRecipes = inputs.Select(input => input.EffectiveRecipe).DistinctBy(recipe => recipe.Id).ToArray();
        var presentation = vocabulary is null
            ? null
            : await vocabulary.CapturePresentationAsync(savedRecipes.Select(recipe => recipe.FoodMappingEvidence), ct);
        foreach (var recipe in savedRecipes)
        {
            if (StructuredRecipeContentStore.Read(recipe) is not { } content) continue;
            var hasMapping = content.IngredientLines.Any(line => line.Shopping.FoodId is not null);
            var authority = hasMapping
                ? presentation?.Authority ?? throw new InvalidDataException("Mapped groceries require retained vocabulary authority.")
                : new FoodVocabularyAuthority(null, []);
            FoodMappingQualification.Validate(content, recipe.FoodMappingEvidence, authority, recipe.Id);
        }

        var supplyEntries = new List<GrocerySupplyEntry>();
        foreach (var input in inputs)
        {
            var supplies = input.Lines.Select(line => new GrocerySupplyEntry(
                DisplayName: line.Name,
                Quantity: line.Quantity,
                UnitText: line.UnitText,
                RecipeId: input.EffectiveRecipeId,
                // Canonical null is an independently unknown amount, including
                // when it shares a bucket with a measured contribution. Legacy
                // qualitative classification retains its existing compatibility.
                QuantityComplete: line.GroceryObservation.Quantity is not null || line.Status == "unquantified" && line.SavedIngredientLineId is null,
                ExactQuantity: line.GroceryObservation.Quantity,
                Member: $"{input.Event.Id:D}:{input.EffectiveRecipeId:D}:{IngredientNormalizer.Normalize(line.Name)}",
                InputFingerprint: GroceryDemandEvidence.Fingerprint(new
                {
                    input.Event.Id,
                    RecipeId = input.EffectiveRecipeId,
                    input.Basis,
                    input.Target,
                    line.OriginalText,
                    line.Name,
                    line.UnitText,
                    GroceryRecordedNumberToken = (string?)null
                }),
                Contributor: line.SavedIngredientLineId is { } lineId && line.GroceryPurchaseIdentity is { } purchase
                    ? new GroceryContributor(input.Event.Id, input.EffectiveRecipeId, lineId, purchase) : null,
                Package: line.GroceryPackage,
                FoodId: line.GroceryFoodId));
            supplyEntries.AddRange(supplies
                .OrderBy(s => s.DisplayName, StringComparer.Ordinal)
                .ThenBy(s => s.UnitText, StringComparer.Ordinal)
                .ThenBy(s => s.Quantity)
                .ThenBy(s => s.RecipeId));
        }

        if (supplyEntries.Count == 0)
        {
            logger.LogDebug("No supply entries found for week starting {Monday} — writing empty grocery_items", monday);
        }

        // Normalize names and look up sections.
        // Collect all distinct normalized keys so we can batch-query ingredient_categories.
        var normalizedKeys = supplyEntries
            .Select(s => IngredientNormalizer.Normalize(s.DisplayName))
            .Where(k => !string.IsNullOrEmpty(k))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();
        var legacyNormalizedKeys = supplyEntries
            .Select(s => GroceryLineAggregator.LegacyNormalize(s.DisplayName))
            .Where(k => !string.IsNullOrEmpty(k))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();
        var categoryLookupKeys = normalizedKeys
            .Concat(legacyNormalizedKeys)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        Dictionary<string, IngredientCategory> categoryMap = new(StringComparer.Ordinal);
        if (categoryLookupKeys.Count > 0)
        {
            var dbCategories = await db.IngredientCategories
                .Where(ic => categoryLookupKeys.Contains(ic.NormalizedKey))
                .OrderBy(ic => ic.NormalizedKey)
                .ToListAsync(ct);

            foreach (var cat in dbCategories)
                categoryMap[cat.NormalizedKey] = cat;
        }

        // Build intermediate items and group compatible counts by name/unit and exact declared purchase.
        var intermediate = GroceryLineAggregator.BuildIntermediateItems(supplyEntries, categoryMap, aisleMapper);
        var grouped = GroceryLineAggregator.AggregateGroups(intermediate, categoryMap, presentation);
        return new GroceryWeekSupplySnapshot(inputs, grouped);
    }
}
