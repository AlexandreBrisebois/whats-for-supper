using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeUpdateIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client = _factory.CreateClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Theory]
    [InlineData("Less chilli")]
    [InlineData("")]
    public async Task UpdateRecipe_Notes_PersistsExactTextForFreshDetailRead(string notes)
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = id, Name = "Family notes", Notes = "Original note", IsReady = true });
        await _db.SaveChangesAsync();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Family notes" });
        var response = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { notes });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        _db.ChangeTracker.Clear();
        Assert.Equal(notes, (await _db.Recipes.FindAsync(id))!.Notes);
        using var detail = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{id}"));
        Assert.Equal(notes, detail.RootElement.GetProperty("recipe").GetProperty("notes").GetString());
    }

    [Fact]
    public async Task UpdateRecipe_Cuisine_EmptyStringClearsWhileNullAndOmittedPreserve()
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = id, Name = "Lasagna", CuisineType = "Italian", IsReady = true });
        await _db.SaveChangesAsync();
        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Lasagna", CuisineType = "Italian", IsReady = true });

        foreach (var payload in new object[] { new { name = "Lasagna Al Forno" }, new { cuisineType = (string?)null } })
        {
            var preserved = await _client.PatchAsJsonAsync($"/api/recipes/{id}", payload);
            Assert.Equal(HttpStatusCode.OK, preserved.StatusCode);
            _db.ChangeTracker.Clear();
            Assert.Equal("Italian", (await _db.Recipes.FindAsync(id))!.CuisineType);
        }

        var cleared = await _client.PatchAsJsonAsync($"/api/recipes/{id}", new { cuisineType = "" });
        Assert.Equal(HttpStatusCode.OK, cleared.StatusCode);
        using (var body = JsonDocument.Parse(await cleared.Content.ReadAsStringAsync()))
        {
            Assert.True(!body.RootElement.GetProperty("recipe").TryGetProperty("cuisineType", out var returned)
                || returned.ValueKind == JsonValueKind.Null);
        }
        _db.ChangeTracker.Clear();
        Assert.Null((await _db.Recipes.FindAsync(id))!.CuisineType);
        Assert.Null((await store.ReadInfoAsync(id))!.CuisineType);
        using var detail = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{id}"));
        Assert.True(!detail.RootElement.GetProperty("recipe").TryGetProperty("cuisineType", out var reread)
            || reread.ValueKind == JsonValueKind.Null);
    }

    [Fact]
    public async Task Patch_RejectsRetiredFreeTextInstructions_AndLeavesTheRecipeUnchanged()
    {
        var recipeId = Guid.NewGuid();
        var initialInstructions = new[] { "Step 1", "Step 2" };
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Instruction Test Recipe",
            RawMetadata = JsonSerializer.Serialize(new Dictionary<string, object?> { ["@context"] = "https://schema.org/", ["@type"] = "Recipe", ["inLanguage"] = "en", ["name"] = "Instruction Test Recipe", ["recipeIngredient"] = Array.Empty<string>(), ["supply"] = Array.Empty<object>(), ["tool"] = Array.Empty<object>(), ["recipeInstructions"] = initialInstructions.Select((s, i) => new Dictionary<string, object?> { ["@type"] = "HowToSection", ["identifier"] = $"section-{i + 1:00}", ["position"] = i + 1, ["itemListElement"] = new[] { new Dictionary<string, object?> { ["@type"] = "HowToStep", ["identifier"] = $"step-{i + 1:00}-01", ["position"] = 1, ["text"] = s, ["itemListElement"] = new[] { new Dictionary<string, object?> { ["@type"] = "HowToDirection", ["identifier"] = $"dir-{i + 1:00}-01-01", ["position"] = 1, ["text"] = s } } } } }).ToArray() }),
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Instruction Test Recipe" });

        var newInstructions = new[] { "Updated Step 1", "Updated Step 2", "New Step 3" };
        var updateDto = new
        {
            recipeInstructions = newInstructions
        };

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", updateDto);

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        var unchanged = await _db.Recipes.FindAsync(recipeId);
        await _db.Entry(unchanged!).ReloadAsync();
        using var doc = JsonDocument.Parse(unchanged!.RawMetadata!);
        Assert.Equal(2, doc.RootElement.GetProperty("recipeInstructions").GetArrayLength());
    }

    [Fact]
    public async Task UpdateRecipe_StructuredEdit_SynchronizesSchemaOrgRecipeOnDiskAndRetainsExtensions()
    {
        var recipeId = Guid.NewGuid();
        const string initialRaw = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Pasta Bake",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g pasta", "salt"],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-pasta", "name": "pasta", "requiredQuantity": { "@type": "QuantitativeValue", "value": 200, "unitText": "g" } },
                { "@type": "HowToSupply", "identifier": "supply-02-salt", "name": "salt" }
              ],
              "tool": [],
              "recipeInstructions": [
                { "@type": "HowToSection", "identifier": "section-01", "position": 1, "name": "Prep", "itemListElement": [{ "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Boil pasta.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Boil pasta." }] }] }
              ],
              "nutrition": { "@type": "NutritionInformation", "calories": "420 calories" }
            }
            """;
        var (content, evidence) = RecipeApi.Services.StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, null, null, Guid.NewGuid(), "source");
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);

        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Pasta Bake",
            Servings = 4,
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(content, webJson),
            FoodMappingEvidence = evidence,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Pasta Bake", IsReady = true });
        await store.WriteRecipeJsonAsync(recipeId, initialRaw);

        var line0 = content.IngredientLines[0];
        var section0 = content.InstructionSections[0];
        var step0 = section0.Steps[0];
        var patch = new
        {
            expectedContentRevision = content.ContentRevision,
            servings = 6,
            ingredientLines = new object[]
            {
                new
                {
                    id = line0.Id,
                    description = "rigatoni pasta",
                    amount = new { kind = "scalar", value = new { n = "300", d = "1" } },
                    amountText = "300",
                    unit = new { text = "g", definitionId = (string?)null },
                    scaling = "proportional",
                    package = (object?)null,
                    shopping = new { name = "rigatoni pasta", foodId = (Guid?)null, mappingRevision = (string?)null }
                }
            },
            instructionSections = new object[]
            {
                new
                {
                    id = section0.Id,
                    name = "Boil & Bake",
                    steps = new object[]
                    {
                        new { id = step0.Id, text = "Boil rigatoni pasta until al dente." }
                    }
                }
            }
        };

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", patch);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var diskJson = await store.ReadRecipeJsonAsync(recipeId);
        Assert.NotNull(diskJson);
        using var doc = JsonDocument.Parse(diskJson);
        Assert.Equal("https://schema.org/", doc.RootElement.GetProperty("@context").GetString());
        Assert.Equal("Recipe", doc.RootElement.GetProperty("@type").GetString());
        Assert.False(doc.RootElement.TryGetProperty("format", out _));
        Assert.Equal("6 portions", doc.RootElement.GetProperty("recipeYield").GetString());
        Assert.Contains("300 g rigatoni pasta", doc.RootElement.GetProperty("recipeIngredient")[0].GetString());
        Assert.Equal("rigatoni pasta", doc.RootElement.GetProperty("supply")[0].GetProperty("name").GetString());
        Assert.Equal("Boil & Bake", doc.RootElement.GetProperty("recipeInstructions")[0].GetProperty("name").GetString());
        Assert.Equal("420 calories", doc.RootElement.GetProperty("nutrition").GetProperty("calories").GetString());
        Assert.False(doc.RootElement.TryGetProperty("suggestedPairing", out _));
    }

    [Fact]
    public async Task UpdateRecipe_TotalTime_UpdatesClearsAndPreservesAcrossDbInfoAndJson()
    {
        var recipeId = Guid.NewGuid();
        const string initialRaw = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Quick Tacos",
              "totalTime": "PT20M",
              "recipeIngredient": ["200 g beef"],
              "supply": [],
              "tool": [],
              "recipeInstructions": [
                { "@type": "HowToSection", "identifier": "section-01", "position": 1, "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Brown beef.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Brown beef." }] }] }
              ]
            }
            """;
        var (content, evidence) = RecipeApi.Services.StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, null, null, Guid.NewGuid(), "source");
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);

        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Quick Tacos",
            TotalTime = "PT20M",
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(content, webJson),
            FoodMappingEvidence = evidence,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Quick Tacos", TotalTime = "PT20M", IsReady = true });
        await store.WriteRecipeJsonAsync(recipeId, initialRaw);

        var omitResponse = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new { name = "Quick Beef Tacos" });
        Assert.Equal(HttpStatusCode.OK, omitResponse.StatusCode);
        _db.ChangeTracker.Clear();
        Assert.Equal("PT20M", (await _db.Recipes.FindAsync(recipeId))!.TotalTime);
        Assert.Equal("PT20M", (await store.ReadInfoAsync(recipeId))!.TotalTime);

        var updateResponse = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new { totalTime = "PT45M" });
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        using (var updateBody = JsonDocument.Parse(await updateResponse.Content.ReadAsStringAsync()))
        {
            Assert.Equal("PT45M", updateBody.RootElement.GetProperty("recipe").GetProperty("totalTime").GetString());
        }
        _db.ChangeTracker.Clear();
        Assert.Equal("PT45M", (await _db.Recipes.FindAsync(recipeId))!.TotalTime);
        Assert.Equal("PT45M", (await store.ReadInfoAsync(recipeId))!.TotalTime);
        using (var diskDoc = JsonDocument.Parse((await store.ReadRecipeJsonAsync(recipeId))!))
        {
            Assert.Equal("PT45M", diskDoc.RootElement.GetProperty("totalTime").GetString());
        }

        var clearResponse = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", new { totalTime = (string?)null });
        Assert.Equal(HttpStatusCode.OK, clearResponse.StatusCode);
        _db.ChangeTracker.Clear();
        Assert.Null((await _db.Recipes.FindAsync(recipeId))!.TotalTime);
        Assert.Null((await store.ReadInfoAsync(recipeId))!.TotalTime);
        using (var diskDoc = JsonDocument.Parse((await store.ReadRecipeJsonAsync(recipeId))!))
        {
            Assert.True(!diskDoc.RootElement.TryGetProperty("totalTime", out var tt) || tt.ValueKind == JsonValueKind.Null);
        }
    }

    [Fact]
    public async Task GetRecipe_ExposesLastCookedDateAndInCooldownStatus()
    {
        var neverCookedId = Guid.NewGuid();
        var cooldownDate = new DateTimeOffset(2026, 11, 24, 0, 0, 0, TimeSpan.Zero);
        var cooldownId = Guid.NewGuid();

        _db.Recipes.AddRange(
            new Recipe
            {
                Id = neverCookedId,
                Name = "Never Cooked Chili",
                IsReady = true,
                LastCookedDate = null,
                CookedSuppressed = false
            },
            new Recipe
            {
                Id = cooldownId,
                Name = "Resting Lasagna",
                IsReady = true,
                LastCookedDate = cooldownDate,
                CookedSuppressed = true
            });
        await _db.SaveChangesAsync();

        using var neverCookedDoc = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{neverCookedId}"));
        var neverCookedRecipe = neverCookedDoc.RootElement.GetProperty("recipe");
        Assert.Equal(JsonValueKind.Null, neverCookedRecipe.GetProperty("lastCookedDate").ValueKind);
        Assert.False(neverCookedRecipe.GetProperty("inCooldown").GetBoolean());

        using var cooldownDoc = JsonDocument.Parse(await _client.GetStringAsync($"/api/recipes/{cooldownId}"));
        var cooldownRecipe = cooldownDoc.RootElement.GetProperty("recipe");
        Assert.Equal(cooldownDate, cooldownRecipe.GetProperty("lastCookedDate").GetDateTimeOffset());
        Assert.True(cooldownRecipe.GetProperty("inCooldown").GetBoolean());
    }

    [Fact]
    public async Task UpdateRecipe_StructuredEdit_MealTypesChange_QueuesSearchIndexWorkflow()
    {
        var recipeId = Guid.NewGuid();
        const string initialRaw = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Weeknight Stir Fry",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g tofu"],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-tofu", "name": "tofu", "requiredQuantity": { "@type": "QuantitativeValue", "value": 200, "unitText": "g" } }
              ],
              "tool": [],
              "recipeInstructions": [
                { "@type": "HowToSection", "identifier": "section-01", "position": 1, "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Sear tofu.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Sear tofu." }] }] }
              ]
            }
            """;
        var (content, evidence) = RecipeApi.Services.StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, initialRaw, null, null, Guid.NewGuid(), "source");
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);

        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Weeknight Stir Fry",
            Servings = 4,
            MealTypes = ["Supper"],
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(content, webJson),
            FoodMappingEvidence = evidence,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipeId,
            DocumentText = "Weeknight Stir Fry",
            SearchMetadata = "{}",
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            SchemaVersion = RecipeApi.Services.RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });
        await _db.SaveChangesAsync();

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Weeknight Stir Fry", MealTypes = ["Supper"], IsReady = true });
        await store.WriteRecipeJsonAsync(recipeId, initialRaw);

        var line0 = content.IngredientLines[0];
        var patch = new
        {
            expectedContentRevision = content.ContentRevision,
            mealTypes = new[] { "Lunch" },
            ingredientLines = new object[]
            {
                new
                {
                    id = line0.Id,
                    description = line0.Description,
                    amount = line0.Amount,
                    amountText = line0.AmountText,
                    unit = line0.Unit,
                    scaling = line0.Scaling,
                    package = line0.Package,
                    shopping = line0.Shopping
                }
            }
        };

        var response = await _client.PatchAsJsonAsync($"/api/recipes/{recipeId}", patch);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        _db.ChangeTracker.Clear();
        var updatedRecipe = await _db.Recipes.FindAsync(recipeId);
        Assert.NotNull(updatedRecipe);
        Assert.NotNull(updatedRecipe!.MealTypes);
        Assert.Equal<string>(["Lunch"], updatedRecipe.MealTypes!);

        var sidecar = await _db.RecipeSearchDocuments.FindAsync(recipeId);
        Assert.NotNull(sidecar);
        Assert.Equal("pending", sidecar!.IndexStatus);

        var workflow = Assert.Single(_db.WorkflowInstances.Where(i => i.WorkflowId == "index-recipe-search"));
        using var parameters = JsonDocument.Parse(workflow.Parameters!);
        Assert.Equal(recipeId.ToString(), parameters.RootElement.GetProperty("recipeId").GetString());
        Assert.Equal(
            RecipeApi.Services.SearchFingerprintService.ComputeSourceFingerprint(updatedRecipe),
            parameters.RootElement.GetProperty("fingerprint").GetString());
    }

    [Fact]
    public async Task UpdateRecipe_ResolvesExistingHeroSourceFromStore_ForStructuredAndNonStructuredEdits()
    {
        var store = _factory.Services.GetRequiredService<IRecipeStore>();

        var legacyId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = legacyId,
            Name = "Legacy Soup",
            HeroSource = "none",
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var structuredId = Guid.NewGuid();
        const string initialRaw = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Structured Pasta",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g pasta"],
              "supply": [
                { "@type": "HowToSupply", "identifier": "supply-01-pasta", "name": "pasta", "requiredQuantity": { "@type": "QuantitativeValue", "value": 200, "unitText": "g" } }
              ],
              "tool": [],
              "recipeInstructions": [
                { "@type": "HowToSection", "identifier": "section-01", "position": 1, "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "identifier": "step-01-01", "position": 1, "text": "Boil pasta.", "itemListElement": [{ "@type": "HowToDirection", "identifier": "dir-01-01-01", "position": 1, "text": "Boil pasta." }] }] }
              ]
            }
            """;
        var (content, evidence) = RecipeApi.Services.StructuredRecipeContentStore.FromSchemaOrg(
            structuredId, initialRaw, null, null, Guid.NewGuid(), "source");
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        _db.Recipes.Add(new Recipe
        {
            Id = structuredId,
            Name = "Structured Pasta",
            Servings = 4,
            HeroSource = "none",
            RawMetadata = initialRaw,
            StructuredContent = JsonSerializer.Serialize(content, webJson),
            FoodMappingEvidence = evidence,
            IsReady = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        await store.WriteInfoAsync(new RecipeInfo { Id = legacyId, Name = "Legacy Soup", IsReady = true });
        using (var hero = new MemoryStream("fake-hero"u8.ToArray()))
            await store.SaveHeroImageAsync(legacyId, hero);

        await store.WriteInfoAsync(new RecipeInfo { Id = structuredId, Name = "Structured Pasta", IsReady = true });
        await store.WriteRecipeJsonAsync(structuredId, initialRaw);
        using (var hero = new MemoryStream("fake-hero"u8.ToArray()))
            await store.SaveHeroImageAsync(structuredId, hero);

        var legacyResponse = await _client.PatchAsJsonAsync($"/api/recipes/{legacyId}", new { name = "Legacy Soup Updated" });
        Assert.Equal(HttpStatusCode.OK, legacyResponse.StatusCode);
        using (var legacyBody = JsonDocument.Parse(await legacyResponse.Content.ReadAsStringAsync()))
        {
            Assert.Equal("ai", legacyBody.RootElement.GetProperty("recipe").GetProperty("heroSource").GetString());
        }

        var line0 = content.IngredientLines[0];
        var structuredResponse = await _client.PatchAsJsonAsync($"/api/recipes/{structuredId}", new
        {
            expectedContentRevision = content.ContentRevision,
            name = "Structured Pasta Updated",
            ingredientLines = new object[]
            {
                new
                {
                    id = line0.Id,
                    description = line0.Description,
                    amount = line0.Amount,
                    amountText = line0.AmountText,
                    unit = line0.Unit,
                    scaling = line0.Scaling,
                    package = line0.Package,
                    shopping = line0.Shopping
                }
            }
        });
        Assert.Equal(HttpStatusCode.OK, structuredResponse.StatusCode);
        using var structuredBody = JsonDocument.Parse(await structuredResponse.Content.ReadAsStringAsync());
        Assert.Equal("ai", structuredBody.RootElement.GetProperty("recipe").GetProperty("heroSource").GetString());
    }
}
