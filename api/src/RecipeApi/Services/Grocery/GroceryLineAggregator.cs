using System.Globalization;
using System.Text;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Utils;

namespace RecipeApi.Services;

internal sealed record GrocerySupplyEntry(
    string DisplayName,
    double? Quantity,
    string? UnitText,
    Guid RecipeId,
    bool QuantityComplete,
    GroceryQuantity? ExactQuantity,
    string Member,
    string InputFingerprint,
    GroceryContributor? Contributor,
    RecipePackageDto? Package,
    Guid? FoodId);

internal sealed record GroceryIntermediateItem(
    string DisplayName,
    string NormalizedKey,
    string LegacyNormalizedKey,
    string Section,
    int CategoryMatchPriority,
    string? CategorySource,
    double? Quantity,
    string? UnitText,
    Guid RecipeId,
    bool QuantityComplete,
    GroceryQuantity? ExactQuantity,
    string Member,
    string InputFingerprint,
    GroceryContributor? Contributor,
    RecipePackageDto? Package,
    Guid? FoodId);

internal sealed record GroceryRecomputedGroup(
    GroceryLineItemDto Line,
    IReadOnlySet<string> LegacyNormalizedKeys,
    string BucketUnit,
    RecipePackageDto? Package,
    GroceryDemandEvidence Evidence);

/// <summary>
/// Pure grocery supply normalization, aisle/category resolution, unit-family grouping, and exact quantity folding.
/// </summary>
internal static class GroceryLineAggregator
{
    private static readonly Dictionary<GrocerySection, string> SectionDisplayNames = new()
    {
        [GrocerySection.Produce] = "Produce",
        [GrocerySection.Meat] = "Meat",
        [GrocerySection.Seafood] = "Seafood",
        [GrocerySection.DairyAndEggs] = "Dairy & Eggs",
        [GrocerySection.Frozen] = "Frozen",
        [GrocerySection.Bakery] = "Bakery",
        [GrocerySection.Pantry] = "Pantry",
        [GrocerySection.Beverages] = "Beverages",
        [GrocerySection.Deli] = "Deli",
        [GrocerySection.Grocery] = "Grocery",
    };

    internal static List<GroceryIntermediateItem> BuildIntermediateItems(
        IReadOnlyList<GrocerySupplyEntry> supplyEntries,
        IReadOnlyDictionary<string, IngredientCategory> categoryMap,
        AisleMapper aisleMapper)
    {
        var intermediate = new List<GroceryIntermediateItem>();

        foreach (var entry in supplyEntries)
        {
            var normalizedKey = IngredientNormalizer.Normalize(entry.DisplayName);
            if (string.IsNullOrEmpty(normalizedKey))
                continue;
            var legacyNormalizedKey = LegacyNormalize(entry.DisplayName);

            string section;
            var categoryMatchPriority = 0;
            string? categorySource = null;
            if (categoryMap.TryGetValue(normalizedKey, out var dbSection))
            {
                section = dbSection.GrocerySection;
                categorySource = dbSection.Source;
                categoryMatchPriority = 2;
            }
            else if (categoryMap.TryGetValue(legacyNormalizedKey, out var legacyDbSection))
            {
                section = legacyDbSection.GrocerySection;
                categorySource = legacyDbSection.Source;
                categoryMatchPriority = 1;
            }
            else
            {
                var grocerySection = aisleMapper.MapToSection(normalizedKey);
                section = SectionDisplayNames[grocerySection];
            }

            intermediate.Add(new GroceryIntermediateItem(
                entry.DisplayName, normalizedKey, legacyNormalizedKey, section,
                categoryMatchPriority, categorySource, entry.Quantity, entry.UnitText,
                entry.RecipeId, entry.QuantityComplete, entry.ExactQuantity,
                entry.Member, entry.InputFingerprint, entry.Contributor, entry.Package, entry.FoodId));
        }

        return intermediate;
    }

