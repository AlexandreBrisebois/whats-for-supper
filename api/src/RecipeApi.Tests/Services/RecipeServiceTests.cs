using System.Net;
using System.Text.Json;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Xunit;

namespace RecipeApi.Tests.Services;

/// <summary>
/// Integration tests for RecipeService via the RecipeController HTTP layer.
/// Focuses on areas with known fragility: ingredients JSON format resilience.
/// </summary>
public class RecipeServiceTests : IAsyncLifetime, IDisposable
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private bool _disposed;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client  = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _client?.Dispose();
        if (_factory is not null) await _factory.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _client?.Dispose();
        }
    }

    // ── GET /api/recipes — ingredients deserialization resilience ─────────────

    [Fact]
    public async Task Photo_acceptance_starts_import_without_indexing_unextracted_content()
    {
        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());
        using var form = new MultipartFormDataContent();
        using var image = new ByteArrayContent(Convert.FromBase64String("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="));
        image.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("image/png");
        form.Add(image, "files", "recipe.png");
        using var response = await _client.PostAsync("/api/recipes", form);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var recipeId = json.RootElement.GetProperty("data").GetProperty("id").GetGuid();
        using var scope = _factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await db.Recipes.FindAsync(recipeId);
        Assert.False(recipe!.IsReady);
        Assert.NotNull(await db.RecipeSearchDocuments.FindAsync(recipeId));
        var instance = Assert.Single(db.WorkflowInstances);
        Assert.Equal("recipe-import", instance.WorkflowId);
    }

    [Fact]
    public async Task GetRecipes_WithNullIngredients_Returns_EmptyList()
    {
        // Arrange: seed a recipe with null ingredients
        using (var seedScope = _factory.Services.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "No Ingredients Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                Ingredients = null,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        using var response = await _client.GetAsync("/api/recipes?page=1&limit=10");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes");
        // Find the one we added and verify ingredients is an empty array
        var recipe = recipes.EnumerateArray().First(r => r.GetProperty("name").GetString() == "No Ingredients Recipe");
        Assert.Equal(JsonValueKind.Array, recipe.GetProperty("ingredients").ValueKind);
        Assert.Equal(0, recipe.GetProperty("ingredients").GetArrayLength());
    }

    [Fact]
    public async Task GetRecipes_WithStringArrayIngredients_Returns_Correctly()
    {
        // Arrange: seed a recipe with ingredients as a JSON string array
        using (var seedScope = _factory.Services.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            seedDb.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "String Ingredients Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                Ingredients = """["flour","eggs","butter"]""",
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await seedDb.SaveChangesAsync();
        }

        using var response = await _client.GetAsync("/api/recipes?page=1&limit=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes");
        var recipe = recipes.EnumerateArray().First(r => r.GetProperty("name").GetString() == "String Ingredients Recipe");
        var ingredients = recipe.GetProperty("ingredients");
        Assert.Equal(JsonValueKind.Array, ingredients.ValueKind);
        Assert.Equal(3, ingredients.GetArrayLength());
        Assert.Equal("flour", ingredients[0].GetString());
    }

    [Fact]
    public async Task GetRecipes_WithObjectArrayIngredients_DoesNotCrash()
    {
        // Arrange: seed a recipe with ingredients as JSON objects (legacy/agent format)
        // This is the format that was previously causing 500 errors.
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Object Ingredients Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                Ingredients = """[{"name":"chicken","amount":"500g"},{"name":"garlic","amount":"3 cloves"}]""",
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        // Previously threw 500 — must now return 200
        using var response = await _client.GetAsync("/api/recipes?page=1&limit=100");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipes = doc.RootElement.GetProperty("recipes");
        var recipe = recipes.EnumerateArray().First(r => r.GetProperty("name").GetString() == "Object Ingredients Recipe");
        // Should have 2 ingredients (serialized as raw JSON strings of the objects)
        var ingredients = recipe.GetProperty("ingredients");
        Assert.Equal(JsonValueKind.Array, ingredients.ValueKind);
        Assert.Equal(2, ingredients.GetArrayLength());
    }

    [Fact]
    public async Task PatchRecipe_WithEditableCardFields_PersistsFieldsAndQueuesSearchIndexWorkflow()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Old Soup",
                Description = "Old description",
                Ingredients = """["old ingredient"]""",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        using var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new
        {
            name = "Weeknight Chicken Soup",
            description = "A calmer bowl for busy evenings.",
            ingredients = new[] { "Chicken thighs", "Carrots", "Broth" }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var recipe = await db.Recipes.FindAsync(recipeId);

            Assert.NotNull(recipe);
            Assert.Equal("Weeknight Chicken Soup", recipe.Name);
            Assert.Equal("A calmer bowl for busy evenings.", recipe.Description);
            Assert.Equal(["Chicken thighs", "Carrots", "Broth"], RecipeApi.Services.RecipeService.DeserializeIngredients(recipe.Ingredients));

            var workflow = Assert.Single(db.WorkflowInstances.Where(instance => instance.WorkflowId == "index-recipe-search"));
            using var parameters = JsonDocument.Parse(workflow.Parameters!);
            Assert.Equal(recipeId.ToString(), parameters.RootElement.GetProperty("recipeId").GetString());
            Assert.False(string.IsNullOrWhiteSpace(parameters.RootElement.GetProperty("fingerprint").GetString()));
        }
    }

    [Fact]
    public async Task PatchNotes_RestoresOriginalAndPreservesExactTextOnReread()
    {
        var recipeId = Guid.NewGuid();
        using (var seedScope = _factory.Services.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId, Name = "Notes persistence", Notes = "A", Rating = RecipeApi.Models.RecipeRating.Love,
                AddedBy = _factory.DefaultFamilyMemberId, IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow, UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }
        foreach (var notes in new[] { "B", "A", "  exact text  ", "" })
        {
            using var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new { notes });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var reread = await _client.GetAsync($"/api/recipes/{recipeId}");
            reread.EnsureSuccessStatusCode();
            using var json = JsonDocument.Parse(await reread.Content.ReadAsStringAsync());
            var recipe = json.RootElement.GetProperty("recipe");
            Assert.Equal(notes, recipe.GetProperty("notes").GetString());
            Assert.Equal(3, recipe.GetProperty("rating").GetInt32());
        }
    }

    [Fact]
    public async Task PatchRecipe_WhenMultipleEditableFieldsChange_QueuesSearchIndexWorkflowOnce()
    {
        var recipeId = Guid.NewGuid();

        using (var seedScope = _factory.Services.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            seedDb.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Original",
                Description = "Original description",
                Ingredients = """["one"]""",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await seedDb.SaveChangesAsync();
        }

        using var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new
        {
            name = "Updated",
            description = "Updated description",
            ingredients = new[] { "one", "two" },
            notes = "Keep this one"
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var assertScope = _factory.Services.CreateScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Single(assertDb.WorkflowInstances.Where(instance => instance.WorkflowId == "index-recipe-search"));
    }

    [Fact]
    public async Task PatchRecipe_WithCuisineTypeAndMealTypes_PersistsFields()
    {
        var recipeId = Guid.NewGuid();

        using (var seedScope = _factory.Services.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            seedDb.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Original",
                MealTypes = ["Lunch"],
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await seedDb.SaveChangesAsync();
        }

        using var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new
        {
            cuisineType = "Italian",
            mealTypes = new[] { "Supper", "Lunch" }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var assertScope = _factory.Services.CreateScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await assertDb.Recipes.FindAsync(recipeId);
        Assert.NotNull(recipe);
        Assert.Equal("Italian", recipe!.CuisineType);
        Assert.NotNull(recipe.MealTypes);
        Assert.Equal(["Supper", "Lunch"], recipe.MealTypes!);
    }

    [Fact]
    public async Task PatchRecipe_WithEmptyMealTypes_StoresEmptyMealTypesWithoutCategory()
    {
        var recipeId = Guid.NewGuid();

        using (var seedScope = _factory.Services.CreateScope())
        {
            var seedDb = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            seedDb.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Original",
                MealTypes = ["Lunch"],
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await seedDb.SaveChangesAsync();
        }

        using var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new
        {
            mealTypes = Array.Empty<string>()
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var bodyDoc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.False(bodyDoc.RootElement.GetProperty("recipe").TryGetProperty("category", out _));

        using var assertScope = _factory.Services.CreateScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await assertDb.Recipes.FindAsync(recipeId);
        Assert.NotNull(recipe);
        Assert.Empty(recipe!.MealTypes ?? []);
    }

    [Fact]
    public async Task GetRecipe_Returns_FinishedDishIndex()
    {
        var recipeId = Guid.NewGuid();
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Cooked Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 3,
                FinishedDishIndex = 2,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        using var response = await _client.GetAsync($"/api/recipes/{recipeId}");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var recipe = doc.RootElement.GetProperty("recipe");
        Assert.Equal(2, recipe.GetProperty("finishedDishIndex").GetInt32());
    }

    // ── Export/Import Share Bundle duplicate prevention tests ───────────────

    [Fact]
    public async Task ExportRecipeShareBundle_PopulatesRecipeId()
    {
        var recipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = recipeId,
                Name = "Export Test Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            // We need to write a fake hero image because recipeService.ExportRecipeShareBundle expects a hero image
            var store = _factory.Services.GetRequiredService<IRecipeStore>();
            using var heroStream = new MemoryStream([0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10]);
            await store.SaveHeroImageAsync(recipeId, heroStream);

            await db.SaveChangesAsync();
        }

        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{recipeId}/share");
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());
        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var info = doc.RootElement.GetProperty("info");
        
        Assert.True(info.TryGetProperty("recipeId", out var recipeIdProp));
        Assert.Equal(recipeId, recipeIdProp.GetGuid());
    }

    [Fact]
    public async Task ImportRecipeShareBundle_UsesOriginalRecipeId_WhenNotDuplicate()
    {
        var originalRecipeId = Guid.NewGuid();

        var bundle = new
        {
            version = "1.0",
            recipe = new
            {
                name = "Imported Recipe",
                description = "Yummy imported recipe",
                ingredients = new[] { "Salt", "Pepper" },
                instructions = new[]
                {
                    new { name = "Instructions", itemListElement = new[] { new { text = "Cook it." } } }
                },
                totalTimeMinutes = 15,
                sourceUrl = "https://example.com/imported",
                isSynthesized = false
            },
            info = new
            {
                exportedAtUtc = DateTimeOffset.UtcNow.ToString("o"),
                bundleSource = "wfs-share",
                recipeId = originalRecipeId.ToString()
            },
            originals = new object[] { }
        };

        using var content = JsonContent.Create(bundle);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/import-bundle")
        {
            Content = content
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var recipe = await db.Recipes.FindAsync(originalRecipeId);
            Assert.NotNull(recipe);
            Assert.Equal("Imported Recipe", recipe.Name);
        }
    }

    [Fact]
    public async Task ImportRecipeShareBundle_GeneratesNewGuid_WhenDuplicateIdExists()
    {
        var existingRecipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = existingRecipeId,
                Name = "Already Existing Recipe",
                AddedBy = _factory.DefaultFamilyMemberId,
                ImageCount = 1,
                IsReady = true,
                CreatedAt = DateTimeOffset.UtcNow,
                UpdatedAt = DateTimeOffset.UtcNow
            });
            await db.SaveChangesAsync();
        }

        var bundle = new
        {
            version = "1.0",
            recipe = new
            {
                name = "Imported Recipe Duplicate",
                description = "Another yummy imported recipe",
                ingredients = new[] { "Salt", "Pepper" },
                instructions = new[]
                {
                    new { name = "Instructions", itemListElement = new[] { new { text = "Cook it." } } }
                },
                totalTimeMinutes = 15,
                sourceUrl = "https://example.com/imported",
                isSynthesized = false
            },
            info = new
            {
                exportedAtUtc = DateTimeOffset.UtcNow.ToString("o"),
                bundleSource = "wfs-share",
                recipeId = existingRecipeId.ToString() // same ID!
            },
            originals = new object[] { }
        };

        using var content = JsonContent.Create(bundle);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/import-bundle")
        {
            Content = content
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var importedRecipeId = doc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        Assert.NotEqual(existingRecipeId, importedRecipeId);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var existingRecipe = await db.Recipes.FindAsync(existingRecipeId);
            var importedRecipe = await db.Recipes.FindAsync(importedRecipeId);

            Assert.NotNull(existingRecipe);
            Assert.NotNull(importedRecipe);
            Assert.Equal("Already Existing Recipe", existingRecipe.Name);
            Assert.Equal("Imported Recipe Duplicate", importedRecipe.Name);
        }
    }

    [Fact]
    public async Task ImportRecipeShareBundle_PersistsImporterRatingNotesAndFlagsSuspectedDuplicate()
    {
        var existingId = Guid.NewGuid();
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new RecipeApi.Models.Recipe
            {
                Id = existingId,
                Name = "Family Chili",
                SourceUrl = "https://example.com/family-chili",
                AddedBy = _factory.DefaultFamilyMemberId,
                IsReady = true,
                IsDiscoverable = true,
                CreatedAt = DateTimeOffset.UtcNow.AddDays(-1),
                UpdatedAt = DateTimeOffset.UtcNow.AddDays(-1)
            });
            await db.SaveChangesAsync();
        }

        var bundle = new
        {
            version = "1.0",
            recipe = new
            {
                name = "Shared Chili",
                description = "Warm spiced chili",
                ingredients = new[] { "1 lb beef", "2 cans beans" },
                instructions = new[]
                {
                    new { name = "Simmer", itemListElement = new[] { new { text = "Simmer 30 minutes." } } }
                },
                totalTimeMinutes = 40,
                sourceUrl = "https://example.com/family-chili?utm_source=share",
                rating = 3,
                notes = "Extra cumin next time",
                isSynthesized = false
            },
            info = new
            {
                exportedAtUtc = DateTimeOffset.UtcNow.ToString("o"),
                bundleSource = "wfs-share"
            },
            originals = new object[] { }
        };

        using var content = JsonContent.Create(bundle);
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/import-bundle")
        {
            Content = content
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        using var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal(3, data.GetProperty("rating").GetInt32());
        Assert.Equal("Extra cumin next time", data.GetProperty("notes").GetString());
        var issue = data.GetProperty("importIssue");
        Assert.Equal(JsonValueKind.Object, issue.ValueKind);
        Assert.Equal("duplicate", issue.GetProperty("reasons")[0].GetString());
        Assert.Equal(existingId, issue.GetProperty("suspectedDuplicateRecipeId").GetGuid());
    }
}
