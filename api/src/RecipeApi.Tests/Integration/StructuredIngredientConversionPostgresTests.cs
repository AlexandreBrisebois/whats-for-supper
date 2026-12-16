using RecipeApi.Tests.Infrastructure;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Services;
using Xunit;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public class StructuredIngredientConversionPostgresTests(ITestOutputHelper output)
{
    [PostgresFact]
    public async Task LegacyGet_DoesNotAllocateIdentitiesOrChangeStoredFacts()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            await TomorrowPushPostgresTests.Seed(factory);
            var id = TomorrowPushPostgresTests.Selected;
            string before;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                await TomorrowPushPostgresTests.ResetToLegacyAsync(db, id, _ => { });
                before = JsonSerializer.Serialize(await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id));
            }
            using var client = factory.CreateAuthenticatedClient();
            for (var i = 0; i < 2; i++)
            {
                using var read = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{id}"));
                var recipe = read.RootElement.GetProperty("recipe");
                Assert.True(recipe.TryGetProperty("contentSchemaVersion", out var version), "Reads explicitly identify legacy ownership.");
                Assert.Equal(JsonValueKind.Null, version.ValueKind);
                Assert.Equal(JsonValueKind.Null, recipe.GetProperty("ingredientLines").ValueKind);
                Assert.Equal(JsonValueKind.Null, recipe.GetProperty("instructionSections").ValueKind);
            }
            using var afterScope = factory.Services.CreateScope();
            Assert.Equal(before, JsonSerializer.Serialize(await afterScope.ServiceProvider.GetRequiredService<RecipeDbContext>()
                .Recipes.AsNoTracking().SingleAsync(x => x.Id == id)));
        });
    }

    [PostgresFact]
    public async Task StructuredPayloadBeforeActivation_IsAtomicUpgradeConflict()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            await TomorrowPushPostgresTests.Seed(factory);
            using var client = factory.CreateAuthenticatedClient();
            var id = TomorrowPushPostgresTests.Selected;
            string before;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                await TomorrowPushPostgresTests.ResetToLegacyAsync(db, id, _ => { });
                before = JsonSerializer.Serialize(await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id));
            }
            foreach (var collection in new[] { "ingredientLines", "instructionSections" })
            {
                var response = await client.PatchAsJsonAsync($"/api/recipes/{id}", new Dictionary<string, object?>
                {
                    ["name"] = "Must not partially save",
                    ["notes"] = "Must not partially save either",
                    ["servings"] = 7,
                    ["expectedContentRevision"] = "not-activated",
                    [collection] = Array.Empty<object>()
                });
                Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
                using var error = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
                Assert.Equal("recipe_content_conflict", error.RootElement.GetProperty("code").GetString());
                Assert.True(error.RootElement.GetProperty("upgradeRequired").GetBoolean());
                Assert.False(string.IsNullOrWhiteSpace(error.RootElement.GetProperty("currentContentRevision").GetString()));
                using var afterScope = factory.Services.CreateScope();
                Assert.Equal(before, JsonSerializer.Serialize(await afterScope.ServiceProvider.GetRequiredService<RecipeDbContext>()
                    .Recipes.AsNoTracking().SingleAsync(x => x.Id == id)));
            }
            factory.WorkflowOrchestratorMock.VerifyNoOtherCalls();
        });
    }
    [PostgresFact]
    public async Task ConvertedRecipe_DefaultCompositionEditsGuardedFactsAndRetainsStaleClientFences()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            await TomorrowPushPostgresTests.Seed(factory);
            var id = TomorrowPushPostgresTests.Selected;
            StructuredRecipeContent converted;
            using (var scope = factory.Services.CreateScope())
            {
                var services = scope.ServiceProvider;
                var db = services.GetRequiredService<RecipeDbContext>();
                var recipe = await db.Recipes.SingleAsync(x => x.Id == id);
                const string v3Raw = """
                    {
                      "@context": "https://schema.org/",
                      "@type": "Recipe",
                      "inLanguage": "en",
                      "name": "Sunday Chicken",
                      "recipeYield": "4 portions",
                      "recipeIngredient": ["1 Carrot"],
                      "supply": [{ "@type": "HowToSupply", "identifier": "supply-01-carrot", "name": "Carrot", "description": "1 Carrot" }],
                      "tool": [],
                      "recipeInstructions": [
                        {
                          "@type": "HowToSection",
                          "identifier": "section-01",
                          "position": 1,
                          "name": "Prep",
                          "itemListElement": [
                            {
                              "@type": "HowToStep",
                              "identifier": "step-01-01",
                              "position": 1,
                              "text": "Chop carrot.",
                              "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Chop carrot." }]
                            }
                          ]
                        }
                      ]
                    }
                    """;
                (converted, _) = StructuredRecipeContentStore.FromSchemaOrg(
                    id, v3Raw, recipe.SourceUrl, authority: null, origin: "source");
                recipe.ContentSchemaVersion = 3;
                recipe.RawMetadata = v3Raw;
                recipe.StructuredContent = JsonSerializer.Serialize(converted, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                recipe.Servings = converted.Servings;
                await db.SaveChangesAsync();
            }
            using var client = factory.CreateAuthenticatedClient();
            var old = Assert.Single(converted.IngredientLines);
            var line = new RecipeApi.Dto.RecipeIngredientLineInput
            {
                Id = old.Id,
                Description = old.Description,
                Amount = QuantityMath.Parse("2"),
                AmountText = "2",
                Unit = new("cup", null),
                Scaling = old.Scaling,
                Package = old.Package,
                Shopping = old.Shopping
            };
            var response = await client.PatchAsJsonAsync($"/api/recipes/{id}", new
            { expectedContentRevision = converted.ContentRevision, ingredientLines = new[] { line } });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            string before;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
                var current = StructuredRecipeContentStore.Read(saved)!;
                Assert.Equal(old.Id, Assert.Single(current.IngredientLines).Id);
                Assert.Equal("2", current.IngredientLines[0].AmountText);
                Assert.NotEqual(converted.ContentRevision, current.ContentRevision);
                before = JsonSerializer.Serialize(saved);
            }
            foreach (var payload in new object[]
            {
                new { name = "Must not save", ingredientLines = new[] { line } },
                new { name = "Must not save", expectedContentRevision = converted.ContentRevision, ingredientLines = new[] { line } },
                new { name = "Must not save", ingredients = new[] { "Old unguarded strings" } },
                new { name = "Must not save", recipeInstructions = "Old unguarded instructions" }
            })
            {
                Assert.Equal(HttpStatusCode.Conflict, (await client.PatchAsJsonAsync($"/api/recipes/{id}", payload)).StatusCode);
                using var scope = factory.Services.CreateScope();
                Assert.Equal(before, JsonSerializer.Serialize(await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().Recipes.AsNoTracking().SingleAsync(x => x.Id == id)));
            }
        });
    }
}