    internal static List<GroceryRecomputedGroup> AggregateGroups(
        IReadOnlyList<GroceryIntermediateItem> intermediate,
        IReadOnlyDictionary<string, IngredientCategory> categoryMap,
        FoodVocabularyPresentationCapture? presentation)
    {
        return intermediate
            .OrderBy(item => item.NormalizedKey, StringComparer.Ordinal)
            .ThenBy(item => GroceryUnit.Read(item.UnitText).Bucket, StringComparer.Ordinal)
            .ThenBy(item => item.DisplayName, StringComparer.Ordinal)
            .ThenBy(item => item.Section, StringComparer.Ordinal)
            .ThenBy(item => item.UnitText, StringComparer.Ordinal)
            .ThenBy(item => item.Quantity)
            .ThenBy(item => item.RecipeId)
            .GroupBy(item =>
            {
                var bucketUnit = GroceryUnit.Read(item.UnitText).Bucket;
                return (
                    Identity: item.FoodId is { } food ? "food:" + food.ToString("D") : "fallback:" + item.NormalizedKey,
                    BucketUnit: bucketUnit,
                    PackageKey: DeclaredPackagePresentation.Key(item.Package));
            })
            .Select(g =>
            {
                var first = g.First();
                var section = g
                    .Where(item => item.CategoryMatchPriority > 0)
                    .OrderByDescending(item => item.CategoryMatchPriority)
                    .ThenBy(item => item.LegacyNormalizedKey, StringComparer.Ordinal)
                    .ThenBy(item => item.Section, StringComparer.Ordinal)
                    .Select(item => item.Section)
                    .FirstOrDefault() ?? first.Section;

                if (first.FoodId is not null)
                {
                    var manual = g.SelectMany(item => CategoryKeys(item.DisplayName)).Distinct(StringComparer.Ordinal)
                        .Select(key => categoryMap.GetValueOrDefault(key)).Where(category => category?.Source == "manual")
                        .Select(category => category!.GrocerySection).Distinct(StringComparer.Ordinal).ToArray();
                    if (manual.Length > 0) section = manual.Length == 1 ? manual[0] : "Grocery";
                    var correction = presentation?.Overrides.SingleOrDefault(row => row.FoodId == first.FoodId);
                    if (correction?.ProtectedFields.Contains("grocerySection") == true) section = correction.GrocerySection ?? "Grocery";
                }
                var unit = GroceryUnit.Read(first.UnitText);

                // Invalid conversions and overflow remain unresolved, never JSON numbers.
                GroceryQuantity? exactTotal = null;
                var bounded = true;
                foreach (var item in g.Where(item => item.ExactQuantity is not null))
                {
                    var definition = GroceryUnit.Read(item.UnitText);
                    var converted = QuantityMath.Scale(item.ExactQuantity, definition.Numerator, definition.Denominator);
                    if (converted is null) { bounded = false; break; }
                    exactTotal = QuantityMath.Add(exactTotal, converted);
                    if (exactTotal is null) { bounded = false; break; }
                }
                if (!bounded) exactTotal = null;
                double? totalQuantity = exactTotal?.Value is { } scalar
                    ? double.Parse(scalar.N, CultureInfo.InvariantCulture) / double.Parse(scalar.D, CultureInfo.InvariantCulture) : null;
                var quantityComplete = g.All(item => item.QuantityComplete) && bounded;

                var emittedUnit = unit.Text;
                var recipeIds = g.Select(x => x.RecipeId).Distinct().OrderBy(id => id).ToList();

                return new GroceryRecomputedGroup(
                    new GroceryLineItemDto(
                        DisplayName: DeclaredPackagePresentation.Append(first.NormalizedKey, first.Package),
                        NormalizedKey: first.NormalizedKey,
                        Section: section,
                        Quantity: totalQuantity,
                        UnitText: emittedUnit,
                        RecipeIds: recipeIds,
                        QuantityComplete: quantityComplete)
                    { ExactQuantity = exactTotal, FoodId = first.FoodId },
                    g.Select(item => item.LegacyNormalizedKey).ToHashSet(StringComparer.Ordinal),
                    g.Key.BucketUnit,
                    first.Package,
                    new GroceryDemandEvidence(
                        GroceryDemandEvidence.Fingerprint(g.Select(item => item.InputFingerprint).Order(StringComparer.Ordinal)),
                        g.Select(item => item.Member).Distinct(StringComparer.Ordinal).Order(StringComparer.Ordinal).ToArray(),
                        g.All(item => item.Contributor is not null)
                            ? g.Select(item => item.Contributor!).OrderBy(x => x.OccurrenceId).ThenBy(x => x.RecipeId).ThenBy(x => x.IngredientLineId).ToArray() : null));
            })
            .OrderBy(group => group.Line.NormalizedKey, StringComparer.Ordinal)
            .ThenBy(group => group.BucketUnit, StringComparer.Ordinal)
            .ThenBy(group => DeclaredPackagePresentation.Key(group.Package), StringComparer.Ordinal)
            .ThenBy(group => group.Line.DisplayName, StringComparer.Ordinal)
            .ToList();
    }

    internal static string[] CategoryKeys(string name) => new[] { IngredientNormalizer.Normalize(name), LegacyNormalize(name) }
        .Where(key => !string.IsNullOrWhiteSpace(key)).Distinct(StringComparer.Ordinal).ToArray();

    internal static string LegacyNormalize(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw))
            return string.Empty;

        var decomposed = raw.Normalize(NormalizationForm.FormD);
        var stripped = new StringBuilder(decomposed.Length);
        foreach (var character in decomposed)
        {
            if (CharUnicodeInfo.GetUnicodeCategory(character) != UnicodeCategory.NonSpacingMark)
                stripped.Append(character);
        }

        return string.Join(' ', stripped.ToString().ToLowerInvariant().Trim().Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    }

    internal static bool IsKnownPackageTransition(string previousIdentity, RecipePackageDto? currentPackage)
    {
        try
        {
            using var document = JsonDocument.Parse(previousIdentity);
            var identity = document.RootElement;
            if (identity.ValueKind != JsonValueKind.Object
                || !identity.TryGetProperty("fallback", out var name) || name.ValueKind != JsonValueKind.String
                || !identity.TryGetProperty("bucket", out var bucket) || bucket.ValueKind != JsonValueKind.String)
                return false;
            if (!identity.TryGetProperty("package", out var package)) return currentPackage is not null;
            return package.ValueKind == JsonValueKind.Object
                && package.TryGetProperty("countUnit", out var count) && count.ValueKind == JsonValueKind.Object
                && count.TryGetProperty("text", out var countText) && countText.ValueKind == JsonValueKind.String
                && package.TryGetProperty("capacity", out var capacity) && capacity.ValueKind == JsonValueKind.Object
                && capacity.TryGetProperty("amount", out var amount) && amount.ValueKind == JsonValueKind.Object
                && QuantityMath.IsCanonical(amount.Deserialize<GroceryQuantity>())
                && capacity.TryGetProperty("unit", out var unit) && unit.ValueKind == JsonValueKind.Object
                && unit.TryGetProperty("text", out var unitText) && unitText.ValueKind == JsonValueKind.String
                && package.TryGetProperty("basis", out var basis) && basis.ValueKind == JsonValueKind.String
                && basis.GetString() is ("net" or "drained" or "unspecified");
        }
        catch (JsonException) { return false; }
    }
}
