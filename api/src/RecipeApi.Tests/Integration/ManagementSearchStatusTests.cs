using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class ManagementSearchStatusTests : IAsyncLifetime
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
    public async Task GetSearchStatus_ReturnsMissingFocusesAndOpenBatchJobCounts()
    {
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var now = DateTimeOffset.UtcNow;

            var missingFocusReadyA = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Missing Focus A", Focuses = null };
            var missingFocusReadyB = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Missing Focus B", Focuses = null };
            var classifiedReady = new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Classified Fish", Focuses = ["fish"] };
            var unreadyMissingFocus = new Recipe { Id = Guid.NewGuid(), IsReady = false, Name = "Draft Soup", Focuses = null };
            var deletedMissingFocus = new Recipe { Id = Guid.NewGuid(), IsReady = true, DeletedAt = now, Name = "Deleted Stew", Focuses = null };

            db.Recipes.AddRange(missingFocusReadyA, missingFocusReadyB, classifiedReady, unreadyMissingFocus, deletedMissingFocus);
            db.RecipeSearchDocuments.AddRange(
                new RecipeSearchDocument { RecipeId = missingFocusReadyA.Id, IndexStatus = "ready", EmbeddingStatus = "ready", DocumentText = "a", SearchMetadata = "{}" },
                new RecipeSearchDocument { RecipeId = classifiedReady.Id, IndexStatus = "ready", EmbeddingStatus = "failed", DocumentText = "c", SearchMetadata = "{}" });

            var embeddingsJob = new AiBatchJob
            {
                Id = Guid.NewGuid(),
                JobKind = AiBatchJobKind.Embeddings,
                CoalescingProfile = AiBatchCoalescingProfile.Bulk,
                ModelId = "gemini-embedding-001",
                Status = AiBatchJobStatus.Collecting,
                FlushAfterUtc = now.AddMinutes(10),
                CreatedAt = now,
                UpdatedAt = now
            };
            var focusJob = new AiBatchJob
            {
                Id = Guid.NewGuid(),
                JobKind = AiBatchJobKind.FocusClassification,
                CoalescingProfile = AiBatchCoalescingProfile.Bulk,
                ModelId = "gemini-2.5-flash",
                Status = AiBatchJobStatus.Collecting,
                FlushAfterUtc = now.AddMinutes(10),
                CreatedAt = now,
                UpdatedAt = now
            };
            var heroJob = new AiBatchJob
            {
                Id = Guid.NewGuid(),
                JobKind = AiBatchJobKind.HeroImage,
                CoalescingProfile = AiBatchCoalescingProfile.DeferredCapture,
                ModelId = "imagen-3",
                Status = AiBatchJobStatus.Collecting,
                FlushAfterUtc = now.AddMinutes(10),
                CreatedAt = now,
                UpdatedAt = now
            };

            db.AiBatchJobs.AddRange(embeddingsJob, focusJob, heroJob);
            db.AiBatchJobItems.AddRange(
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = embeddingsJob.Id, RecipeId = missingFocusReadyA.Id, ItemKey = "emb-queued", Status = AiBatchItemStatus.Queued, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = embeddingsJob.Id, RecipeId = missingFocusReadyB.Id, ItemKey = "emb-submitted", Status = AiBatchItemStatus.Submitted, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = embeddingsJob.Id, RecipeId = classifiedReady.Id, ItemKey = "emb-succeeded", Status = AiBatchItemStatus.Succeeded, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = focusJob.Id, RecipeId = missingFocusReadyA.Id, ItemKey = "focus-queued", Status = AiBatchItemStatus.Queued, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = focusJob.Id, RecipeId = missingFocusReadyB.Id, ItemKey = "focus-failed", Status = AiBatchItemStatus.Failed, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = heroJob.Id, RecipeId = missingFocusReadyA.Id, ItemKey = "hero-queued", Status = AiBatchItemStatus.Queued, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = heroJob.Id, RecipeId = missingFocusReadyB.Id, ItemKey = "hero-submitted", Status = AiBatchItemStatus.Submitted, CreatedAt = now, UpdatedAt = now },
                new AiBatchJobItem { Id = Guid.NewGuid(), BatchJobId = heroJob.Id, RecipeId = classifiedReady.Id, ItemKey = "hero-superseded", Status = AiBatchItemStatus.Superseded, CreatedAt = now, UpdatedAt = now });

            db.WorkflowInstances.Add(new WorkflowInstance
            {
                Id = Guid.NewGuid(),
                WorkflowId = "search-reconciliation",
                Status = WorkflowStatus.Processing,
                Parameters = "{}"
            });
            await db.SaveChangesAsync();
        }

        var response = await _client.GetAsync("/api/management/search-status");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = doc.RootElement;
        Assert.Equal(3, root.GetProperty("totalReadyRecipes").GetInt32());
        Assert.Equal(2, root.GetProperty("searchableRecipes").GetInt32());
        Assert.Equal(1, root.GetProperty("enrichedRecipes").GetInt32());
        Assert.Equal(3, root.GetProperty("activeIndexingJobs").GetInt32());
        Assert.Equal(2, root.GetProperty("recipesMissingFocuses").GetInt32());
        Assert.False(root.GetProperty("demoMode").GetBoolean());

        var openBatchJobs = root.GetProperty("openBatchJobs");
        Assert.Equal(2, openBatchJobs.GetProperty("embeddings").GetInt32());
        Assert.Equal(1, openBatchJobs.GetProperty("focusClassification").GetInt32());
        Assert.Equal(2, openBatchJobs.GetProperty("heroImage").GetInt32());
    }

    [Fact]
    public async Task GetSearchStatus_ReturnsZerosWhenNoMissingFocusesOrOpenBatchItems()
    {
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.Add(new Recipe { Id = Guid.NewGuid(), IsReady = true, Name = "Classified Pasta", Focuses = ["pasta"] });
            await db.SaveChangesAsync();
        }

        var response = await _client.GetAsync("/api/management/search-status");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var root = doc.RootElement;
        Assert.Equal(0, root.GetProperty("recipesMissingFocuses").GetInt32());

        var openBatchJobs = root.GetProperty("openBatchJobs");
        Assert.Equal(0, openBatchJobs.GetProperty("embeddings").GetInt32());
        Assert.Equal(0, openBatchJobs.GetProperty("focusClassification").GetInt32());
        Assert.Equal(0, openBatchJobs.GetProperty("heroImage").GetInt32());
    }
}
