using System.Text.Json;
using System.Text.Json.Serialization;

namespace RecipeApi.Models;

public sealed record SchemaOrgRecipeDocument(
    [property: JsonPropertyName("@context")] string Context,
    [property: JsonPropertyName("@type")] string Type,
    string InLanguage,
    string Name,
    string? Description,
    SchemaOrgOrganization? Publisher,
    string? IsBasedOn,
    string? RecipeYield,
    string? PrepTime,
    string? CookTime,
    string? TotalTime,
    string? RecipeCuisine,
    string? RecipeCategory,
    IReadOnlyList<string>? SuitableForDiet,
    IReadOnlyList<string> RecipeIngredient,
    IReadOnlyList<SchemaOrgHowToSupply> Supply,
    IReadOnlyList<SchemaOrgHowToTool> Tool,
    IReadOnlyList<SchemaOrgHowToSection> RecipeInstructions,
    IReadOnlyList<SchemaOrgComment>? Comment,
    NutritionInformation? Nutrition);

public sealed record SchemaOrgOrganization(
    [property: JsonPropertyName("@type")] string Type,
    string Name);

public sealed record SchemaOrgPropertyValue(
    [property: JsonPropertyName("@type")] string Type,
    string Name,
    JsonElement Value);

public sealed record SchemaOrgQuantitativeValue(
    [property: JsonPropertyName("@type")] string Type,
    double? Value,
    string? UnitText,
    IReadOnlyList<SchemaOrgPropertyValue>? AdditionalProperty);

public sealed record SchemaOrgHowToSupply(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    string Name,
    string? Description,
    SchemaOrgQuantitativeValue? RequiredQuantity);

public sealed record SchemaOrgHowToTool(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    string Name,
    string? Description);

public sealed record SchemaOrgHowToSection(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    int Position,
    string? Name,
    IReadOnlyList<SchemaOrgHowToStep> ItemListElement);

public sealed record SchemaOrgHowToStep(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    int Position,
    string Text,
    IReadOnlyList<SchemaOrgHowToDirection> ItemListElement);

public sealed record SchemaOrgHowToDirection(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    int Position,
    string Text,
    string? PerformTime,
    IReadOnlyList<SchemaOrgHowToToolRef> Tool,
    IReadOnlyList<SchemaOrgDirectionSupply> Supply);

public sealed record SchemaOrgHowToToolRef(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    string Name);

public sealed record SchemaOrgDirectionSupply(
    [property: JsonPropertyName("@type")] string Type,
    string Identifier,
    string Name,
    SchemaOrgQuantitativeValue? RequiredQuantity);

public sealed record SchemaOrgComment(
    [property: JsonPropertyName("@type")] string Type,
    string? Name,
    string Text);

public class SchemaOrgRecipe
{
    [JsonPropertyName("@context")]
    public string Context { get; set; } = "https://schema.org/";

    [JsonPropertyName("@type")]
    public string Type { get; set; } = "Recipe";

    [JsonPropertyName("inLanguage")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? InLanguage { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("description")]
    public string? Description { get; set; }

    [JsonPropertyName("publisher")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public SchemaOrgOrganization? Publisher { get; set; }

    [JsonPropertyName("isBasedOn")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? IsBasedOn { get; set; }

    [JsonPropertyName("recipeYield")]
    public string? RecipeYield { get; set; }

    [JsonPropertyName("prepTime")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? PrepTime { get; set; }

    [JsonPropertyName("cookTime")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? CookTime { get; set; }

    [JsonPropertyName("totalTime")]
    public string? TotalTime { get; set; }

    [JsonPropertyName("recipeCuisine")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RecipeCuisine { get; set; }

    [JsonPropertyName("recipeCategory")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? RecipeCategory { get; set; }

    [JsonPropertyName("suitableForDiet")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<string>? SuitableForDiet { get; set; }

    [JsonPropertyName("recipeIngredient")]
    public List<string>? RecipeIngredient { get; set; }

    [JsonPropertyName("supply")]
    public List<HowToSupply>? Supply { get; set; }

    [JsonPropertyName("tool")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<HowToTool>? Tool { get; set; }

    [JsonPropertyName("recipeInstructions")]
    public List<HowToSection>? RecipeInstructions { get; set; }

    [JsonPropertyName("comment")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<SchemaOrgComment>? Comment { get; set; }

    [JsonPropertyName("nutrition")]
    public NutritionInformation? Nutrition { get; set; }
}

public class HowToSection
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "HowToSection";

    [JsonPropertyName("identifier")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Identifier { get; set; }

    [JsonPropertyName("position")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Position { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("itemListElement")]
    public List<HowToStep>? ItemListElement { get; set; }
}

public class HowToStep
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "HowToStep";

    [JsonPropertyName("identifier")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Identifier { get; set; }

    [JsonPropertyName("position")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Position { get; set; }

    [JsonPropertyName("text")]
    public string? Text { get; set; }

    [JsonPropertyName("itemListElement")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<HowToDirection>? ItemListElement { get; set; }
}

public class HowToDirection
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "HowToDirection";

    [JsonPropertyName("identifier")]
    public string? Identifier { get; set; }

    [JsonPropertyName("position")]
    public int Position { get; set; }

    [JsonPropertyName("text")]
    public string? Text { get; set; }

    [JsonPropertyName("performTime")]
    public string? PerformTime { get; set; }

    [JsonPropertyName("tool")]
    public List<SchemaOrgHowToToolRef>? Tool { get; set; }

    [JsonPropertyName("supply")]
    public List<SchemaOrgDirectionSupply>? Supply { get; set; }
}

public class HowToTool
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "HowToTool";

    [JsonPropertyName("identifier")]
    public string? Identifier { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("description")]
    public string? Description { get; set; }
}

public class NutritionInformation
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "NutritionInformation";

    [JsonPropertyName("calories")]
    public string? Calories { get; set; }

    [JsonPropertyName("fatContent")]
    public string? FatContent { get; set; }

    [JsonPropertyName("saturatedFatContent")]
    public string? SaturatedFatContent { get; set; }

    [JsonPropertyName("sodiumContent")]
    public string? SodiumContent { get; set; }

    [JsonPropertyName("carbohydrateContent")]
    public string? CarbohydrateContent { get; set; }

    [JsonPropertyName("fiberContent")]
    public string? FiberContent { get; set; }

    [JsonPropertyName("sugarContent")]
    public string? SugarContent { get; set; }

    [JsonPropertyName("proteinContent")]
    public string? ProteinContent { get; set; }
}

public class HowToSupply
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "HowToSupply";

    [JsonPropertyName("identifier")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Identifier { get; set; }

    [JsonPropertyName("name")]
    public string? Name { get; set; }

    [JsonPropertyName("description")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Description { get; set; }

    [JsonPropertyName("requiredQuantity")]
    public QuantitativeValue? RequiredQuantity { get; set; }
}

public class QuantitativeValue
{
    [JsonPropertyName("@type")]
    public string Type { get; set; } = "QuantitativeValue";

    [JsonPropertyName("value")]
    public double? Value { get; set; }

    [JsonPropertyName("unitText")]
    public string? UnitText { get; set; }

    [JsonPropertyName("unitCode")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? UnitCode { get; set; }

    [JsonPropertyName("additionalProperty")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public List<SchemaOrgPropertyValue>? AdditionalProperty { get; set; }
}
