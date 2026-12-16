using System.Text.Json;
using RecipeApi.Services.Ai;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public class CompactRecipePromptSummaryBuilderTests
{
    internal const string V3RecipeJson = """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "fr",
          "name": "Pâtes crémeuses",
          "recipeYield": "4 portions",
          "recipeCuisine": "Italian",
          "recipeIngredient": ["200 g pâtes", "1 c. à s. beurre"],
          "supply": [{ "@type": "HowToSupply", "identifier": "supply-1-pates", "name": "pâtes" }],
          "tool": [{ "@type": "HowToTool", "identifier": "tool-1", "name": "casserole" }],
          "recipeInstructions": [
            {
              "@type": "HowToSection",
              "identifier": "section-1",
              "name": "Cuisson",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-1-1",
                  "position": 1,
                  "text": "Cuire les pâtes.",
                  "itemListElement": [
                    {
                      "@type": "HowToDirection",
                      "identifier": "direction-1-1",
                      "text": "Direction copy",
                      "supply": [{ "identifier": "supply-1-pates", "requiredQuantity": { "value": 200, "unitText": "g" } }]
                    }
                  ]
                },
                { "@type": "HowToStep", "identifier": "step-1-2", "text": "Ajouter le beurre." }
              ]
            }
          ],
          "nutrition": { "calories": "500 kcal" }
        }
        """;

    [Fact]
    public void Build_V3Recipe_KeepsDishFactsWithoutBindings()
    {
        var summary = CompactRecipePromptSummaryBuilder.Build(V3RecipeJson);

        using var doc = JsonDocument.Parse(summary);
        var root = doc.RootElement;
        Assert.Equal(
            ["inLanguage", "name", "recipeCuisine", "recipeYield", "recipeIngredient", "steps"],
            root.EnumerateObject().Select(property => property.Name).ToArray());
        Assert.Equal("Pâtes crémeuses", root.GetProperty("name").GetString());
        Assert.Equal(["200 g pâtes", "1 c. à s. beurre"], Strings(root.GetProperty("recipeIngredient")));
        Assert.Equal(["Cuire les pâtes.", "Ajouter le beurre."], Strings(root.GetProperty("steps")));
        Assert.Contains("Pâtes crémeuses", summary);
    }

    [Theory]
    [InlineData("""["Mix.", "Bake."]""")]
    [InlineData("""[{"@type":"HowToStep","text":"Mix."},{"@type":"HowToStep","text":"Bake."}]""")]
    [InlineData("""[{"itemListElement":[{"text":" ","itemListElement":[{"text":"Mix."}]},{"text":"Bake."}]}]""")]
    [InlineData("""{"@type":"HowToSection","itemListElement":[{"text":"Mix."},{"text":"Bake."}]}""")]
    public void Build_AcceptsEveryInstructionShape(string instructions)
    {
        var summary = CompactRecipePromptSummaryBuilder.Build(
            $$"""{"name":"Cake","recipeInstructions":{{instructions}}}""");

        using var doc = JsonDocument.Parse(summary);
        Assert.Equal(["Mix.", "Bake."], Strings(doc.RootElement.GetProperty("steps")));
    }

    [Fact]
    public void Build_OmitsMissingAndNullFacts()
    {
        Assert.Equal(
            """{"name":"Soup"}""",
            CompactRecipePromptSummaryBuilder.Build("""{"name":"Soup","recipeCuisine":null,"recipeIngredient":null}"""));
    }

    [Theory]
    [InlineData("not json")]
    [InlineData("[1,2]")]
    [InlineData("""{"unexpected":"shape"}""")]
    public void Build_UnrecognizedInput_ReturnsOriginalText(string input) =>
        Assert.Equal(input, CompactRecipePromptSummaryBuilder.Build(input));

    [Fact]
    public void Build_OversizedUnparseableInput_IsTruncated()
    {
        var input = new string('x', CompactRecipePromptSummaryBuilder.MaxFallbackLength + 500);

        Assert.Equal(CompactRecipePromptSummaryBuilder.MaxFallbackLength, CompactRecipePromptSummaryBuilder.Build(input).Length);
    }

    private static string[] Strings(JsonElement array) =>
        array.EnumerateArray().Select(item => item.GetString()!).ToArray();
}
