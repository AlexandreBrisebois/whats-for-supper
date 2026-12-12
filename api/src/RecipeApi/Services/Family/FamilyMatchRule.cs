namespace RecipeApi.Services;

/// <summary>
/// The one definition of a family match: more than half of all stored family members like the recipe.
/// Passes do not count. 2 of 3 and 3 of 4 match; 1 of 2 and 2 of 4 do not.
/// </summary>
internal static class FamilyMatchRule
{
    /// <summary>Equals ceil((familySize + 1) / 2).</summary>
    public static int RequiredLikes(int familySize) => familySize / 2 + 1;
}
