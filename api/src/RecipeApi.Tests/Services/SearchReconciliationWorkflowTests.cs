using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class SearchReconciliationWorkflowTests : IAsyncLifetime
{
    private readonly RecordingOrchestrator _orchestrator = new();
    private TestWebApplicationFactory _factory = null!;
    private AsyncServiceScope _scope;
    private RecipeDbContext _db = null!;
    private SearchReconciliationWorkflow _workflow = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateAsyncScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _workflow = ActivatorUtilities.CreateInstance<SearchReconciliationWorkflow>(_scope.ServiceProvider, _orchestrator);
    }

    public async Task DisposeAsync()
    {
        await _scope.DisposeAsync();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task ExecuteAsync_PublishesMissingSidecarAndQueuesOneCurrentFingerprint()
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Reconcile me", Focuses = [] };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _workflow.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None);

        var sidecar = await _db.RecipeSearchDocuments.FindAsync(recipe.Id);
        Assert.NotNull(sidecar);
        Assert.Equal("ready", sidecar!.IndexStatus);
        Assert.Equal("pending", sidecar.EmbeddingStatus);
        var queued = Assert.Single(await _db.AiBatchJobItems.ToListAsync());
        Assert.Equal(recipe.Id, queued.RecipeId);
        Assert.False(string.IsNullOrWhiteSpace(queued.SourceFingerprint));
        Assert.Empty(_orchestrator.Calls);
    }

    [Fact]
    public async Task ExecuteAsync_DoesNotQueueWhenAnEquivalentIndexWorkflowIsActive()
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Already indexing" };
        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        _db.Recipes.Add(recipe);
        _db.WorkflowInstances.Add(new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "index-recipe-search",
            Status = WorkflowStatus.Pending,
            Parameters = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
            {
                ["recipeId"] = recipe.Id.ToString(),
                ["fingerprint"] = fingerprint
            })
        });
        await _db.SaveChangesAsync();

        await _workflow.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None);

        Assert.Empty(_orchestrator.Calls);
        Assert.Empty(await _db.AiBatchJobItems.ToListAsync());
    }

    [Theory]
    [InlineData("{\"force\":true}")]
    [InlineData("{\"force\":\"true\"}")]
    public async Task ExecuteAsync_WithForceTrue_RequeuesReadySidecarsWhileDeduplicatingActiveJobs(string payload)
    {
        var builder = new RecipeSearchDocumentBuilder();

        var readyRecipe = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Ready recipe", Focuses = [] };
        var readyContent = builder.Build(readyRecipe);
        var readyFingerprint = SearchFingerprintService.ComputeSourceFingerprint(readyRecipe, readyContent);
        _db.Recipes.Add(readyRecipe);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = readyRecipe.Id,
            DocumentText = readyContent.DocumentText,
            SearchMetadata = readyContent.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            SourceFingerprint = readyFingerprint,
            SchemaVersion = readyContent.SchemaVersion
        });

        var activeRecipe = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Active job recipe", Focuses = [] };
        var activeContent = builder.Build(activeRecipe);
        var activeFingerprint = SearchFingerprintService.ComputeSourceFingerprint(activeRecipe, activeContent);
        _db.Recipes.Add(activeRecipe);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = activeRecipe.Id,
            DocumentText = activeContent.DocumentText,
            SearchMetadata = activeContent.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "ready",
            SourceFingerprint = activeFingerprint,
            SchemaVersion = activeContent.SchemaVersion
        });
        _db.WorkflowInstances.Add(new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "index-recipe-search",
            Status = WorkflowStatus.Processing,
            Parameters = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
            {
                ["recipeId"] = activeRecipe.Id.ToString(),
                ["fingerprint"] = activeFingerprint
            })
        });
        await _db.SaveChangesAsync();

        await _workflow.ExecuteAsync(new WorkflowTask { Payload = payload }, CancellationToken.None);

        Assert.Equal(readyRecipe.Id, Assert.Single(await _db.AiBatchJobItems.ToListAsync()).RecipeId);
        Assert.Empty(_orchestrator.Calls);
        var readyDoc = await _db.RecipeSearchDocuments.FindAsync(readyRecipe.Id);
        Assert.Equal("ready", readyDoc!.IndexStatus);
        Assert.Equal("pending", readyDoc.EmbeddingStatus);
    }

    [Fact]
    public async Task ExecuteAsync_WithForceTrue_PropagatesForceToContinuationBatch()
    {
        var builder = new RecipeSearchDocumentBuilder();
        for (var i = 0; i < 50; i++)
        {
            var recipe = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = $"Recipe {i}" };
            var content = builder.Build(recipe);
            var fp = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
            _db.Recipes.Add(recipe);
            _db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                SourceFingerprint = fp,
                SchemaVersion = content.SchemaVersion
            });
        }
        await _db.SaveChangesAsync();

        await _workflow.ExecuteAsync(new WorkflowTask { Payload = "{\"force\":true}" }, CancellationToken.None);

        var continuation = Assert.Single(_orchestrator.Calls, c => c.WorkflowId == "search-reconciliation");
        Assert.Equal("true", continuation.Parameters["force"]);
        Assert.True(continuation.Parameters.ContainsKey("cursor"));
    }

    private sealed class RecordingOrchestrator : IWorkflowOrchestrator
    {
        public Task<WorkflowInstance> TriggerImportAsync(Guid instanceId, Guid recipeId,
            string workflowId, Dictionary<string, string> parameters) => throw new NotSupportedException();

        public Task<WorkflowInstance> TriggerReportAsync(Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters)
            => throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeUrlCaptureAsync(Guid instanceId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeRecipeFollowupAsync(Guid instanceId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public List<(string WorkflowId, Dictionary<string, string> Parameters)> Calls { get; } = [];
        public Task<WorkflowInstance> TriggerAsync(string workflowId, Dictionary<string, string> parameters, DateTimeOffset? scheduledAt = null)
        {
            Calls.Add((workflowId, parameters));
            return Task.FromResult(new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = workflowId });
        }
        public Task<WorkflowDefinition> GetDefinitionAsync(string workflowId) => throw new NotSupportedException();
    }
}
