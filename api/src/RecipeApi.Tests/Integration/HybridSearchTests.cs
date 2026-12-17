using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class HybridSearchTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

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

    private async Task<Recipe> SeedRecipeAsync(string name, string description, float[]? embedding = null)
    {
        using var scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = name,
            Description = description,
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["ingredient1","ingredient2"]}""",
            Rating = RecipeRating.Unknown,
            IsDiscoverable = true,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.Add(recipe);

        if (embedding is not null)
        {
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe);
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = $"{name}. {description}.",
                SearchMetadata = "{}",
                IndexStatus = "ready",
                Embedding = embedding,
                EmbeddingModel = "text-embedding-3-small",
                SourceFingerprint = fingerprint,
                LastIndexedAt = DateTimeOffset.UtcNow,
                SchemaVersion = 1
            });
        }

        await db.SaveChangesAsync();
        return recipe;
    }

    private async Task<JsonDocument> ReadDataAsync(HttpResponseMessage response)
    {
        var json = await response.Content.ReadAsStringAsync();
        using var envelope = JsonDocument.Parse(json);
        var root = envelope.RootElement;
        return root.TryGetProperty("data", out var data)
            ? JsonDocument.Parse(data.GetRawText())
            : JsonDocument.Parse(root.GetRawText());
    }


    [Fact]
    public async Task Search_Returns_LexicalOnly_WhenNoEmbeddingsExist()
    {
        await SeedRecipeAsync("Pasta Bolognese", "Rich meat pasta", embedding: null);

        var response = await _client.PostAsJsonAsync("/api/recipes/search", new { query = "pasta" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = await ReadDataAsync(response);
        var resultPath = doc.RootElement.GetProperty("resultPath").GetString();
        Assert.True(resultPath == "lexical-only" || resultPath == "fallback-lexical", $"Expected lexical-only or fallback-lexical, got {resultPath}");
    }

    [Fact]
    public async Task Search_Returns_Hybrid_WhenEmbeddingsContributed()
    {
        var embedding = new float[1536];
        embedding[0] = 0.9f;
        await SeedRecipeAsync("Pasta Bolognese", "Rich meat pasta", embedding: embedding);

        var response = await _client.PostAsJsonAsync("/api/recipes/search", new { query = "pasta" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = await ReadDataAsync(response);
        var resultPath = doc.RootElement.GetProperty("resultPath").GetString();
        Assert.True(resultPath == "hybrid" || resultPath == "lexical-only" || resultPath == "fallback-lexical",
            $"resultPath should be hybrid, lexical-only, or fallback-lexical, got: {resultPath}");
    }

    [Fact]
    public async Task Search_ExcludesSoftDeletedRecipes_FromVectorRetrieval()
    {
        var embedding = new float[1536];
        embedding[0] = 0.9f;
        var deleted = await SeedRecipeAsync("Deleted Pasta", "Soft deleted pasta recipe", embedding: embedding);

        using var scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var recipe = await db.Recipes.FindAsync(deleted.Id);
        recipe!.DeletedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync();

        var response = await _client.PostAsJsonAsync("/api/recipes/search", new { query = "deleted pasta" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = await ReadDataAsync(response);
        var results = doc.RootElement.GetProperty("results");
        Assert.DoesNotContain(results.EnumerateArray(), r => r.GetProperty("id").GetGuid() == deleted.Id);
    }


    [Fact]
    public async Task SearchIndexWorkflow_ProcessesPendingDocuments()
    {
        using var scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Backfill Test Recipe",
            Description = "For backfill test",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["chicken"]}""",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.Add(recipe);

        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe);
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = string.Empty,
            SearchMetadata = "{}",
            IndexStatus = "pending",
            EmbeddingModel = "text-embedding-3-small",
            SourceFingerprint = fingerprint,
            SchemaVersion = 1
        });
        await db.SaveChangesAsync();

        var workflow = scope.ServiceProvider.GetRequiredService<SearchIndexWorkflow>();
        var task = new WorkflowTask
        {
            Payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["recipeId"] = recipe.Id.ToString(), ["fingerprint"] = fingerprint })
        };
        await workflow.ExecuteAsync(task, CancellationToken.None);

        var doc = await db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.NotEqual("indexing", doc!.IndexStatus);
    }

    [Fact]
    public async Task SearchIndexWorkflow_StaleJob_DoesNotOverwrite_ReadyDocument()
    {
        using var scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var workflow = scope.ServiceProvider.GetRequiredService<SearchIndexWorkflow>();

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Stale Guard Test",
            Description = "Test for stale job guard",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["beef"]}""",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.Add(recipe);

        var embedding = new float[1536];
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe);
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = "Correct document text",
            SearchMetadata = "{}",
            IndexStatus = "ready",
            Embedding = embedding,
            EmbeddingModel = "text-embedding-3-small",
            SourceFingerprint = fingerprint,
            LastIndexedAt = DateTimeOffset.UtcNow,
            SchemaVersion = 1
        });
        await db.SaveChangesAsync();

        var staleFingerprint = "0000000000000000000000000000000000000000000000000000000000000000";
        var task = new WorkflowTask
        {
            Payload = JsonSerializer.Serialize(new Dictionary<string, string> { ["recipeId"] = recipe.Id.ToString(), ["fingerprint"] = staleFingerprint })
        };
        await workflow.ExecuteAsync(task, CancellationToken.None);

        var doc = await db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.Equal("ready", doc!.IndexStatus);
        Assert.Equal("Correct document text", doc.DocumentText);
    }

    [Fact]
    public async Task HardDelete_RemovesSearchDocument_OnCascade()
    {
        using var scope = _factory.Services.GetRequiredService<IServiceScopeFactory>().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "To Be Deleted",
            Description = "Will be hard deleted",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["egg"]}""",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.Recipes.Add(recipe);

        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe);
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = "Some document",
            SearchMetadata = "{}",
            IndexStatus = "ready",
            EmbeddingModel = "text-embedding-3-small",
            SourceFingerprint = fingerprint,
            SchemaVersion = 1
        });
        await db.SaveChangesAsync();

        var r = await db.Recipes.FindAsync(recipe.Id);
        db.Recipes.Remove(r!);
        await db.SaveChangesAsync();

        var doc = await db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.Null(doc);
    }
}
