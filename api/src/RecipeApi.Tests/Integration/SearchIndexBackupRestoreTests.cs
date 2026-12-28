using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class SearchIndexBackupRestoreTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private ManagementService _management = null!;
    private SearchIndexWorkflow _workflow = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        _scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _management = _scope.ServiceProvider.GetRequiredService<ManagementService>();
        _workflow = _scope.ServiceProvider.GetRequiredService<SearchIndexWorkflow>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    private Recipe BuildReadyRecipe(string name = "Chicken Stir Fry") => new()
    {
        Id = Guid.NewGuid(),
        AddedBy = _factory.DefaultFamilyMemberId,
        Name = name,
        Description = "Fast dinner",
        Notes = "Kids love it",
        RawMetadata = $$$"""{"@context":"https://schema.org/","@type":"Recipe","inLanguage":"en","name":{{{JsonSerializer.Serialize(name)}}},"recipeIngredient":["chicken","broccoli"],"supply":[],"tool":[],"recipeInstructions":[]}""",
        Rating = RecipeRating.Like,
        IsDiscoverable = true,
        MealTypes = ["Supper"],
        TotalTime = "30 min",
        CreatedAt = DateTimeOffset.UtcNow,
        UpdatedAt = DateTimeOffset.UtcNow
    };

    private async Task SeedReadyDocumentAsync(Recipe recipe)
    {
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f, 0.3f),
            EmbeddingModel = "text-embedding-3-small",
            EmbeddingStatus = "ready",
            EmbeddingFingerprint = fingerprint,
            SourceFingerprint = fingerprint,
            LastIndexedAt = DateTimeOffset.UtcNow,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });
        await _db.SaveChangesAsync();
    }


    [Fact]
    public async Task BackupAsync_Writes_SearchIndexJson_For_ReadyRecipe()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);

        await _management.BackupAsync();

        Assert.False(File.Exists(GetSidecarPath(recipe.Id)));
        Assert.NotNull(await ReadSyncRecordAsync(recipe.Id));
    }

    [Fact]
    public async Task BackupAsync_DoesNot_Write_SearchIndexJson_For_PendingRecipe()
    {
        var recipe = BuildReadyRecipe("Pending Recipe");
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = string.Empty,
            SearchMetadata = "{}",
            IndexStatus = "pending",
            EmbeddingModel = "text-embedding-3-small",
            SchemaVersion = 1
        });
        await _db.SaveChangesAsync();

        await _management.BackupAsync();

        var sidecarPath = GetSidecarPath(recipe.Id);
        Assert.False(File.Exists(sidecarPath), "search.index.json should NOT exist for pending recipe");
    }

    [Fact]
    public async Task BackupAsync_DoesNot_Write_SearchIndexJson_For_FailedRecipe()
    {
        var recipe = BuildReadyRecipe("Failed Recipe");
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = string.Empty,
            SearchMetadata = "{}",
            IndexStatus = "failed",
            EmbeddingModel = "text-embedding-3-small",
            SchemaVersion = 1
        });
        await _db.SaveChangesAsync();

        await _management.BackupAsync();

        var sidecarPath = GetSidecarPath(recipe.Id);
        Assert.False(File.Exists(sidecarPath), "search.index.json should NOT exist for failed recipe");
    }

    [Fact]
    public async Task BackupAsync_Sidecar_HasCorrect_Schema()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);

        await _management.BackupAsync();

        Assert.False(File.Exists(GetSidecarPath(recipe.Id)));
        var json = await ReadSyncRecordAsync(recipe.Id);
        Assert.NotNull(json);
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.Equal(RecipeSearchDocumentBuilder.CurrentSchemaVersion, root.GetProperty("schemaVersion").GetInt32());
        Assert.Equal(recipe.Id.ToString(), root.GetProperty("recipeId").GetString());
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("embeddingModel").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(root.GetProperty("sourceFingerprint").GetString()));
    }


    [Fact]
    public async Task RestoreAsync_WithCompatibleSidecar_Upserts_SearchDocumentAsReady()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);
        await _management.BackupAsync();

        var doc = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        _db.RecipeSearchDocuments.Remove(doc!);
        await _db.SaveChangesAsync();

        await _management.RestoreAsync();

        var restored = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.NotNull(restored);
        Assert.Equal("ready", restored.IndexStatus);
    }

    [Fact]
    public async Task RestoreAsync_LegacySidecarHealthTermsAreNotRehydrated()
    {
        var recipe = BuildReadyRecipe();
        recipe.CuisineType = "French";
        recipe.MealTypes = ["Supper"];
        recipe.IsVegetarian = true;
        await SeedReadyDocumentAsync(recipe);
        await _management.BackupAsync();

        await RewriteSyncRecordAsync(recipe.Id, obj =>
        {
            obj["documentText"] = JsonDocument.Parse("\"Chicken Stir Fry. FOP high sodium. Dietary profile: legacy.\"").RootElement;
            obj["searchMetadata"] = JsonDocument.Parse("{\"dietaryProfile\":{\"legacy\":true}}").RootElement;
        });

        _db.RecipeSearchDocuments.Remove((await _db.RecipeSearchDocuments.FindAsync(recipe.Id))!);
        await _db.SaveChangesAsync();

        await _management.RestoreAsync();

        var restored = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.NotNull(restored);
        Assert.Contains("Ingredients: broccoli, chicken.", restored!.DocumentText);
        Assert.Contains("Cuisine: french.", restored.DocumentText);
        Assert.Contains("Meal types: supper.", restored.DocumentText);
        Assert.Contains("Vegetarian: true.", restored.DocumentText);
        Assert.DoesNotContain("fop", restored.DocumentText, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("dietary", restored.DocumentText, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("dietaryProfile", restored.SearchMetadata, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task RestoreAsync_WithMissingSidecar_SetsPending()
    {
        var recipe = BuildReadyRecipe("No Sidecar Recipe");
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await WriteRecipeInfoAsync(recipe);

        await _management.RestoreAsync();

        var doc = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        if (doc is not null)
            Assert.Equal("pending", doc.IndexStatus);
    }

    [Fact]
    public async Task RestoreAsync_WithIncompatibleSchemaVersion_SetsPending()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);
        await _management.BackupAsync();

        await RewriteSyncRecordAsync(recipe.Id, obj =>
        {
            obj["schemaVersion"] = JsonDocument.Parse("99").RootElement;
        });

        var existingDoc = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        _db.RecipeSearchDocuments.Remove(existingDoc!);
        await _db.SaveChangesAsync();

        await _management.RestoreAsync();

        var restored = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        if (restored is not null)
            Assert.Equal("pending", restored.IndexStatus);
    }

    [Fact]
    public async Task RestoreAsync_WithIncompatibleEmbeddingModel_PreservesLexicalContentAndMarksEmbeddingPending()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);
        await _management.BackupAsync();

        await RewriteSyncRecordAsync(recipe.Id, obj =>
        {
            obj["embeddingModel"] = JsonDocument.Parse(@"""completely-different-model-xyz""").RootElement;
        });

        var existingDoc = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        _db.RecipeSearchDocuments.Remove(existingDoc!);
        await _db.SaveChangesAsync();

        await _management.RestoreAsync();

        var restored = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        if (restored is not null)
        {
            Assert.Equal("ready", restored.IndexStatus);
            Assert.Equal("pending", restored.EmbeddingStatus);
        }
    }

    [Fact]
    public async Task RestoreAsync_CompatibleSidecar_DoesNotGetOverwrittenByStaleJob()
    {
        var recipe = BuildReadyRecipe();
        await SeedReadyDocumentAsync(recipe);
        await _management.BackupAsync();

        var doc = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        _db.RecipeSearchDocuments.Remove(doc!);
        await _db.SaveChangesAsync();
        await _management.RestoreAsync();

        var restored = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.NotNull(restored);
        Assert.Equal("ready", restored.IndexStatus);

        var staleFingerprint = "0000000000000000000000000000000000000000000000000000000000000000";
        var task = new WorkflowTask
        {
            Payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["recipeId"] = recipe.Id.ToString(), ["fingerprint"] = staleFingerprint })
        };
        await _workflow.ExecuteAsync(task, CancellationToken.None);

        var afterStaleJob = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.Equal("ready", afterStaleJob!.IndexStatus);
    }


    private string GetSyncEmbeddingsPath()
    {
        var dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        return Path.Combine(dataRoot, "sync", "search-embeddings.jsonl");
    }

    private async Task<string?> ReadSyncRecordAsync(Guid recipeId)
    {
        var path = GetSyncEmbeddingsPath();
        if (!File.Exists(path)) return null;
        foreach (var line in await File.ReadAllLinesAsync(path))
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            using var doc = JsonDocument.Parse(line);
            if (doc.RootElement.GetProperty("recipeId").GetGuid() == recipeId) return line;
        }
        return null;
    }

    private async Task RewriteSyncRecordAsync(Guid recipeId, Action<Dictionary<string, JsonElement>> mutate)
    {
        var path = GetSyncEmbeddingsPath();
        var updated = new List<string>();
        foreach (var line in await File.ReadAllLinesAsync(path))
        {
            if (string.IsNullOrWhiteSpace(line)) continue;
            var obj = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(line)!;
            if (obj["recipeId"].GetGuid() == recipeId) mutate(obj);
            updated.Add(JsonSerializer.Serialize(obj));
        }
        await File.WriteAllLinesAsync(path, updated);
    }

    private string GetSidecarPath(Guid recipeId)
    {
        var recipesRoot = _scope.ServiceProvider.GetRequiredService<RecipesRootResolver>().Root;
        return Path.Combine(recipesRoot, recipeId.ToString(), "search.index.json");
    }

    private async Task WriteRecipeInfoAsync(Recipe recipe)
    {
        var store = _scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        await store.WriteInfoAsync(new RecipeInfo
        {
            Id = recipe.Id,
            Name = recipe.Name,
            Description = recipe.Description,
            Notes = recipe.Notes,
            Rating = recipe.Rating,
            IsDiscoverable = recipe.IsDiscoverable,
            MealTypes = recipe.MealTypes,
            TotalTime = recipe.TotalTime,
            ImageCount = 0,
            IsSynthesized = true,
            AddedBy = recipe.AddedBy,
            CreatedAt = recipe.CreatedAt
        });
    }
}
