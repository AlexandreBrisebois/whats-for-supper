using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Recipes;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public sealed class TwoPassExtractionPipelineTests
{
    private const string Pass1Json = """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "fr",
          "name": "Poulet rôti",
          "recipeYield": "4 portions",
          "prepTime": "PT10M",
          "cookTime": "PT25M",
          "totalTime": "PT35M",
          "recipeIngredient": ["500 g poulet", "10 g épices"],
          "supply": [
            {
              "@type": "HowToSupply",
              "identifier": "supply-01-poulet",
              "name": "Poulet",
              "description": null,
              "requiredQuantity": { "@type": "QuantitativeValue", "value": 500, "unitText": "g" }
            },
            {
              "@type": "HowToSupply",
              "identifier": "supply-02-epices",
              "name": "Épices",
              "description": null,
              "requiredQuantity": { "@type": "QuantitativeValue", "value": 10, "unitText": "g" }
            }
          ],
          "tool": [
            { "@type": "HowToTool", "identifier": "tool-01-poele", "name": "Poêle", "description": null }
          ],
          "recipeInstructions": [
            {
              "@type": "HowToSection",
              "identifier": "section-01",
              "position": 1,
              "name": "Cuisson",
              "itemListElement": [
                { "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Cuire 500 g poulet à 450°F." },
                { "@type": "HowToStep", "identifier": "step-01-02", "position": 2, "text": "Assaisonner avec les épices." }
              ]
            }
          ],
          "comment": [
            { "@type": "Comment", "name": "Variante", "text": "Remplacer par du tofu." }
          ]
        }
        """;

    [Fact]
    public async Task ExtractRecipe_RetriesPass2JsonAndTrailingCompleteness_AndRejectsUnsafeTemperature()
    {
        var recipeId = Guid.NewGuid();
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);

        await storage.SaveAsync("recipes", $"{recipeId}/recipe.info",
            JsonSerializer.Serialize(new RecipeInfo { Id = recipeId, ImageCount = 1, Notes = "Personal family note" }, JsonDefaults.CamelCase));
        await storage.SaveAsync("recipes", $"{recipeId}/original/0.jpg", new byte[] { 0xFF, 0xD8, 0xFF });

        const string incompletePass2 = """
            {
              "steps": [
                {
                  "stepId": "step-01-01",
                  "performTime": null,
                  "toolIds": ["tool-01-poele"],
                  "bindings": [
                    {
                      "supplyRef": "supply-01-poulet",
                      "bindingRole": "inline_quantity",
                      "quote": "500 g",
                      "occurrence": 1,
                      "numerator": 500,
                      "denominator": 1,
                      "proseUnit": "g",
                      "proseTemplate": "{qty}"
                    },
                    {
                      "supplyRef": "supply-01-poulet",
                      "bindingRole": "inline_quantity",
                      "quote": "450°F",
                      "occurrence": 1,
                      "numerator": 450,
                      "denominator": 1,
                      "proseUnit": "°F",
                      "proseTemplate": "{qty}"
                    }
                  ]
                },
                {
                  "stepId": "step-01-02",
                  "performTime": null,
                  "toolIds": [],
                  "bindings": []
                }
              ]
            }
            """;

        const string completePass2 = """
            {
              "steps": [
                {
                  "stepId": "step-01-01",
                  "performTime": null,
                  "toolIds": ["tool-01-poele"],
                  "bindings": [
                    {
                      "supplyRef": "supply-01-poulet",
                      "bindingRole": "inline_quantity",
                      "quote": "500 g",
                      "occurrence": 1,
                      "numerator": 500,
                      "denominator": 1,
                      "proseUnit": "g",
                      "proseTemplate": "{qty}"
                    },
                    {
                      "supplyRef": "supply-01-poulet",
                      "bindingRole": "inline_quantity",
                      "quote": "450°F",
                      "occurrence": 1,
                      "numerator": 450,
                      "denominator": 1,
                      "proseUnit": "°F",
                      "proseTemplate": "{qty}"
                    }
                  ]
                },
                {
                  "stepId": "step-01-02",
                  "performTime": null,
                  "toolIds": [],
                  "bindings": [
                    {
                      "supplyRef": "supply-02-epices",
                      "bindingRole": "omitted_amount",
                      "quote": "les épices",
                      "occurrence": 1,
                      "shareNumerator": 1,
                      "shareDenominator": 1
                    }
                  ]
                }
              ]
            }
            """;

        var pass2Calls = 0;
        var temperatures = new List<float?>();
        var chat = new Mock<IChatClient>();
        chat.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> msgs, ChatOptions opts, CancellationToken _) =>
            {
                var combined = string.Join("\n", msgs.Select(m => m.Text));
                if (combined.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal))
                {
                    pass2Calls++;
                    temperatures.Add(opts?.Temperature);
                    var reply = pass2Calls switch
                    {
                        1 => "{not-valid-json",
                        2 => incompletePass2,
                        _ => completePass2
                    };
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, reply));
                }

                if (combined.Contains("Recipe Data (JSON)", StringComparison.Ordinal))
                {
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "Un délicieux poulet rôti."));
                }

                return new ChatResponse(new ChatMessage(ChatRole.Assistant, Pass1Json));
            });

        var promptRepo = new EmbeddedPromptRepository();
        var config = new ConfigurationBuilder().Build();
        var processor = new ExtractRecipeProcessor(
            chat.Object,
            promptRepo,
            config,
            new Mock<ILogger<ExtractRecipeProcessor>>().Object,
            db: null,
            recipeStore: null,
            recipeRepository: repo,
            vocabulary: null,
            clock: new SystemClock());

        await processor.DoExtractRecipeAsync(recipeId, CancellationToken.None);

        Assert.Equal(3, pass2Calls);
        Assert.Contains(temperatures, t => t is > 0.15f);

        var diskBytes = await storage.LoadAsync("recipes", $"{recipeId}/recipe.json");
        Assert.NotNull(diskBytes);
        var doc = SchemaOrgRecipeDocumentReader.ParseStrict(System.Text.Encoding.UTF8.GetString(diskBytes));

        var step1Dir = Assert.Single(doc.RecipeInstructions[0].ItemListElement[0].ItemListElement);
        Assert.Single(step1Dir.Supply);
        Assert.Equal("Poulet", step1Dir.Supply[0].Name);
        Assert.Equal("500 g", step1Dir.Supply[0].RequiredQuantity?.AdditionalProperty?
            .Single(p => p.Name == "quote").Value.GetString());

        var step2Dir = Assert.Single(doc.RecipeInstructions[0].ItemListElement[1].ItemListElement);
        Assert.Single(step2Dir.Supply);

        var updatedInfo = await repo.GetInfoAsync(recipeId, CancellationToken.None);
        Assert.Equal("PT35M", updatedInfo.TotalTime);
        Assert.Equal("Personal family note", updatedInfo.Notes);
    }
}
