using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Management;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class CorpusRebuildPostgresTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;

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
    public async Task ExecuteBatchAsync_RebuildMode_DiscoversDiskStubsFastPathsV3AndIgnoresNonGuidFolders()
    {
        using var scope = _factory.Services.CreateScope();
        var sp = scope.ServiceProvider;
        var db = sp.GetRequiredService<RecipeDbContext>();
        var rootResolver = sp.GetRequiredService<RecipesRootResolver>();
        var recipeStore = sp.GetRequiredService<IRecipeStore>();
        var orchestrator = sp.GetRequiredService<IWorkflowOrchestrator>();
        var service = sp.GetRequiredService<RecipeCorpusRebuildService>();

        Directory.CreateDirectory(Path.Combine(rootResolver.Root, ".recovery-generations", "abc"));

        var v3FastId = Guid.Parse("55555555-5555-4555-8555-555555555555");
        await recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = v3FastId,
            Name = "Fast Path V3",
            Notes = "Keep me",
            IsDiscoverable = true,
            IsReady = true,
            ImageCount = 1
        });
        await recipeStore.WriteRecipeJsonAsync(v3FastId, """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "inLanguage": "en",
              "name": "Fast Path V3",
              "recipeYield": "4 portions",
              "recipeIngredient": ["1 cup rice"],
              "supply": [
                {
                  "@type": "HowToSupply",
                  "identifier": "supply-01-rice",
                  "name": "Rice",
                  "requiredQuantity": {
                    "@type": "QuantitativeValue",
                    "value": 1,
                    "unitText": "cup",
                    "additionalProperty": [
                      { "@type": "PropertyValue", "name": "numerator", "value": 1 },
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
                  "name": "Cook",
                  "itemListElement": [
                    {
                      "@type": "HowToStep",
                      "identifier": "step-01-01",
                      "position": 1,
                      "text": "Cook 1 cup rice.",
                      "itemListElement": []
                    }
                  ]
                }
              ]
            }
            """);

        var bareOriginalId = Guid.Parse("66666666-6666-4666-8666-666666666666");
        var bareOrigDir = Path.Combine(rootResolver.Root, bareOriginalId.ToString(), "original");
        Directory.CreateDirectory(bareOrigDir);
        await File.WriteAllTextAsync(Path.Combine(bareOrigDir, "0.jpg"), "img0");
        await File.WriteAllTextAsync(Path.Combine(bareOrigDir, "1.jpg"), "img1");

        var result = await service.ExecuteBatchAsync(
            new CorpusRebuildBatchOptions(Mode: "rebuild", Force: false, RegenerateHero: false, IncludeSynthesized: true, SyncToDisk: false, Cursor: null, BatchSize: 15),
            orchestrator,
            CancellationToken.None);

        Assert.Equal(2, result.TotalDiscovered);
        Assert.Equal(1, result.AlreadyCurrent);
        Assert.Equal(1, result.Queued);

        var fastRow = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == v3FastId);
        Assert.Equal(3, fastRow.ContentSchemaVersion);
        Assert.True(fastRow.IsReady);
        Assert.Equal("Keep me", fastRow.Notes);

        var stubRow = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == bareOriginalId);
        Assert.False(stubRow.IsSynthesized);
        Assert.True(stubRow.IsDiscoverable);
        Assert.Equal(2, stubRow.ImageCount);
        Assert.True(await recipeStore.InfoExistsAsync(bareOriginalId));

        var queued = await db.WorkflowInstances.AsNoTracking().Where(x => x.WorkflowId == "recipe-rebuild").ToListAsync();
        Assert.Single(queued);
        Assert.Contains(bareOriginalId.ToString(), queued[0].Parameters, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task GetStatusAsync_ProjectsCountsAndFailures()
    {
        using var scope = _factory.Services.CreateScope();
        var sp = scope.ServiceProvider;
        var db = sp.GetRequiredService<RecipeDbContext>();
        var service = sp.GetRequiredService<RecipeCorpusRebuildService>();

        var v3Id = Guid.NewGuid();
        var v2Id = Guid.NewGuid();
        var failedId = Guid.NewGuid();
        db.Recipes.AddRange(
            new Recipe { Id = v3Id, Name = "V3", ContentSchemaVersion = 3, IsReady = true },
            new Recipe { Id = v2Id, Name = "V3 Two", ContentSchemaVersion = 3, IsReady = true },
            new Recipe { Id = failedId, Name = "Failed", ContentSchemaVersion = 3, IsReady = false });

        var activeInstance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-rebuild",
            Parameters = JsonSerializer.Serialize(new { recipeId = v2Id }),
            Status = WorkflowStatus.Pending,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        var failedInstance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-rebuild",
            Parameters = JsonSerializer.Serialize(new { recipeId = failedId }),
            Status = WorkflowStatus.Failed,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        db.WorkflowInstances.AddRange(activeInstance, failedInstance);
        db.WorkflowTasks.Add(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = failedInstance.Id,
            TaskName = "extract_recipe",
            ProcessorName = "ExtractRecipe",
            Status = RecipeApi.Models.TaskStatus.Failed,
            ErrorMessage = "Gemini timeout"
        });
        await db.SaveChangesAsync();

        var status = await service.GetStatusAsync(CancellationToken.None);
        Assert.Equal(3, status.Total);
        Assert.Equal(3, status.V3Count);
        Assert.Equal(1, status.InProgress);
        Assert.Equal(1, status.Failed);
        Assert.Single(status.FailedRecipeIds);
        Assert.Equal(failedId, status.FailedRecipeIds[0].RecipeId);
        Assert.Equal("Gemini timeout", status.FailedRecipeIds[0].Error);
    }

    [Fact]
    public async Task ManagementEndpoints_TriggerValidationAndStatusWorkAndBlockDemoMode()
    {
        using var client = _factory.CreateAuthenticatedClient();

        var badMode = await client.PostAsJsonAsync("/api/management/recipes/rebuild", new { mode = "invalid" });
        Assert.Equal(HttpStatusCode.BadRequest, badMode.StatusCode);

        var retiredMode = await client.PostAsJsonAsync("/api/management/recipes/rebuild", new { mode = "upgrade" });
        Assert.Equal(HttpStatusCode.BadRequest, retiredMode.StatusCode);

        var badBatch = await client.PostAsJsonAsync("/api/management/recipes/rebuild", new { mode = "rebuild", batchSize = 500 });
        Assert.Equal(HttpStatusCode.BadRequest, badBatch.StatusCode);

        var accepted = await client.PostAsJsonAsync("/api/management/recipes/rebuild", new { mode = "rebuild", batchSize = 10 });
        Assert.Equal(HttpStatusCode.Accepted, accepted.StatusCode);
        var acceptedJson = await accepted.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(Guid.TryParse(acceptedJson.GetProperty("taskId").GetString(), out _));

        var statusResp = await client.GetAsync("/api/management/recipes/rebuild/status");
        Assert.Equal(HttpStatusCode.OK, statusResp.StatusCode);
        var statusJson = await statusResp.Content.ReadFromJsonAsync<JsonElement>();
        Assert.True(statusJson.TryGetProperty("total", out _));
        Assert.True(statusJson.TryGetProperty("v3Count", out _));
        Assert.False(statusJson.TryGetProperty("v2Remaining", out _));
        Assert.True(statusJson.TryGetProperty("inProgress", out _));
        Assert.True(statusJson.TryGetProperty("failed", out _));
        Assert.True(statusJson.TryGetProperty("failedRecipeIds", out _));

        await using var demoFactory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["DEMO_MODE"] = "true"
        });
        using var demoClient = demoFactory.CreateAuthenticatedClient();
        var demoResp = await demoClient.PostAsJsonAsync("/api/management/recipes/rebuild", new { mode = "rebuild" });
        Assert.Equal(HttpStatusCode.Forbidden, demoResp.StatusCode);

        using var demoScope = demoFactory.Services.CreateScope();
        var demoOptions = demoScope.ServiceProvider.GetRequiredService<DemoModeOptions>();
        var rebuildService = demoScope.ServiceProvider.GetRequiredService<RecipeCorpusRebuildService>();
        var orchestrator = demoScope.ServiceProvider.GetRequiredService<IWorkflowOrchestrator>();
        var coordinator = new CorpusRebuildCoordinatorProcessor(demoOptions, rebuildService, orchestrator);
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            coordinator.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None));
    }
}
