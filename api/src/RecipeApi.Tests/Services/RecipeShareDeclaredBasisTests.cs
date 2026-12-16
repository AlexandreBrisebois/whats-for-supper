using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class RecipeShareDeclaredBasisTests
{
    [Fact]
    public async Task OrdinaryShareImport_RetainsExplicitPositiveServingsWithoutGuessingIngredientFacts()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        await QualifyDeclaredBasisAsync(factory);
    }

    internal static async Task QualifyDeclaredBasisAsync(TestWebApplicationFactory factory)
    {
        using var client = factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        var id = Guid.NewGuid();
        using var response = await client.PostAsJsonAsync("/api/recipes/import-bundle", new
        {
            version = "2.0",
            recipe = new
            {
                name = "Shared declared portions",
                servings = 4,
                ingredients = new[] { "200 g pasta" },
                instructions = new[] { new { name = "Cook", itemListElement = new[] { new { text = "Cook the pasta." } } } },
                isSynthesized = false
            },
            recipeJson = """
                {
                  "@context": "https://schema.org/",
                  "@type": "Recipe",
                  "inLanguage": "en",
                  "name": "Shared declared portions",
                  "recipeYield": "4 portions",
                  "recipeIngredient": ["200 g pasta"],
                  "supply": [
                    { "@type": "HowToSupply", "identifier": "supply-01-pasta", "name": "pasta", "description": "200 g pasta", "requiredQuantity": { "@type": "QuantitativeValue", "value": 200, "unitText": "g" } }
                  ],
                  "tool": [],
                  "recipeInstructions": [
                    {
                      "@type": "HowToSection",
                      "identifier": "section-01",
                      "position": 1,
                      "name": "Cook",
                      "itemListElement": [
                        {
                          "@type": "HowToStep",
                          "identifier": "step-01-01",
                          "position": 1,
                          "text": "Cook the pasta.",
                          "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Cook the pasta." }]
                        }
                      ]
                    }
                  ]
                }
                """,
            info = new { bundleSource = "wfs-share", recipeId = id, exportedAtUtc = DateTimeOffset.UtcNow },
            originals = Array.Empty<object>()
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        var saved = await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        Assert.Equal(4, saved.Servings);
        var canonical = StructuredRecipeContentStore.Read(saved);
        Assert.NotNull(canonical);
        Assert.Equal(4, canonical.Servings);
        var line = Assert.Single(canonical.IngredientLines);
        Assert.Equal("pasta", line.Description);
        Assert.NotNull(line.Amount);
        Assert.Equal("200", line.Amount!.Value!.N);
        Assert.Equal("1", line.Amount!.Value!.D);
        Assert.Equal("g", line.Unit?.Text);
        var diskJson = await scope.ServiceProvider.GetRequiredService<RecipeApi.Infrastructure.IRecipeStore>().ReadRecipeJsonAsync(id);
        Assert.NotNull(diskJson);
        using var diskDoc = System.Text.Json.JsonDocument.Parse(diskJson);
        Assert.Equal("https://schema.org/", diskDoc.RootElement.GetProperty("@context").GetString());
        Assert.Equal("Recipe", diskDoc.RootElement.GetProperty("@type").GetString());
        Assert.Equal("4 portions", diskDoc.RootElement.GetProperty("recipeYield").GetString());
    }
    [Theory]
    [InlineData(0)]
    [InlineData(-1)]
    public async Task OrdinaryShareImport_RejectsExplicitNonpositiveBasisBeforeAnyRecipeWrite(int servings)
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using var client = factory.CreateClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        var id = Guid.NewGuid();
        using var response = await client.PostAsJsonAsync("/api/recipes/import-bundle", new
        {
            version = "2.0",
            recipe = new
            {
                name = "Invalid declared portions",
                servings,
                ingredients = new[] { "200 g pasta" },
                instructions = new[] { new { name = "Cook", itemListElement = new[] { new { text = "Cook the pasta." } } } },
                isSynthesized = false
            },
            recipeJson = """
                {
                  "@context": "https://schema.org/",
                  "@type": "Recipe",
                  "inLanguage": "en",
                  "name": "Invalid declared portions",
                  "recipeIngredient": ["200 g pasta"],
                  "supply": [
                    { "@type": "HowToSupply", "identifier": "supply-01-pasta", "name": "pasta", "description": "200 g pasta" }
                  ],
                  "tool": [],
                  "recipeInstructions": [
                    {
                      "@type": "HowToSection",
                      "identifier": "section-01",
                      "position": 1,
                      "name": "Cook",
                      "itemListElement": [
                        {
                          "@type": "HowToStep",
                          "identifier": "step-01-01",
                          "position": 1,
                          "text": "Cook the pasta.",
                          "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Cook the pasta." }]
                        }
                      ]
                    }
                  ]
                }
                """,
            info = new { bundleSource = "wfs-share", recipeId = id, exportedAtUtc = DateTimeOffset.UtcNow },
            originals = Array.Empty<object>()
        });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.False(await db.Recipes.AnyAsync(x => x.Id == id));
        Assert.False(await db.RecipeFilePublications.AnyAsync(x => x.RecipeId == id));
    }

}
