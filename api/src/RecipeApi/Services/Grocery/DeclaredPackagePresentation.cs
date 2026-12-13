using System.Text.Json;
using RecipeApi.Dto;

namespace RecipeApi.Services;

internal static class DeclaredPackagePresentation
{
    internal static string? Key(RecipePackageDto? package) => package is null ? null : JsonSerializer.Serialize(package);

    internal static string Append(string text, RecipePackageDto? package)
    {
        if (package is null) return text;
        var capacity = GroceryUnit.UsesDecimalDisplay(package.Capacity.Unit.Text)
            ? StructuredRecipeContentStore.Format(package.Capacity.Amount, package.Capacity.Unit.Text)
            : StructuredRecipeContentStore.FormatRaw(package.Capacity.Amount);
        return $"{text} ({capacity} {package.Capacity.Unit.Text} / {package.CountUnit.Text}; {package.Basis})";
    }
}
