namespace RecipeApi.Services;

/// <summary>Shared normalization and legacy category fallback mapping for recipe meal types.</summary>
internal static class MealTypeMapping
{
    public static readonly string[] ValidMealTypes =
    [
        "Breakfast", "Brunch", "Snack", "Lunch", "Supper", "Sides", "Dessert", "Appetizer", "Beverage",
        "Celebration", "Holiday", "Tradition", "Party"
    ];

    public static string? Normalize(string? mealType)
    {
        if (string.IsNullOrWhiteSpace(mealType))
            return null;

        var clean = mealType.Trim();
        if (clean.Equals("Dinner", StringComparison.OrdinalIgnoreCase))
            return "Supper";

        foreach (var valid in ValidMealTypes)
        {
            if (valid.Equals(clean, StringComparison.OrdinalIgnoreCase))
                return valid;
        }

        return null;
    }

    public static string[]? ResolveWithLegacyCategoryFallback(string[]? mealTypes, string? legacyCategory)
    {
        if (mealTypes is { Length: > 0 })
            return mealTypes;

        var mapped = Normalize(legacyCategory);
        return mapped is null ? mealTypes : [mapped];
    }
}
