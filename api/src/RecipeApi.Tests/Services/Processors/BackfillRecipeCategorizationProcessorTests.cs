using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public sealed class BackfillRecipeCategorizationProcessorTests
{
    [Fact]
    public async Task ExecuteAsync_QueuesKeysetPaginatedReadyUncategorizedRecipes_AndContinuesBatch()
    {
        await using var db = TestDbContextFactory.Create();
        var eligible = Enumerable.Range(0, 27)
            .Select(i => new Recipe
            {
                Id = Guid.NewGuid(),
                Name = $"Ready Uncategorized {i}",
                IsReady = true,
                MealTypes = i % 2 == 0 ? null : [],
            })
            .OrderBy(r => r.Id)
            .ToList();

        var softDeleted = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Deleted Uncategorized",
            IsReady = true,
            DeletedAt = DateTimeOffset.UtcNow,
            MealTypes = null,
        };
        var notReady = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Not Ready Uncategorized",
            IsReady = false,
            MealTypes = null,
        };
        var alreadyCategorized = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Already Categorized",
            IsReady = true,
            MealTypes = ["Supper"],
        };

        db.Recipes.AddRange(eligible);
        db.Recipes.AddRange(softDeleted, notReady, alreadyCategorized);
        await db.SaveChangesAsync();

        var orchestrator = new RecordingOrchestrator();
        var processor = new BackfillRecipeCategorizationProcessor(db, orchestrator, new(new ConfigurationBuilder().Build()));

        var firstResult = await processor.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None);
        var firstMetrics = Assert.IsType<CategorizationBackfillMetrics>(firstResult);

        Assert.Equal(28, firstMetrics.TotalReady);
        Assert.Equal(27, firstMetrics.UncategorizedRemaining);
        Assert.Equal(25, firstMetrics.Queued);
        Assert.Equal(eligible[24].Id, firstMetrics.NextCursor);

        var firstQueuedIds = orchestrator.Calls
            .Where(c => c.WorkflowId == "categorize-recipe")
            .Select(c => Guid.Parse(c.Parameters["recipeId"]))
            .ToList();
        Assert.Equal(eligible.Take(25).Select(r => r.Id), firstQueuedIds);
        Assert.DoesNotContain(softDeleted.Id, firstQueuedIds);
        Assert.DoesNotContain(notReady.Id, firstQueuedIds);
        Assert.DoesNotContain(alreadyCategorized.Id, firstQueuedIds);

        var continuation = Assert.Single(orchestrator.Calls, c => c.WorkflowId == "recipe-categorization-backfill");
        Assert.Equal(eligible[24].Id.ToString(), continuation.Parameters["cursor"]);
        Assert.Equal("False", continuation.Parameters["force"]);

        orchestrator.Calls.Clear();
        var secondResult = await processor.ExecuteAsync(
            new WorkflowTask { Payload = JsonSerializer.Serialize(continuation.Parameters) },
            CancellationToken.None);
        var secondMetrics = Assert.IsType<CategorizationBackfillMetrics>(secondResult);

        Assert.Equal(2, secondMetrics.Queued);
        Assert.Null(secondMetrics.NextCursor);
        Assert.DoesNotContain(orchestrator.Calls, c => c.WorkflowId == "recipe-categorization-backfill");
        Assert.Equal(
            eligible.Skip(25).Select(r => r.Id),
            orchestrator.Calls.Select(c => Guid.Parse(c.Parameters["recipeId"])));
    }

    [Fact]
    public async Task ExecuteAsync_SkipsAlreadyCategorizedRows_UnlessForced()
    {
        await using var db = TestDbContextFactory.Create();
        var categorized = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Already Categorized",
            IsReady = true,
            MealTypes = ["Lunch"],
        };
        db.Recipes.Add(categorized);
        await db.SaveChangesAsync();

        var orchestrator = new RecordingOrchestrator();
        var processor = new BackfillRecipeCategorizationProcessor(db, orchestrator, new(new ConfigurationBuilder().Build()));

        var unforced = Assert.IsType<CategorizationBackfillMetrics>(
            await processor.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None));
        Assert.Equal(0, unforced.Queued);
        Assert.Empty(orchestrator.Calls);

        var forcedBool = Assert.IsType<CategorizationBackfillMetrics>(
            await processor.ExecuteAsync(new WorkflowTask { Payload = "{\"force\":true}" }, CancellationToken.None));
        Assert.Equal(1, forcedBool.Queued);
        Assert.Single(orchestrator.Calls, c => c.WorkflowId == "categorize-recipe" && c.Parameters["recipeId"] == categorized.Id.ToString());

        orchestrator.Calls.Clear();
        var forcedString = Assert.IsType<CategorizationBackfillMetrics>(
            await processor.ExecuteAsync(new WorkflowTask { Payload = "{\"force\":\"True\"}" }, CancellationToken.None));
        Assert.Equal(1, forcedString.Queued);
    }

    [Fact]
    public async Task ExecuteAsync_SkipsRecipesWithNonEmptyMealTypes_EvenWhenCategoryIsNull()
    {
        await using var db = TestDbContextFactory.Create();
        db.Recipes.Add(new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Categorized Without Legacy Category",
            IsReady = true,
            MealTypes = ["Supper"],
        });
        await db.SaveChangesAsync();

        var orchestrator = new RecordingOrchestrator();
        var processor = new BackfillRecipeCategorizationProcessor(db, orchestrator, new(new ConfigurationBuilder().Build()));

        var metrics = Assert.IsType<CategorizationBackfillMetrics>(
            await processor.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None));
        Assert.Equal(0, metrics.UncategorizedRemaining);
        Assert.Equal(0, metrics.Queued);
        Assert.Empty(orchestrator.Calls);
    }

    [Fact]
    public async Task BackfillAndCategorize_ReconcilesDiscoverabilityAndInfo_WithoutModifyingDescription()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(
            configurationOverrides: new() { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var publisher = new Mock<IScheduleEventPublisher>();

        const string preservedDescription = "Grandmother's hand-written supper note.";
        var recipeId = Guid.NewGuid();
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Pâtes au pesto de roquette",
            Description = preservedDescription,
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["spaghetti","arugula","walnuts"]}""",
            IsReady = true,
            IsDiscoverable = false,
            RotationSource = "Unknown",
            RotationHumanOff = false,
            MealTypes = null,
        });
        await db.SaveChangesAsync();
        await store.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Pâtes au pesto de roquette",
            Description = preservedDescription,
            RotationVersion = 0,
        }, CancellationToken.None);

        var orchestrator = new RecordingOrchestrator();
        var backfill = new BackfillRecipeCategorizationProcessor(db, orchestrator, new(new ConfigurationBuilder().Build()));
        await backfill.ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None);

        var queued = Assert.Single(orchestrator.Calls, c => c.WorkflowId == "categorize-recipe");
        var chatClient = new Mock<IChatClient>();
        chatClient
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "cuisineType": "Italian",
                  "mealTypes": ["Dinner"],
                  "primaryMealType": "Dinner",
                  "isVegetarian": true
                }
                """)));

        var categorize = new CategorizeRecipeProcessor(
            clock,
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            store,
            publisher.Object);

        await categorize.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(queued.Parameters) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipeId);
        Assert.NotNull(updated);
        Assert.Equal(["Supper"], updated!.MealTypes!);
        Assert.Equal(preservedDescription, updated.Description);
        Assert.True(updated.IsDiscoverable);
        Assert.Equal("AI", updated.RotationSource);

        var info = await store.ReadInfoAsync(recipeId, CancellationToken.None);
        Assert.NotNull(info);
        Assert.Equal(["Supper"], info!.MealTypes!);
        Assert.Equal(preservedDescription, info.Description);
        Assert.True(info.IsDiscoverable);
        Assert.Equal(1, info.RotationVersion);
        Assert.Equal("AI", info.RotationSource);
        using var infoDoc = JsonDocument.Parse(JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        Assert.False(infoDoc.RootElement.TryGetProperty("category", out _));
    }

    private sealed class RecordingOrchestrator : IWorkflowOrchestrator
    {
        public List<(string WorkflowId, Dictionary<string, string> Parameters)> Calls { get; } = [];

        public Task<WorkflowInstance> TriggerImportAsync(Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters)
            => throw new NotSupportedException();

        public Task<WorkflowInstance> TriggerReportAsync(Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters)
            => throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeUrlCaptureAsync(Guid instanceId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<WorkflowInstance?> InitializeRecipeFollowupAsync(Guid instanceId, CancellationToken ct = default)
            => throw new NotSupportedException();

        public Task<WorkflowInstance> TriggerAsync(string workflowId, Dictionary<string, string> parameters, DateTimeOffset? scheduledAt = null)
        {
            Calls.Add((workflowId, parameters));
            return Task.FromResult(new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = workflowId });
        }

        public Task<WorkflowDefinition> GetDefinitionAsync(string workflowId)
            => throw new NotSupportedException();
    }
}
