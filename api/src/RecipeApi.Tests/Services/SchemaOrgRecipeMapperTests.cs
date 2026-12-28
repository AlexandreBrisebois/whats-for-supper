using System.Text.Json;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class SchemaOrgRecipeMapperTests
{
    [Fact]
    public void RejectRetiredRecipeWrapper_RejectsNonObjectAndRetiredKeys()
    {
        using var arrayDoc = JsonDocument.Parse("[]");
        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.RejectRetiredRecipeWrapper(arrayDoc.RootElement));

        using var backupDoc = JsonDocument.Parse("""{"backupContentVersion": 1}""");
        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.RejectRetiredRecipeWrapper(backupDoc.RootElement));

        using var formatDoc = JsonDocument.Parse("""{"format": "legacy"}""");
        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.RejectRetiredRecipeWrapper(formatDoc.RootElement));

        using var validDoc = JsonDocument.Parse("""{"@type": "Recipe", "name": "Soup"}""");
        SchemaOrgRecipeMapper.RejectRetiredRecipeWrapper(validDoc.RootElement);
    }

    [Fact]
    public void FromSchemaOrg_ParsesIngredientsHowToSectionsAndYield()
    {
        var json = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Tomato Soup",
              "recipeYield": "4 portions",
              "recipeIngredient": [
                "2 tbsp olive oil",
                "1 1/2 cups diced tomatoes",
                "salt to taste"
              ],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-olive-oil", "name": "extra virgin olive oil", "description": "olive oil", "requiredQuantity": { "@type": "QuantitativeValue", "value": 2, "unitText": "tbsp" } },
                { "@type": "HowToSupply", "identifier": "supply-02-tomatoes", "name": "tomatoes", "description": "diced tomatoes", "requiredQuantity": { "@type": "QuantitativeValue", "value": 1.5, "unitText": "cups", "additionalProperty": [{ "@type": "PropertyValue", "name": "displayText", "value": "1 1/2" }] } },
                { "@type": "HowToSupply", "identifier": "supply-03-kosher-salt", "name": "kosher salt", "description": "salt to taste" }
              ],
              "tool": [],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "identifier": "section-01",
                  "position": 1,
                  "itemListElement": [
                    { "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Warm the olive oil.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Warm the olive oil." }] }
                  ]
                },
                {
                  "@type": "HowToSection",
                  "identifier": "section-02",
                  "position": 2,
                  "name": "Simmer",
                  "itemListElement": [
                    { "@type": "HowToStep", "identifier": "step-02-01", "position": 1, "text": "Add tomatoes and simmer 20 minutes.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-02-01-01", "position": 1, "text": "Add tomatoes and simmer 20 minutes." }] }
                  ]
                }
              ]
            }
            """;

        var (content, evidence) = SchemaOrgRecipeMapper.FromSchemaOrg(
            Guid.NewGuid(),
            json,
            sourceUrl: "https://example.com/soup");

        Assert.Null(evidence);
        Assert.Equal(3, content.ContentSchemaVersion);
        Assert.Equal(4, content.Servings);
        Assert.Equal(3, content.IngredientLines.Count);

        Assert.Equal("olive oil", content.IngredientLines[0].Description);
        Assert.Equal("tbsp", content.IngredientLines[0].Unit?.Text);
        Assert.Equal("extra virgin olive oil", content.IngredientLines[0].Shopping.Name);

        Assert.Equal("diced tomatoes", content.IngredientLines[1].Description);
        Assert.Equal("cups", content.IngredientLines[1].Unit?.Text);
        Assert.Equal("1 1/2", content.IngredientLines[1].AmountText);

        Assert.Equal("salt to taste", content.IngredientLines[2].Description);
        Assert.Null(content.IngredientLines[2].Amount);
        Assert.Equal("kosher salt", content.IngredientLines[2].Shopping.Name);

        Assert.Equal(2, content.InstructionSections.Count);
        Assert.Null(content.InstructionSections[0].Name);
        Assert.Equal("Warm the olive oil.", Assert.Single(content.InstructionSections[0].Steps).Text);
        Assert.Equal("Simmer", content.InstructionSections[1].Name);
        Assert.Equal("Add tomatoes and simmer 20 minutes.", Assert.Single(content.InstructionSections[1].Steps).Text);
    }

    [Fact]
    public void FromSchemaOrg_ExplicitServingsOverridesYield_AndFallsBackToSupplyWhenRecipeIngredientMissing()
    {
        var json = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Pasta",
              "recipeYield": "serves 2",
              "recipeIngredient": [],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-pasta", "name": "pasta", "requiredQuantity": { "@type": "QuantitativeValue", "value": 200, "unitText": "g" } },
                { "@type": "HowToSupply", "identifier": "supply-02-butter", "name": "butter" }
              ],
              "tool": [],
              "recipeInstructions": [
                { "@type": "HowToSection", "identifier": "section-01", "position": 1, "itemListElement": [{ "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Boil pasta.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Boil pasta." }] }] }
              ]
            }
            """;

        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(
            Guid.NewGuid(),
            json,
            explicitServings: 6);

        Assert.Equal(6, content.Servings);
        Assert.Equal(2, content.IngredientLines.Count);
        Assert.Equal("pasta", content.IngredientLines[0].Description);
        Assert.Equal("g", content.IngredientLines[0].Unit?.Text);
        Assert.Equal("Boil pasta.", Assert.Single(Assert.Single(content.InstructionSections).Steps).Text);
    }

    [Fact]
    public void FromSchemaOrg_HandlesGraphContainerWithoutThrowing()
    {
        var graphJson = """
            {
              "@context": "https://schema.org/",
              "@graph": [
                {
                  "@type": "Recipe",
                  "name": "Graph Bread",
                  "recipeIngredient": ["1 cup flour"]
                }
              ]
            }
            """;

        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.FromSchemaOrg(Guid.NewGuid(), graphJson));
    }

    [Fact]
    public void FromSchemaOrg_MalformedJson_ThrowsJsonException()
    {
        var ex = Assert.Throws<InvalidDataException>(() =>
            SchemaOrgRecipeMapper.FromSchemaOrg(Guid.NewGuid(), "{not-valid-json"));
        Assert.IsAssignableFrom<JsonException>(ex.InnerException);
    }

    [Theory]
    [InlineData("1/2 cup sugar", "sugar", "cup", "1/2")]
    [InlineData("½ tasse de farine", "farine", "tasse", "½")]
    [InlineData("1 à 2 c. à s. d'huile", "huile", "c. à soupe", null)]
    [InlineData("2 c. à t. de vanille", "vanille", "c. à thé", "2")]
    [InlineData("3 units eggs", "eggs", null, "3")]
    [InlineData("1 to 2 cup(s) milk", "milk", "cup", null)]
    public void ParseTolerantIngredientLine_NormalizesUnitsAndAmounts(
        string rawText,
        string expectedDescription,
        string? expectedUnit,
        string? expectedAmountText)
    {
        var line = SchemaOrgRecipeMapper.ParseTolerantIngredientLine(
            rawText,
            sourceRef: "source.abc",
            origin: "source",
            protectedFields: [],
            supplyNameHint: null,
            Guid.NewGuid);

        Assert.Equal(expectedDescription, line.Description);
        Assert.Equal(expectedUnit, line.Unit?.Text);
        Assert.Equal(expectedAmountText, line.AmountText);
        Assert.NotNull(line.Amount);
    }

    [Theory]
    [InlineData(""""{"image": "https://example.com/photo.jpg", "nutrition": {"@type": "NutritionInformation", "calories": "250 kcal"}}"""")]
    [InlineData(""""{"image": {"@type": "ImageObject", "url": "https://example.com/photo.jpg"}, "nutrition": {"@type": "NutritionInformation", "proteinContent": "12g"}}"""")]
    [InlineData(""""{"image": ["https://example.com/1.jpg", "https://example.com/2.jpg"]}"""")]
    public void ToSchemaOrgJson_PreservesNutritionAndMapsSourceNameToPublisher(string existingMetadata)
    {
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(
            Guid.NewGuid(),
            """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Oatmeal","recipeIngredient":["1 cup oats"],"supply":[],"tool":[],"recipeInstructions":[],"recipeYield":"2 servings"}""");

        var serialized = SchemaOrgRecipeMapper.ToSchemaOrgJson(
            content,
            existingRawMetadata: existingMetadata,
            name: "Oatmeal",
            description: "Warm oats",
            sourceName: "Kitchen",
            syncTotalTime: true,
            totalTime: "PT10M");

        using var doc = JsonDocument.Parse(serialized);
        var root = doc.RootElement;
        Assert.Equal("Oatmeal", root.GetProperty("name").GetString());
        Assert.Equal("Warm oats", root.GetProperty("description").GetString());
        Assert.False(root.TryGetProperty("sourceName", out _));
        Assert.False(root.TryGetProperty("image", out _));
        Assert.Equal("Organization", root.GetProperty("publisher").GetProperty("@type").GetString());
        Assert.Equal("Kitchen", root.GetProperty("publisher").GetProperty("name").GetString());
        Assert.Equal("PT10M", root.GetProperty("totalTime").GetString());
        Assert.Equal("2 portions", root.GetProperty("recipeYield").GetString());
        if (existingMetadata.Contains("nutrition", StringComparison.Ordinal))
            Assert.True(root.TryGetProperty("nutrition", out _));
    }

    [Fact]
    public void ToSchemaOrgJson_MalformedExistingMetadata_FallsBackCleanly()
    {
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(
            Guid.NewGuid(),
            """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Rice","recipeIngredient":["100 g rice"],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Cook rice.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Cook rice."}]}]}]}""");

        var serialized = SchemaOrgRecipeMapper.ToSchemaOrgJson(
            content with { Servings = 3 },
            existingRawMetadata: "{bad json",
            name: "Rice");

        using var doc = JsonDocument.Parse(serialized);
        Assert.Equal("3 portions", doc.RootElement.GetProperty("recipeYield").GetString());
        Assert.Equal("Rice", doc.RootElement.GetProperty("name").GetString());
        Assert.Equal("Cook rice.", doc.RootElement.GetProperty("recipeInstructions")[0]
            .GetProperty("itemListElement")[0].GetProperty("text").GetString());
    }

    [Fact]
    public void ValidateContent_RejectsMalformedContentAndOverlappingSpans()
    {
        var (valid, _) = SchemaOrgRecipeMapper.FromSchemaOrg(
            Guid.NewGuid(),
            """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Flour","recipeIngredient":["1 cup flour"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-flour","name":"flour","requiredQuantity":{"@type":"QuantitativeValue","value":1,"unitText":"cup"}}],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Mix flour.","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Mix flour."}]}]}]}""");

        SchemaOrgRecipeMapper.ValidateContent(valid);

        Assert.Throws<InvalidDataException>(() =>
            SchemaOrgRecipeMapper.ValidateContent(valid with { ContentSchemaVersion = 1 }));

        Assert.Throws<InvalidDataException>(() =>
            SchemaOrgRecipeMapper.ValidateContent(valid with { Servings = 0 }));

        Assert.Throws<InvalidDataException>(() =>
            SchemaOrgRecipeMapper.ValidateContent(valid, rawMetadata: "{not-json"));

        var step = valid.InstructionSections[0].Steps[0];
        var ingredientId = valid.IngredientLines[0].Id;
        var binding1 = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = ingredientId,
            stepId = step.Id,
            validatedContentRevision = valid.ContentRevision,
            validatedTextRevision = step.TextRevision,
            span = new { start = 4, end = 9, expectedText = "flour" },
            role = "mention",
            payload = new { },
            status = "resolved"
        });
        var binding2 = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = ingredientId,
            stepId = step.Id,
            validatedContentRevision = valid.ContentRevision,
            validatedTextRevision = step.TextRevision,
            span = new { start = 0, end = 5, expectedText = "Mix f" },
            role = "mention",
            payload = new { },
            status = "resolved"
        });

        var overlapping = valid with
        {
            InstructionSections =
            [
                valid.InstructionSections[0] with
                {
                    Steps = [step with { Bindings = [binding1, binding2] }]
                }
            ]
        };

        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.ValidateContent(overlapping));
    }
}
