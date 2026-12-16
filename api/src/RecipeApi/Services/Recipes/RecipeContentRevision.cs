using System.Security.Cryptography;
using System.Text.Json;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed class RecipeContentConflictException(string currentContentRevision, bool upgradeRequired)
    : Exception("Recipe content requires refresh before saving.")
{
    public string CurrentContentRevision { get; } = currentContentRevision;
    public bool UpgradeRequired { get; } = upgradeRequired;
}

internal static class RecipeContentRevision
{
    public static string Legacy(Recipe recipe, string? legacyIngredients = null) => "legacy." + Convert.ToHexString(SHA256.HashData(
        JsonSerializer.SerializeToUtf8Bytes(new { recipe.Id, Ingredients = Stable(legacyIngredients), recipe.Servings, RawMetadata = Stable(recipe.RawMetadata) })));

    private static string? Stable(string? value)
    {
        try { return value is null ? null : StructuredRecipeContentStore.NormalizeJson(value); }
        catch (JsonException) { return value; }
    }
}
