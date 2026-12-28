using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeShareIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    private static readonly byte[] MinimalJpeg = [0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10];

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task GetShareBundle_ExportsAllowedFieldsOnly_AndCapsOriginalImagesAtFive()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
            var now = DateTimeOffset.UtcNow;

            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "Shareable Pasta",
                Description = "Tomato pasta for weeknights.",
                RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Shareable Pasta","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"name":"Instructions","itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Boil pasta","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Boil pasta"}]},{"@type":"HowToStep","identifier":"step-01-02","position":2,"text":"Finish in sauce","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-02-01","position":1,"text":"Finish in sauce"}]}]}]}""",
                SourceUrl = "https://example.com/shareable-pasta",
                MealTypes = ["Supper"],
                Servings = 4,
                AddedBy = _factory.DefaultFamilyMemberId,
                Notes = "Family note that must not leak",
                Rating = RecipeRating.Love,
                IsSynthesized = false,
                IsReady = true,
                ImageCount = 6,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();

            await store.SaveHeroImageAsync(recipeId, new MemoryStream(MinimalJpeg));
            for (var index = 0; index < 6; index++)
            {
                await store.SaveOriginalImageAsync(
                    recipeId,
                    index,
                    "image/jpeg",
                    new MemoryStream(MinimalJpeg));
            }
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{recipeId}/share");
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var bundle = doc.RootElement;
        var exportedRecipe = bundle.GetProperty("recipe");

        Assert.Equal("2.0", bundle.GetProperty("version").GetString());
        Assert.Equal("Shareable Pasta", exportedRecipe.GetProperty("name").GetString());
        Assert.Equal("Tomato pasta for weeknights.", exportedRecipe.GetProperty("description").GetString());
        Assert.Equal("https://example.com/shareable-pasta", exportedRecipe.GetProperty("sourceUrl").GetString());
        Assert.False(exportedRecipe.TryGetProperty("category", out _));
        Assert.Equal(["Supper"], exportedRecipe.GetProperty("mealTypes").EnumerateArray().Select(e => e.GetString()!).ToArray());
        Assert.Equal(4, exportedRecipe.GetProperty("servings").GetInt32());
        Assert.False(exportedRecipe.GetProperty("isSynthesized").GetBoolean());
        Assert.Equal(1, exportedRecipe.GetProperty("instructions").GetArrayLength());
        var section = exportedRecipe.GetProperty("instructions")[0];
        Assert.Equal("Instructions", section.GetProperty("name").GetString());
        Assert.Equal(2, section.GetProperty("itemListElement").GetArrayLength());
        Assert.Equal("Boil pasta", section.GetProperty("itemListElement")[0].GetProperty("text").GetString());

        Assert.False(exportedRecipe.TryGetProperty("addedBy", out _));
        Assert.False(exportedRecipe.TryGetProperty("rating", out _));
        Assert.False(exportedRecipe.TryGetProperty("notes", out _));
        Assert.False(exportedRecipe.TryGetProperty("dietaryProfile", out _));
        Assert.False(exportedRecipe.TryGetProperty("id", out _));

        Assert.Equal("wfs-share", bundle.GetProperty("info").GetProperty("bundleSource").GetString());
        Assert.Equal(5, bundle.GetProperty("originals").GetArrayLength());
        Assert.Equal("image/jpeg", bundle.GetProperty("hero").GetProperty("mimeType").GetString());
    }

    [Fact]
    public async Task GetShareBundle_PreservesStructuredInstructions_WhenPresentInRawMetadata()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "High Fidelity Pasta",
                AddedBy = _factory.DefaultFamilyMemberId,
                RawMetadata = """
                {
                    "@context": "https://schema.org/",
                    "@type": "Recipe",
                    "inLanguage": "en",
                    "name": "High Fidelity Pasta",
                    "recipeIngredient": [],
                    "supply": [],
                    "tool": [],
                    "recipeInstructions": [
                        {
                            "@type": "HowToSection",
                            "identifier": "section-01",
                            "position": 1,
                            "name": "The Sauce",
                            "itemListElement": [
                                { "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Sauté garlic", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Sauté garlic" }] },
                                { "@type": "HowToStep", "identifier": "step-01-02", "position": 2, "text": "Add tomatoes", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-02-01", "position": 1, "text": "Add tomatoes" }] }
                            ]
                        },
                        {
                            "@type": "HowToSection",
                            "identifier": "section-02",
                            "position": 2,
                            "name": "The Pasta",
                            "itemListElement": [
                                { "@type": "HowToStep", "identifier": "step-02-01", "position": 1, "text": "Boil water", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-02-01-01", "position": 1, "text": "Boil water" }] },
                                { "@type": "HowToStep", "identifier": "step-02-02", "position": 2, "text": "Cook pasta", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-02-02-01", "position": 1, "text": "Cook pasta" }] }
                            ]
                        }
                    ]
                }
                """,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();

            var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
            await store.SaveHeroImageAsync(recipeId, new MemoryStream(MinimalJpeg));
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{recipeId}/share");
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var exportedRecipe = doc.RootElement.GetProperty("recipe");
        var instructions = exportedRecipe.GetProperty("instructions");

        Assert.Equal(2, instructions.GetArrayLength());
        Assert.Equal("The Sauce", instructions[0].GetProperty("name").GetString());
        Assert.Equal(2, instructions[0].GetProperty("itemListElement").GetArrayLength());
        Assert.Equal("Sauté garlic", instructions[0].GetProperty("itemListElement")[0].GetProperty("text").GetString());
        Assert.Equal("The Pasta", instructions[1].GetProperty("name").GetString());
    }

    [Fact]
    public async Task GetShareBundle_WrapsFlatInstructions_InDefaultSection()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "Flat Instruction Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":"Flat Instruction Recipe","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[{"@type":"HowToSection","identifier":"section-01","position":1,"name":"Instructions","itemListElement":[{"@type":"HowToStep","identifier":"step-01-01","position":1,"text":"Step 1","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-01-01","position":1,"text":"Step 1"}]},{"@type":"HowToStep","identifier":"step-01-02","position":2,"text":"Step 2","itemListElement":[{"@type":"HowToDirection","identifier":"dir-01-02-01","position":1,"text":"Step 2"}]}]}]}""",
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();

            var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
            await store.SaveHeroImageAsync(recipeId, new MemoryStream(MinimalJpeg));
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{recipeId}/share");
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var exportedRecipe = doc.RootElement.GetProperty("recipe");
        var instructions = exportedRecipe.GetProperty("instructions");

        Assert.Equal(1, instructions.GetArrayLength());
        Assert.Equal("Instructions", instructions[0].GetProperty("name").GetString());
        Assert.Equal(2, instructions[0].GetProperty("itemListElement").GetArrayLength());
        Assert.Equal("Step 1", instructions[0].GetProperty("itemListElement")[0].GetProperty("text").GetString());
    }

    [Fact]
    public async Task GetShareBundle_ReturnsOkWithNullHero_IfHeroIsMissing()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "No Hero Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                IsReady = true,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();

        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{recipeId}/share");
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = System.Text.Json.JsonDocument.Parse(json);
        Assert.Equal(System.Text.Json.JsonValueKind.Null, doc.RootElement.GetProperty("hero").ValueKind);
    }

    [Fact]
    public async Task ImportBundle_WithUnsupportedVersion_ReturnsBadRequest()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "99.0",
                recipe = new
                {
                    name = "Imported",
                    ingredients = new[] { "A" },
                    instructions = new[]
                    {
                        new { name = "Instructions", itemListElement = new[] { new { text = "B" } } }
                    },
                    isSynthesized = true,
                },
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                    appVersion = "0.1.0",
                },
                hero = (object?)null,
                originals = Array.Empty<object>(),
            });

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ImportBundle_WithMalformedPayload_ReturnsBadRequest()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/import-bundle")
        {
            Content = new StringContent("""{"version":"2.0","recipe":null}""", Encoding.UTF8, "application/json"),
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task ImportBundle_WithValidPayload_CreatesReadyRecipe_AndPreservesSynthesizedFlag()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "2.0",
                recipe = new
                {
                    name = "Imported Shared Recipe",
                    description = "Bundle import description",
                    ingredients = new[] { "1 onion", "2 carrots" },
                    instructions = new[]
                    {
                        new
                        {
                            name = "Instructions",
                            itemListElement = new[]
                            {
                                new { text = "Chop vegetables" },
                                new { text = "Simmer gently" }
                            }
                        }
                    },
                    prepTimeMinutes = 10,
                    cookTimeMinutes = 20,
                    totalTimeMinutes = 30,
                    servings = 4,
                    sourceUrl = "https://example.com/imported-shared-recipe",
                    sourceName = "Bundle Sender",
                    category = "Soup",
                    isSynthesized = true,
                },
                recipeJson = BuildSampleRecipeJson("Imported Shared Recipe", ["1 onion", "2 carrots"], ["Chop vegetables", "Simmer gently"]),
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                    appVersion = "0.1.0",
                },
                hero = new
                {
                    mimeType = "image/jpeg",
                    base64 = Convert.ToBase64String(MinimalJpeg),
                },
                originals = new[]
                {
                    new
                    {
                        mimeType = "image/jpeg",
                        base64 = Convert.ToBase64String(MinimalJpeg),
                    },
                },
            });

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement.GetProperty("data");
        var recipeId = data.GetProperty("id").GetGuid();

        Assert.Equal("Imported Shared Recipe", data.GetProperty("name").GetString());
        Assert.True(data.GetProperty("isReady").GetBoolean());

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await db.Recipes.FindAsync(recipeId);

        Assert.NotNull(recipe);
        Assert.True(recipe!.IsReady);
        Assert.True(recipe.IsSynthesized);
        Assert.Equal("Imported Shared Recipe", recipe.Name);
        Assert.Equal("Bundle import description", recipe.Description);
        Assert.Equal("https://example.com/imported-shared-recipe", recipe.SourceUrl);
    }

    [Fact]
    public async Task ImportBundle_RestoresNotesAndRating_WhenPresentInBundle()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "2.0",
                recipe = new
                {
                    name = "Full Fidelity Recipe",
                    ingredients = new[] { "A" },
                    instructions = new[]
                    {
                        new { name = "Instructions", itemListElement = new[] { new { text = "B" } } }
                    },
                    notes = "Restored note",
                    rating = 3,
                    isSynthesized = true,
                },
                recipeJson = BuildSampleRecipeJson("Full Fidelity Recipe", ["A"], ["B"]),
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                },
                hero = (object?)null,
                originals = Array.Empty<object>(),
            });

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement.GetProperty("data");
        var recipeId = data.GetProperty("id").GetGuid();

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await db.Recipes.FindAsync(recipeId);

        Assert.NotNull(recipe);
        Assert.Equal("Restored note", recipe!.Notes);
        Assert.Equal(RecipeRating.Love, recipe.Rating);
    }

    [Fact]
    public async Task ImportBundle_WithoutCategoryOrMealTypes_ZeroAi_DoesNotQueueCategorizeRecipeWorkflow()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "2.0",
                recipe = new
                {
                    name = "Uncategorized Shared Soup",
                    ingredients = new[] { "2 carrots", "1 L broth" },
                    instructions = new[]
                    {
                        new { name = "Instructions", itemListElement = new[] { new { text = "Simmer" } } }
                    },
                    isSynthesized = false,
                },
                recipeJson = BuildSampleRecipeJson("Uncategorized Shared Soup", ["2 carrots", "1 L broth"], ["Simmer"]),
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                },
                hero = (object?)null,
                originals = Array.Empty<object>(),
            });

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(db.WorkflowInstances.Where(i => i.WorkflowId == "categorize-recipe"));
    }

    [Fact]
    public async Task ImportBundle_WithLegacyCategoryDinnerAndEmptyMealTypes_PopulatesSupperWithoutQueuingCategorize()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "2.0",
                recipe = new
                {
                    name = "Legacy Shared Dinner",
                    ingredients = new[] { "Pasta" },
                    instructions = new[]
                    {
                        new { name = "Instructions", itemListElement = new[] { new { text = "Boil" } } }
                    },
                    category = "Dinner",
                    mealTypes = Array.Empty<string>(),
                    isSynthesized = false,
                },
                recipeJson = BuildSampleRecipeJson("Legacy Shared Dinner", ["Pasta"], ["Boil"]),
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                },
                hero = (object?)null,
                originals = Array.Empty<object>(),
            });

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        var recipeId = data.GetProperty("id").GetGuid();
        Assert.False(data.TryGetProperty("category", out _));
        Assert.Equal(["Supper"], data.GetProperty("mealTypes").EnumerateArray().Select(e => e.GetString()!).ToArray());

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await db.Recipes.FindAsync(recipeId);
        Assert.NotNull(recipe);
        Assert.Equal<string>(["Supper"], recipe!.MealTypes!);
        Assert.Empty(db.WorkflowInstances.Where(i => i.WorkflowId == "categorize-recipe"));
    }

    [Fact]
    public async Task ImportBundle_WithInvalidLegacyCategoryAndEmptyMealTypes_ZeroAi_DoesNotQueueCategorizeRecipeWorkflow()
    {
        using var request = BuildBundleRequest(
            new
            {
                version = "2.0",
                recipe = new
                {
                    name = "Legacy Invalid Category Soup",
                    ingredients = new[] { "Broth" },
                    instructions = new[]
                    {
                        new { name = "Instructions", itemListElement = new[] { new { text = "Simmer" } } }
                    },
                    category = "Soup",
                    mealTypes = Array.Empty<string>(),
                    isSynthesized = false,
                },
                recipeJson = BuildSampleRecipeJson("Legacy Invalid Category Soup", ["Broth"], ["Simmer"]),
                info = new
                {
                    exportedAtUtc = "2026-05-14T16:00:00Z",
                    bundleSource = "wfs-share",
                },
                hero = (object?)null,
                originals = Array.Empty<object>(),
            });

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Empty(db.WorkflowInstances.Where(i => i.WorkflowId == "categorize-recipe"));
    }

    private static string BuildSampleRecipeJson(string name, string[] ingredients, string[] steps) =>
        JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["@context"] = "https://schema.org/",
            ["@type"] = "Recipe",
            ["inLanguage"] = "en",
            ["name"] = name,
            ["recipeIngredient"] = ingredients,
            ["supply"] = ingredients.Select((ing, idx) => new Dictionary<string, object?>
            {
                ["@type"] = "HowToSupply",
                ["identifier"] = $"supply-{idx + 1:00}-item",
                ["name"] = ing,
                ["description"] = ing
            }).ToArray(),
            ["tool"] = Array.Empty<object>(),
            ["recipeInstructions"] = new[]
            {
                new Dictionary<string, object?>
                {
                    ["@type"] = "HowToSection",
                    ["identifier"] = "section-01",
                    ["position"] = 1,
                    ["name"] = "Instructions",
                    ["itemListElement"] = steps.Select((step, sIdx) => new Dictionary<string, object?>
                    {
                        ["@type"] = "HowToStep",
                        ["identifier"] = $"step-01-{sIdx + 1:00}",
                        ["position"] = sIdx + 1,
                        ["text"] = step,
                        ["itemListElement"] = new[]
                        {
                            new Dictionary<string, object?>
                            {
                                ["@type"] = "HowToDirection",
                                ["identifier"] = $"dir-01-{sIdx + 1:00}-01",
                                ["position"] = 1,
                                ["text"] = step
                            }
                        }
                    }).ToArray()
                }
            }
        });

    private HttpRequestMessage BuildBundleRequest<TBody>(TBody body)
    {
        var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/import-bundle")
        {
            Content = JsonContent.Create(body),
        };
        try
        {
            request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());
            return request;
        }
        catch
        {
            request.Dispose();
            throw;
        }
    }
}
