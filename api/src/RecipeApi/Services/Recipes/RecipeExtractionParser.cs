using System.Text.Json;
using System.Text.Json.Serialization.Metadata;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Extraction;

namespace RecipeApi.Services;

/// <summary>
/// Tolerantly parses untrusted extraction output into the canonical recipe instruction shape.
/// </summary>
public static class RecipeExtractionParser
{
    private static readonly JsonSerializerOptions Options = CreateOptions();

    public static RecipeExtractionParseResult ParseAndNormalize(string json)
    {
        var recipe = JsonSerializer.Deserialize<SchemaOrgRecipe>(json, Options);
        return new RecipeExtractionParseResult(recipe, IsSemanticallyComplete(recipe));
    }

    private static JsonSerializerOptions CreateOptions()
    {
        var resolver = new DefaultJsonTypeInfoResolver();
        resolver.Modifiers.Add(info =>
        {
            if (info.Type == typeof(SchemaOrgRecipe))
            {
                var optionalString = new OptionalStringJsonConverter();
                info.Properties.Single(p => p.Name == "recipeYield").CustomConverter = optionalString;
                info.Properties.Single(p => p.Name == "totalTime").CustomConverter = optionalString;
                info.Properties.Single(p => p.Name == "notes").CustomConverter = optionalString;
            }
        });
        var options = new JsonSerializerOptions(JsonDefaults.CaseInsensitive) { TypeInfoResolver = resolver };
        options.Converters.Add(new RecipeInstructionsJsonConverter());
        options.Converters.Add(new TolerantSupplyListJsonConverter());
        options.Converters.Add(new TolerantNutritionJsonConverter());
        return options;
    }

    internal static bool IsSemanticallyComplete(SchemaOrgRecipe? recipe) =>
        !string.IsNullOrWhiteSpace(recipe?.Name) &&
        recipe.RecipeIngredient?.Any(ingredient => !string.IsNullOrWhiteSpace(ingredient)) == true &&
        recipe.RecipeInstructions?
            .SelectMany(section => section.ItemListElement ?? [])
            .Any(step => !string.IsNullOrWhiteSpace(step.Text)) == true;
}

public sealed record RecipeExtractionParseResult(SchemaOrgRecipe? Recipe, bool IsSemanticallyComplete);
