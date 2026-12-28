using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Management;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai.Batch;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class RecipeEnrichmentTests : IAsyncLifetime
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

    [Fact]
    public async Task EnrichRecipes_Corpus_QueuesEachMissingScopeOnceWithoutVegetarianWorkflow()
    {
        Guid missingMetaId = Guid.NewGuid();
        Guid missingVegId = Guid.NewGuid();
        Guid missingFocusId = Guid.NewGuid();
        Guid missingHeroId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new Recipe { Id = missingMetaId, IsReady = true, Name = "Missing Meta", CuisineType = null, MealTypes = null, IsVegetarian = false, Focuses = ["beef"], HeroSource = "ai" },
                new Recipe { Id = missingVegId, IsReady = true, Name = "Missing Veg", CuisineType = "French", MealTypes = ["Supper"], IsVegetarian = null, Focuses = ["fish"], HeroSource = "ai" },
                new Recipe { Id = missingFocusId, IsReady = true, Name = "Missing Focus", CuisineType = "Italian", MealTypes = ["Supper"], IsVegetarian = false, Focuses = null, HeroSource = "ai" },
                new Recipe { Id = missingHeroId, IsReady = true, Name = "Missing Hero", CuisineType = "Thai", MealTypes = ["Supper"], IsVegetarian = true, Focuses = [], HeroSource = "none" });
            await db.SaveChangesAsync();
        }

        var response = await _client.PostAsJsonAsync("/api/management/recipes/enrich", new { });
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = doc.RootElement;
        Assert.Equal(4, root.GetProperty("queuedCount").GetInt32());
        Assert.Equal(2, root.GetProperty("categorizeQueued").GetInt32());
        Assert.Equal(1, root.GetProperty("focusesQueued").GetInt32());
        Assert.Equal(1, root.GetProperty("heroQueued").GetInt32());

        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("categorize-recipe",
                It.Is<Dictionary<string, string>>(p => p["recipeId"] == missingMetaId.ToString() && p[CapturePace.ExecutionTierParameter] == CapturePace.Economy),
                null),
            Times.Once);
        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("categorize-recipe",
                It.Is<Dictionary<string, string>>(p => p["recipeId"] == missingVegId.ToString() && p[CapturePace.ExecutionTierParameter] == CapturePace.Economy),
                null),
            Times.Once);
        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("classify-recipe-vegetarian", It.IsAny<Dictionary<string, string>>(), null),
            Times.Never);
        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("recipe-hero-regeneration",
                It.Is<Dictionary<string, string>>(p => p["recipeId"] == missingHeroId.ToString() && p[CapturePace.ExecutionTierParameter] == CapturePace.Economy),
                null),
            Times.Once);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var focusItems = await db.AiBatchJobItems.AsNoTracking()
                .Include(x => x.BatchJob)
                .Where(x => x.BatchJob.JobKind == AiBatchJobKind.FocusClassification)
                .ToListAsync();
            var item = Assert.Single(focusItems);
            Assert.Equal(missingFocusId, item.RecipeId);
        }

        var duplicateResponse = await _client.PostAsJsonAsync("/api/management/recipes/enrich", new { scopes = new[] { "focuses" } });
        Assert.Equal(HttpStatusCode.Accepted, duplicateResponse.StatusCode);
        using var dupDoc = JsonDocument.Parse(await duplicateResponse.Content.ReadAsStringAsync());
        Assert.Equal(0, dupDoc.RootElement.GetProperty("focusesQueued").GetInt32());
    }

    [Fact]
    public async Task EnrichRecipes_SingleRecipeWithFocusesScope_QueuesOnlyThatRecipeAndScope()
    {
        Guid targetId = Guid.NewGuid();
        Guid otherId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new Recipe { Id = targetId, IsReady = true, Name = "Target", CuisineType = null, MealTypes = null, IsVegetarian = null, Focuses = null, HeroSource = "none" },
                new Recipe { Id = otherId, IsReady = true, Name = "Other", CuisineType = null, MealTypes = null, IsVegetarian = null, Focuses = null, HeroSource = "none" });
            await db.SaveChangesAsync();
        }

        var response = await _client.PostAsJsonAsync("/api/management/recipes/enrich", new
        {
            recipeId = targetId,
            scopes = new[] { "focuses" }
        });
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(1, doc.RootElement.GetProperty("queuedCount").GetInt32());
        Assert.Equal(0, doc.RootElement.GetProperty("categorizeQueued").GetInt32());
        Assert.Equal(1, doc.RootElement.GetProperty("focusesQueued").GetInt32());
        Assert.Equal(0, doc.RootElement.GetProperty("heroQueued").GetInt32());

        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync(It.IsAny<string>(), It.IsAny<Dictionary<string, string>>(), null),
            Times.Never);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var item = Assert.Single(await db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob).ToListAsync());
            Assert.Equal(targetId, item.RecipeId);
            Assert.Equal(AiBatchJobKind.FocusClassification, item.BatchJob.JobKind);
        }
    }

    [Fact]
    public async Task FillUnfinished_DelegatesToUnifiedEnrichmentService()
    {
        Guid recipeId = Guid.NewGuid();
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                IsReady = true,
                Name = "Needs Everything",
                CuisineType = null,
                MealTypes = null,
                IsVegetarian = null,
                Focuses = null,
                HeroSource = "none"
            });
            await db.SaveChangesAsync();
        }

        var response = await _client.PostAsync("/api/settings/ai-status/fill-unfinished", null);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(1, doc.RootElement.GetProperty("data").GetProperty("queuedCount").GetInt32());

        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("categorize-recipe",
                It.Is<Dictionary<string, string>>(p => p["recipeId"] == recipeId.ToString()),
                null),
            Times.Once);
        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("recipe-hero-regeneration",
                It.Is<Dictionary<string, string>>(p => p["recipeId"] == recipeId.ToString()),
                null),
            Times.Once);
        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync("classify-recipe-vegetarian", It.IsAny<Dictionary<string, string>>(), null),
            Times.Never);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var item = Assert.Single(await db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob).ToListAsync());
            Assert.Equal(recipeId, item.RecipeId);
            Assert.Equal(AiBatchJobKind.FocusClassification, item.BatchJob.JobKind);
        }
    }

    [Fact]
    public async Task EnrichRecipes_InvalidScopeReturns400_AndMissingRecipeReturns404()
    {
        var invalidScope = await _client.PostAsJsonAsync("/api/management/recipes/enrich", new { scopes = new[] { "unknown" } });
        Assert.Equal(HttpStatusCode.BadRequest, invalidScope.StatusCode);

        var missingRecipe = await _client.PostAsJsonAsync("/api/management/recipes/enrich", new { recipeId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.NotFound, missingRecipe.StatusCode);

        _factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync(It.IsAny<string>(), It.IsAny<Dictionary<string, string>>(), null),
            Times.Never);
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Empty(await db.AiBatchJobItems.AsNoTracking().ToListAsync());
        }
    }

    [Fact]
    public async Task EnrichRecipes_DemoMode_EnqueuesZeroJobs()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["DEMO_MODE"] = "true" });
        using var client = factory.CreateClient();

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new Recipe
            {
                Id = Guid.NewGuid(),
                IsReady = true,
                Name = "Needs Enrichment",
                CuisineType = null,
                MealTypes = null,
                IsVegetarian = null,
                Focuses = null,
                HeroSource = "none"
            });
            await db.SaveChangesAsync();
        }

        var response = await client.PostAsJsonAsync("/api/management/recipes/enrich", new { });
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(0, doc.RootElement.GetProperty("queuedCount").GetInt32());

        factory.WorkflowOrchestratorMock.Verify(
            o => o.TriggerAsync(It.IsAny<string>(), It.IsAny<Dictionary<string, string>>(), null),
            Times.Never);
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Empty(await db.AiBatchJobItems.AsNoTracking().ToListAsync());
        }
    }

    [Fact]
    public async Task EnrichAsync_InactiveAi_EnqueuesZeroJobs()
    {
        await using var host = await AiBatchTestHost.CreateAsync(
            configure: services =>
            {
                var capability = new Mock<IAiCapabilityService>();
                capability.SetupGet(x => x.IsActive).Returns(false);
                services.AddSingleton(capability.Object);
            },
            demo: false);

        await host.QueryAsync(async db =>
        {
            db.Recipes.Add(new Recipe
            {
                Id = Guid.NewGuid(),
                IsReady = true,
                Name = "Inactive AI Recipe",
                CuisineType = null,
                MealTypes = null,
                IsVegetarian = null,
                Focuses = null,
                HeroSource = "none"
            });
            return await db.SaveChangesAsync();
        });

        var outcome = await host.InScopeAsync(sp => sp.GetRequiredService<RecipeEnrichmentService>()
            .EnrichAsync(new RecipeEnrichmentRequest(), CancellationToken.None));

        Assert.Equal(RecipeEnrichmentStatus.Accepted, outcome.Status);
        Assert.Equal(0, outcome.QueuedCount);
        Assert.Empty(await host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking().ToListAsync()));
    }
}
