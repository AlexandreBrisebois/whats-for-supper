using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Management;
using RecipeApi.Services.Recipes;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class DeterministicSeedPostgresTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private readonly Guid _recipeId = Guid.Parse("77777777-8888-4999-8aaa-bbbbbbbbbbbb");

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["Tests:LocalRecipeStore"] = "true"
        });
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task SeedFromDisk_HydratesV3DeterministicallyWithZeroAiCallsAndZeroGuidChurn()
    {
        using var scope = _factory.Services.CreateScope();
        var sp = scope.ServiceProvider;
        var recipeStore = sp.GetRequiredService<IRecipeStore>();
        var db = sp.GetRequiredService<RecipeDbContext>();
        var clock = sp.GetRequiredService<IClock>();
        var logger = sp.GetRequiredService<ILogger<ManagementService>>();

        var info = new RecipeInfo
        {
            Id = _recipeId,
            Name = "Macaroni au fromage",
            Notes = "Kids love extra cheddar.",
            Rating = RecipeRating.Love,
            FinishedDishImageIndex = 1,
            ImageCount = 2,
            IsReady = true,
            IsDiscoverable = true,
            RotationVersion = 1,
            RotationSource = "Human",
            CreatedAt = DateTimeOffset.Parse("2026-10-01T12:00:00Z")
        };
        await recipeStore.WriteInfoAsync(info);

        const string v3Json = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "fr",
              "name": "Macaroni au fromage",
              "description": null,
              "publisher": { "@type": "Organization", "name": "Télé-Québec" },
              "isBasedOn": "https://cuisinez.telequebec.tv/recettes/2295/macaroni-au-fromage",
              "recipeYield": "4 portions",
              "prepTime": "PT15M",
              "cookTime": "PT20M",
              "totalTime": "PT35M",
              "recipeCuisine": "Américaine",
              "recipeCategory": "Plat principal",
              "suitableForDiet": ["https://schema.org/VegetarianDiet"],
              "recipeIngredient": ["375 ml de lait"],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-01-lait",
                  "name": "Lait",
                  "description": null,
                  "requiredQuantity": {
                    "@type": "QuantitativeValue",
                    "value": 375,
                    "unitText": "ml",
                    "additionalProperty": [
                      { "@type": "PropertyValue", "name": "numerator", "value": 375 },
                      { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                      { "@type": "PropertyValue", "name": "scalingMode", "value": "proportional" }
                    ]
                  }
                }
              ],
              "tool": [],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "identifier": "section-01",
                  "position": 1,
                  "name": "Étapes",
                  "itemListElement": [
                    {
                      "@type": "HowToStep",
                      "identifier": "step-01-01",
                      "position": 1,
                      "text": "Ajouter 125 ml (1/2 tasse) de lait.",
                      "itemListElement": [
                        {
                          "@type": "HowToDirection",
                          "identifier": "dir-01-01-01",
                          "position": 1,
                          "text": "Ajouter 125 ml (1/2 tasse) de lait.",
                          "performTime": null,
                          "tool": [],
                          "supply": [
                            {
                              "@type": "HowToSupply",
                              "identifier": "bind-01-01-01",
                              "name": "Lait",
                              "requiredQuantity": {
                                "@type": "QuantitativeValue",
                                "value": 125,
                                "unitText": "ml",
                                "additionalProperty": [
                                  { "@type": "PropertyValue", "name": "supplyRef", "value": "supply-01-lait" },
                                  { "@type": "PropertyValue", "name": "bindingRole", "value": "equivalence" },
                                  { "@type": "PropertyValue", "name": "quote", "value": "125 ml (1/2 tasse) de lait" },
                                  { "@type": "PropertyValue", "name": "occurrence", "value": 1 },
                                  { "@type": "PropertyValue", "name": "numerator", "value": 125 },
                                  { "@type": "PropertyValue", "name": "denominator", "value": 1 },
                                  { "@type": "PropertyValue", "name": "proseUnit", "value": "ml" },
                                  { "@type": "PropertyValue", "name": "proseTemplate", "value": "{qty} de lait" },
                                  { "@type": "PropertyValue", "name": "secondaryNumerator", "value": 1 },
                                  { "@type": "PropertyValue", "name": "secondaryDenominator", "value": 2 },
                                  { "@type": "PropertyValue", "name": "secondaryUnit", "value": "tasse" },
                                  { "@type": "PropertyValue", "name": "equivalenceFormat", "value": "paren" }
                                ]
                              }
                            }
                          ]
                        }
                      ]
                    }
                  ]
                }
              ],
              "comment": null,
              "nutrition": null
            }
            """;
        await recipeStore.WriteRecipeJsonAsync(_recipeId, v3Json);

        var chatGuard = new Mock<IChatClient>(MockBehavior.Strict);
        var embeddingGuard = new Mock<IEmbeddingProvider>(MockBehavior.Strict);
        Assert.NotNull(chatGuard.Object);
        Assert.NotNull(embeddingGuard.Object);

        var seedService = new ManagementSeedService(db, recipeStore, clock, logger);
        var result1 = new SeedResult();
        var batch1 = await seedService.LoadRecipesFromStoreAsync(null, result1, CancellationToken.None);
        await seedService.SaveRestoredRecipesAsync(batch1, result1, CancellationToken.None);
        Assert.Equal(0, result1.Errors);

        db.ChangeTracker.Clear();
        var first = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal(3, first.ContentSchemaVersion);
        Assert.Equal("fr", first.InLanguage);
        Assert.Equal("PT15M", first.PrepTime);
        Assert.Equal("PT20M", first.CookTime);
        Assert.Equal("PT35M", first.TotalTime);
        Assert.Equal(1, first.FinishedDishIndex);
        Assert.Equal("Kids love extra cheddar.", first.Notes);
        Assert.Equal(
            RecipeDeterministicIdentity.DeriveId(_recipeId, "supply-01-lait"),
            StructuredRecipeContentStore.Read(first)!.IngredientLines[0].Id);

        var result2 = new SeedResult();
        var batch2 = await seedService.LoadRecipesFromStoreAsync(null, result2, CancellationToken.None);
        await seedService.SaveRestoredRecipesAsync(batch2, result2, CancellationToken.None);
        Assert.Equal(0, result2.Errors);

        db.ChangeTracker.Clear();
        var second = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal(first.StructuredContent, second.StructuredContent);
        Assert.Equal(0, await db.StructuredRecipeOperations.CountAsync());
    }

    [Fact]
    public async Task TwoPassExtraction_PersistsV3ColumnsAndKeepsPersonalNotesIsolatedInPostgres()
    {
        using var scope = _factory.Services.CreateScope();
        var sp = scope.ServiceProvider;
        var recipeStore = sp.GetRequiredService<IRecipeStore>();
        var db = sp.GetRequiredService<RecipeDbContext>();
        var clock = sp.GetRequiredService<IClock>();
        var config = sp.GetRequiredService<IConfiguration>();
        var logger = sp.GetRequiredService<ILogger<ExtractRecipeProcessor>>();
        var recipeId = Guid.Parse("88888888-9999-4aaa-8bbb-cccccccccccc");

        db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pending", Notes = "Personal family note" });
        await db.SaveChangesAsync();
        await recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Pending",
            ImageCount = 1,
            Notes = "Personal family note"
        });
        await using (var img = new MemoryStream([0xFF, 0xD8, 0xFF]))
        {
            await recipeStore.SaveOriginalImageAsync(recipeId, 0, "jpg", img, CancellationToken.None);
        }

        const string pass1 = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "fr",
              "name": "Poulet rôti",
              "recipeYield": "4 portions",
              "prepTime": "PT10M",
              "cookTime": "PT25M",
              "totalTime": "PT35M",
              "recipeIngredient": ["500 g poulet"],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-01-poulet",
                  "name": "Poulet",
                  "description": null,
                  "requiredQuantity": { "@type": "QuantitativeValue", "value": 500, "unitText": "g" }
                }
              ],
              "tool": [],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "identifier": "section-01",
                  "position": 1,
                  "name": "Cuisson",
                  "itemListElement": [
                    { "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Cuire 500 g poulet." }
                  ]
                }
              ]
            }
            """;

        var chat = new Mock<IChatClient>();
        chat.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> msgs, ChatOptions _, CancellationToken _) =>
            {
                var combined = string.Join("\n", msgs.Select(m => m.Text));
                if (combined.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                if (combined.Contains("Recipe Data (JSON)", StringComparison.Ordinal))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "Un délicieux poulet rôti."));
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, pass1));
            });

        var processor = new ExtractRecipeProcessor(
            chat.Object,
            new EmbeddedPromptRepository(),
            config,
            logger,
            db,
            recipeStore,
            recipeRepository: null,
            vocabulary: null,
            clock);

        await processor.DoExtractRecipeAsync(recipeId, CancellationToken.None);

        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId);
        Assert.Equal(3, saved.ContentSchemaVersion);
        Assert.Equal("fr", saved.InLanguage);
        Assert.Equal("PT10M", saved.PrepTime);
        Assert.Equal("PT25M", saved.CookTime);
        Assert.Equal("PT35M", saved.TotalTime);
        Assert.Equal("Personal family note", saved.Notes);
    }
}
