using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Search;

public sealed class EmbeddingBatchResultHandlerTests : IAsyncLifetime
{
    private static readonly float[] BatchVector = DatabaseSeeds.Embedding(0.25f, -0.5f);
    private static readonly float[] LiveVector = DatabaseSeeds.Embedding(0.75f, 0.125f);

    private readonly List<string> _events = [];
    private readonly Mock<IEmbeddingProvider> _live = new();
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await StartAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task Reconciliation_MakesARecipeKeywordSearchableThenQueuesItsEmbedding()
    {
        var recipe = await AddRecipeAsync("Smoky chili");

        await ReconcileAsync();

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal(("ready", "pending"), (document.IndexStatus, document.EmbeddingStatus));
        Assert.Equal(Fingerprint(recipe), document.SourceFingerprint);
        VerifyLiveEmbeddings(Times.Never());
        Assert.Equal([recipe.Id], await KeywordSearchAsync("chili"));

        var item = Assert.Single(await ItemsAsync());
        Assert.Equal((AiBatchJobKind.Embeddings, AiBatchCoalescingProfile.Bulk, GeminiOptions.DefaultEmbeddingModelId),
            (item.BatchJob.JobKind, item.BatchJob.CoalescingProfile, item.BatchJob.ModelId));
        Assert.Equal((recipe.Id, document.SourceFingerprint), (item.RecipeId, item.SourceFingerprint));
        Assert.Null(item.WorkflowInstanceId);
        Assert.Null(item.WorkflowTaskId);
        Assert.Empty(await IndexWorkflowsAsync());

        await SubmitAsync();
        Assert.Equal(document.DocumentText, Assert.Single(_host.Gemini.Sent).Text);
    }

    [Fact]
    public async Task FinishedEmbedding_IsSavedBeforeItIsAnnounced()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        _events.Clear();

        await SubmitAsync();
        await FinishAsync(Succeed);

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal("ready", document.EmbeddingStatus);
        Assert.Equal(BatchVector, document.Embedding!);
        Assert.Equal((document.SourceFingerprint, GeminiOptions.DefaultEmbeddingModelId), (document.EmbeddingFingerprint, document.EmbeddingModel));
        Assert.Equal(["recipe_enriched while ready"], _events);
        Assert.Equal(AiBatchItemStatus.Succeeded, Assert.Single(await ItemsAsync()).Status);
        Assert.Equal([recipe.Id], await SemanticSearchAsync());
    }

    [Fact]
    public async Task ForcedRebuild_KeepsSemanticSearchWorkingUntilTheNewVectorArrives()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "ready", LiveVector);

        await ReconcileAsync(force: true);

        Assert.Equal("ready", (await DocumentAsync(recipe.Id)).EmbeddingStatus);
        Assert.Equal([recipe.Id], await SemanticSearchAsync());
        Assert.Single(await ItemsAsync());

        await SubmitAsync();
        await FinishAsync(Succeed);
        Assert.Equal(BatchVector, (await DocumentAsync(recipe.Id)).Embedding!);
    }

    [Theory]
    [InlineData("failed", true, true)]
    [InlineData("pending", true, true)]
    [InlineData("ready", false, true)]
    [InlineData("ready", true, false)]
    public async Task UnusableEmbedding_IsPendingWhileItWaits(string status, bool currentText, bool currentModel)
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, status, LiveVector, document =>
        {
            if (!currentText) document.EmbeddingFingerprint = "older text";
            if (!currentModel) document.EmbeddingModel = "retired-model";
        });

        await ReconcileAsync();

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal(("ready", "pending"), (document.IndexStatus, document.EmbeddingStatus));
        Assert.Single(await ItemsAsync());
    }

    [Fact]
    public async Task HealthyRecipe_IsLeftAlone()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "ready", LiveVector);

        await ReconcileAsync();

        Assert.Empty(await ItemsAsync());
        Assert.Empty(_events);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task RepeatedReconciliation_QueuesAnEmbeddingOnce(bool force)
    {
        await AddRecipeAsync("Smoky chili");

        await ReconcileAsync(force);
        await ReconcileAsync(force);
        Assert.Single(await ItemsAsync());

        await SubmitAsync();
        await ReconcileAsync(force);
        Assert.Single(await ItemsAsync());
    }

    [Fact]
    public async Task RecipeWithAnActiveIndexWorkflow_IsSkipped()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "pending", null, document => document.IndexStatus = "pending");
        await TriggerAsync("index-recipe-search", new() { ["recipeId"] = recipe.Id.ToString(), ["fingerprint"] = Fingerprint(recipe) });

        await _host.InScopeAsync(services => services.GetRequiredService<SearchReconciliationWorkflow>()
            .ExecuteAsync(new WorkflowTask { Payload = """{"force":true}""" }, CancellationToken.None));

        Assert.Equal("pending", (await DocumentAsync(recipe.Id)).IndexStatus);
        Assert.Empty(await ItemsAsync());
    }

    [Fact]
    public async Task UnsearchableRecipe_IsRepairedEvenWhileItsEmbeddingIsWaiting()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await ChangeDocumentAsync(recipe.Id, document => document.IndexStatus = "pending");

        await ReconcileAsync();

        Assert.Equal([recipe.Id], await KeywordSearchAsync("chili"));
        Assert.Single(await ItemsAsync());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task MoreThanFiftyRecipes_AreScannedInChainedRunsAndSentTogether(bool force)
    {
        foreach (var number in Enumerable.Range(1, 51))
        {
            var recipe = await AddRecipeAsync($"Chili {number}");
            if (force) await AddDocumentAsync(recipe, "ready", LiveVector);
        }

        await ReconcileAsync(force);

        Assert.Equal(51, (await ItemsAsync()).Select(x => x.RecipeId).Distinct().Count());
        Assert.Equal(2, await _host.QueryAsync(db => db.WorkflowInstances.CountAsync(x => x.WorkflowId == "search-reconciliation")));
        await SubmitAsync();
        Assert.Equal(["create"], _host.Gemini.Calls);
        await FinishAsync(Succeed);
        Assert.Equal(51, await _host.QueryAsync(db => db.RecipeSearchDocuments.CountAsync(x => x.EmbeddingStatus == "ready")));
        VerifyLiveEmbeddings(Times.Never());
    }

    [Fact]
    public async Task CrashBetweenTheKeywordSaveAndTheQueue_IsRecoveredByTheNextRun()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ExecuteSqlAsync("""
            CREATE FUNCTION refuse_batch_item() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'connection lost'; END $$;
            CREATE TRIGGER refuse_batch_item BEFORE INSERT ON ai_batch_job_items FOR EACH ROW EXECUTE FUNCTION refuse_batch_item();
            """);

        await ReconcileAsync();

        Assert.Equal([recipe.Id], await KeywordSearchAsync("chili"));
        Assert.Equal("pending", (await DocumentAsync(recipe.Id)).EmbeddingStatus);
        Assert.Empty(await ItemsAsync());

        await ExecuteSqlAsync("DROP TRIGGER refuse_batch_item ON ai_batch_job_items");
        await ReconcileAsync();
        Assert.Single(await ItemsAsync());
    }

    [Fact]
    public async Task RecipeEditedDuringReconciliation_KeepsItsNewerText()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "failed", null);
        var edited = await WhileDocumentIsLockedAsync(recipe.Id, () => ReconcileAsync(), async db =>
        {
            var current = await db.Recipes.SingleAsync(x => x.Id == recipe.Id);
            current.Name = "Mushroom risotto";
            await db.SaveChangesAsync();
            return current;
        });

        var document = await DocumentAsync(recipe.Id);
        Assert.Contains("mushroom risotto", document.DocumentText);
        Assert.Equal(Fingerprint(edited), document.SourceFingerprint);
        Assert.Equal(Fingerprint(edited), Assert.Single(await ItemsAsync()).SourceFingerprint);
    }

    [Fact]
    public async Task ResultForOlderText_IsDiscarded()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();
        _events.Clear();
        await ChangeDocumentAsync(recipe.Id, document => document.SourceFingerprint = "newer text");

        await FinishAsync(Succeed);

        await AssertUntouchedAsync(recipe.Id);
    }

    [Fact]
    public async Task ErrorForOlderText_IsDiscarded()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();
        _events.Clear();
        await ChangeDocumentAsync(recipe.Id, document => document.SourceFingerprint = "newer text");

        await FinishAsync(Fail);

        await AssertUntouchedAsync(recipe.Id);
    }

    [Fact]
    public async Task ResultRacingWithNewerText_IsDiscarded()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();
        _events.Clear();

        await WhileDocumentIsLockedAsync(recipe.Id, () => FinishAsync(Succeed), db => db.RecipeSearchDocuments.Where(x => x.RecipeId == recipe.Id)
            .ExecuteUpdateAsync(x => x.SetProperty(d => d.SourceFingerprint, "newer text")));

        await AssertUntouchedAsync(recipe.Id);
    }

    [Fact]
    public async Task ResultFromARetiredModel_NeverReplacesACurrentVector()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "ready", LiveVector);
        await _host.EnqueueAsync(new(AiBatchJobKind.Embeddings, "retired-model", AiBatchCoalescingProfile.Bulk, recipe.Id, "Smoky chili")
        {
            SourceFingerprint = Fingerprint(recipe)
        });
        await SubmitAsync();

        await FinishAsync(Succeed);

        Assert.Equal([recipe.Id], await SemanticSearchAsync());
        Assert.Equal(LiveVector, (await DocumentAsync(recipe.Id)).Embedding!);
        Assert.Equal(AiBatchItemStatus.Superseded, Assert.Single(await ItemsAsync()).Status);
    }

    [Theory]
    [InlineData("error")]
    [InlineData("missing vector")]
    [InlineData("wrong dimensions")]
    public async Task UnusableResult_FailsTheEmbeddingAndKeepsKeywordSearch(string problem)
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();
        _events.Clear();

        await FinishAsync(x => problem switch
        {
            "error" => new(x.Key) { Error = "quota exhausted" },
            "missing vector" => new(x.Key),
            _ => new(x.Key) { Embedding = [0.5f] }
        });

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal(("ready", "failed"), (document.IndexStatus, document.EmbeddingStatus));
        Assert.Null(document.EmbeddingJson);
        Assert.Equal(["recipe_enrichment_failed while failed"], _events);
        var item = Assert.Single(await ItemsAsync());
        Assert.Equal(AiBatchItemStatus.Failed, item.Status);
        Assert.False(string.IsNullOrWhiteSpace(item.ErrorMessage));
        Assert.Equal([recipe.Id], await KeywordSearchAsync("chili"));

        await ReconcileAsync();
        Assert.Single(await ItemsAsync(), x => x.Status == AiBatchItemStatus.Queued);
    }

    [Theory]
    [InlineData("economy", true)]
    [InlineData("fast", false)]
    [InlineData(null, false)]
    public async Task Capture_BatchesItsEmbeddingOnlyWhenTheHouseholdIsInNoRush(string? tier, bool batched)
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "pending", null, document => document.IndexStatus = "pending");

        await FinishCaptureAsync(recipe.Id, tier);

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal(("ready", batched ? "pending" : "ready"), (document.IndexStatus, document.EmbeddingStatus));
        Assert.Equal(batched ? 1 : 0, (await ItemsAsync()).Count);
        VerifyLiveEmbeddings(batched ? Times.Never() : Times.Once());
        var workflow = Assert.Single(await IndexWorkflowsAsync());
        Assert.Equal(WorkflowStatus.Completed, workflow.Status);
        Assert.Equal(TaskStatus.Completed, Assert.Single(workflow.Tasks).Status);
        foreach (var attempt in await _host.QueryAsync(db => db.WorkflowProcessorAttempts.AsNoTracking().ToListAsync()))
            WorkflowProcessorHistory.Validate(attempt);

        if (!batched) return;
        var item = Assert.Single(await ItemsAsync());
        Assert.Null(item.WorkflowInstanceId);
        Assert.Null(item.WorkflowTaskId);
        await SubmitAsync();
        await FinishAsync(Succeed);
        Assert.Equal(["recipe_searchable while pending", "recipe_enriched while ready"], _events);
    }

    [Fact]
    public async Task Reindex_RunsLiveWhileAnEmbeddingIsWaiting_AndSurvivesALateError()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();

        using var client = _host.App.CreateAuthenticatedClient();
        using var response = await client.PostAsync($"/api/recipes/{recipe.Id}/reindex", null);
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.True(body.RootElement.GetProperty("queued").GetBoolean());
        await RunWorkflowsAsync();
        Assert.Equal(LiveVector, (await DocumentAsync(recipe.Id)).Embedding!);
        VerifyLiveEmbeddings(Times.Once());
        _events.Clear();

        await FinishAsync(Fail);

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal("ready", document.EmbeddingStatus);
        Assert.Equal(LiveVector, document.Embedding!);
        Assert.Empty(_events);
        Assert.Equal(AiBatchItemStatus.Failed, Assert.Single(await ItemsAsync()).Status);
    }

    [Fact]
    public async Task SearchQuery_IsEmbeddedLive()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await AddDocumentAsync(recipe, "ready", LiveVector);

        Assert.Equal([recipe.Id], await KeywordSearchAsync("something warming"));

        VerifyLiveEmbeddings(Times.Once());
        Assert.Empty(await ItemsAsync());
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task DemoMode_SavesKeywordsAndQueuesNothing(bool force)
    {
        await _host.DisposeAsync();
        _host = await StartAsync(demo: true);
        var recipe = await AddRecipeAsync("Smoky chili");

        await ReconcileAsync(force);

        var document = await DocumentAsync(recipe.Id);
        Assert.Equal(("ready", "pending"), (document.IndexStatus, document.EmbeddingStatus));
        Assert.Contains("smoky chili", document.DocumentText);
        Assert.Equal(WorkflowStatus.Completed, await _host.QueryAsync(db => db.WorkflowInstances.Select(x => x.Status).SingleAsync()));
        Assert.Empty(await ItemsAsync());
        Assert.Empty(await IndexWorkflowsAsync());
        Assert.Empty(_host.Gemini.Calls);
        VerifyLiveEmbeddings(Times.Never());
    }

    [Fact]
    public async Task DeletedAndEmptyRecipes_AreSkipped()
    {
        await AddRecipeAsync(null);
        await AddRecipeAsync("Deleted chili", deleted: true);

        await ReconcileAsync(force: true);

        Assert.Empty(await ItemsAsync());
        Assert.Empty(await _host.QueryAsync(db => db.RecipeSearchDocuments.AsNoTracking().ToListAsync()));
    }

    [Fact]
    public async Task ResultForARecipeDeletedMeanwhile_IsDiscarded()
    {
        var recipe = await AddRecipeAsync("Smoky chili");
        await ReconcileAsync();
        await SubmitAsync();
        _events.Clear();
        await _host.QueryAsync(db => db.Recipes.Where(x => x.Id == recipe.Id)
            .ExecuteUpdateAsync(x => x.SetProperty(r => r.DeletedAt, AiBatchTestHost.Start)));

        await FinishAsync(Succeed);

        await AssertUntouchedAsync(recipe.Id);
    }

    private Task<AiBatchTestHost> StartAsync(bool demo = false)
    {
        _live.Setup(x => x.GenerateAsync(It.IsAny<string>(), It.IsAny<CancellationToken>())).ReturnsAsync(LiveVector);
        return AiBatchTestHost.CreateAsync(services =>
        {
            services.AddSingleton(_live.Object);
            services.AddSingleton(RecordingPublisher());
            services.AddSingleton(new RecipeSearchRolloutOptions { Semantic = new() { Enabled = true } });
            services.AddScoped(_ => BundledWorkflows());
            services.AddScoped<IWorkflowOrchestrator, WorkflowOrchestrator>();
            services.AddScoped<IWorkflowProcessor, QueueRecipeSearchIndexProcessor>();
            services.AddScoped<IWorkflowProcessor>(provider => provider.GetRequiredService<SearchIndexWorkflow>());
            services.AddScoped<IWorkflowProcessor>(provider => provider.GetRequiredService<SearchReconciliationWorkflow>());
        }, demo);
    }

    private static WorkflowRepository BundledWorkflows()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!Directory.Exists(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows")))
            root = root.Parent ?? throw new DirectoryNotFoundException("The bundled workflows were not found above the test output.");
        var storage = new InMemoryStorageProvider();
        foreach (var name in new[] { "search-reconciliation.yaml", "index-recipe-search.yaml" })
            storage.SaveAsync("workflows", name, File.ReadAllText(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows", name))).GetAwaiter().GetResult();
        return new(storage);
    }

    private IScheduleEventPublisher RecordingPublisher()
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        publisher.Setup(x => x.PublishRecipeSearchableAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<bool>(), It.IsAny<string?>()))
            .Returns((Guid id, string _, bool _, string? _) => RecordAsync("recipe_searchable", id));
        publisher.Setup(x => x.PublishRecipeEnrichedAsync(It.IsAny<Guid>(), It.IsAny<string?>()))
            .Returns((Guid id, string? _) => RecordAsync("recipe_enriched", id));
        publisher.Setup(x => x.PublishRecipeEnrichmentFailedAsync(It.IsAny<Guid>(), It.IsAny<string?>()))
            .Returns((Guid id, string? _) => RecordAsync("recipe_enrichment_failed", id));
        return publisher.Object;
    }

    private async Task RecordAsync(string name, Guid recipeId) =>
        _events.Add($"{name} while {(await DocumentAsync(recipeId)).EmbeddingStatus}");

    private static GeminiBatchResult Succeed(GeminiBatchRequest request) => new(request.Key) { Embedding = BatchVector };

    private static GeminiBatchResult Fail(GeminiBatchRequest request) => new(request.Key) { Error = "quota exhausted" };

    private static string Fingerprint(Recipe recipe) => SearchFingerprintService.ComputeSourceFingerprint(recipe);

    private async Task<Recipe> AddRecipeAsync(string? name, bool deleted = false)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            IsReady = true,
            Focuses = [],
            AddedBy = _host.App.DefaultFamilyMemberId,
            CreatedAt = AiBatchTestHost.Start,
            UpdatedAt = AiBatchTestHost.Start,
            DeletedAt = deleted ? AiBatchTestHost.Start : null
        };
        await _host.QueryAsync(db =>
        {
            db.Recipes.Add(recipe);
            return db.SaveChangesAsync();
        });
        return recipe;
    }

    private Task AddDocumentAsync(Recipe recipe, string embeddingStatus, float[]? vector, Action<RecipeSearchDocument>? change = null)
    {
        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        var document = new RecipeSearchDocument
        {
            RecipeId = recipe.Id,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            SchemaVersion = content.SchemaVersion,
            SourceFingerprint = Fingerprint(recipe),
            IndexStatus = "ready",
            EmbeddingStatus = embeddingStatus,
            Embedding = vector,
            EmbeddingFingerprint = vector is null ? null : Fingerprint(recipe),
            EmbeddingModel = GeminiOptions.DefaultEmbeddingModelId
        };
        change?.Invoke(document);
        return _host.QueryAsync(db =>
        {
            db.RecipeSearchDocuments.Add(document);
            return db.SaveChangesAsync();
        });
    }

    private Task ChangeDocumentAsync(Guid recipeId, Action<RecipeSearchDocument> change) => _host.QueryAsync(async db =>
    {
        change(await db.RecipeSearchDocuments.SingleAsync(x => x.RecipeId == recipeId));
        return await db.SaveChangesAsync();
    });

    private Task<RecipeSearchDocument> DocumentAsync(Guid recipeId) =>
        _host.QueryAsync(db => db.RecipeSearchDocuments.AsNoTracking().SingleAsync(x => x.RecipeId == recipeId));

    private Task<List<AiBatchJobItem>> ItemsAsync() =>
        _host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob).ToListAsync());

    private Task<List<WorkflowInstance>> IndexWorkflowsAsync() => _host.QueryAsync(db =>
        db.WorkflowInstances.AsNoTracking().Include(x => x.Tasks).Where(x => x.WorkflowId == "index-recipe-search").ToListAsync());

    private Task ExecuteSqlAsync(string sql) => _host.QueryAsync(db => db.Database.ExecuteSqlRawAsync(sql));

    private Task TriggerAsync(string workflowId, Dictionary<string, string> parameters) =>
        _host.InScopeAsync(services => services.GetRequiredService<IWorkflowOrchestrator>().TriggerAsync(workflowId, parameters));

    private async Task ReconcileAsync(bool force = false)
    {
        await TriggerAsync("search-reconciliation", force ? new() { ["force"] = "true" } : []);
        await RunWorkflowsAsync();
    }

    private async Task RunWorkflowsAsync()
    {
        while (await _host.QueryAsync(db => db.WorkflowTasks
            .Where(x => x.Status == TaskStatus.Pending && x.ScheduledAt == null)
            .Select(x => (Guid?)x.TaskId).FirstOrDefaultAsync()) is { } taskId)
            await _host.ExecuteAsync(taskId);
    }

    private async Task FinishCaptureAsync(Guid recipeId, string? tier)
    {
        var parameters = new Dictionary<string, string> { ["recipeId"] = recipeId.ToString() };
        if (tier is not null) parameters["executionTier"] = tier;
        await _host.QueryAsync(db =>
        {
            db.WorkflowInstances.Add(new WorkflowInstance
            {
                Id = Guid.NewGuid(),
                WorkflowId = "recipe-import",
                Status = WorkflowStatus.Processing,
                Parameters = JsonSerializer.Serialize(parameters),
                CreatedAt = AiBatchTestHost.Start,
                UpdatedAt = AiBatchTestHost.Start,
                Tasks =
                [
                    new WorkflowTask
                    {
                        TaskId = Guid.NewGuid(),
                        TaskName = "queue_search_index",
                        ProcessorName = "QueueRecipeSearchIndex",
                        Payload = JsonSerializer.Serialize(new { recipeId }),
                        Status = TaskStatus.Pending,
                        CreatedAt = AiBatchTestHost.Start,
                        UpdatedAt = AiBatchTestHost.Start
                    }
                ]
            });
            return db.SaveChangesAsync();
        });
        await RunWorkflowsAsync();
    }

    private async Task SubmitAsync()
    {
        _host.Clock.UtcNow = _host.Clock.UtcNow.AddSeconds(60);
        await _host.TickAsync();
        Assert.NotEmpty(_host.Gemini.Sent);
    }

    private async Task FinishAsync(Func<GeminiBatchRequest, GeminiBatchResult> answer)
    {
        _host.Gemini.Answer = answer;
        _host.Gemini.Complete();
        await _host.TickAsync();
    }

    private Task<T> WhileDocumentIsLockedAsync<T>(Guid recipeId, Func<Task> work, Func<RecipeDbContext, Task<T>> change) => _host.QueryAsync(async db =>
    {
        await using var transaction = await db.Database.BeginTransactionAsync();
        await db.Database.ExecuteSqlAsync($"SELECT 1 FROM recipe_search_documents WHERE recipe_id = {recipeId} FOR UPDATE");
        var running = work();
        var deadline = DateTimeOffset.UtcNow.AddSeconds(10);
        while (!await _host.QueryAsync(x => x.Database.SqlQuery<bool>($"""
            SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock') AS "Value"
            """).SingleAsync()))
        {
            Assert.True(DateTimeOffset.UtcNow < deadline, "The work never reached the locked search document.");
            await Task.Delay(20);
        }
        var changed = await change(db);
        await transaction.CommitAsync();
        await running;
        return changed;
    });

    private async Task AssertUntouchedAsync(Guid recipeId)
    {
        var document = await DocumentAsync(recipeId);
        Assert.Equal("pending", document.EmbeddingStatus);
        Assert.Null(document.EmbeddingJson);
        Assert.Null(document.EmbeddingFingerprint);
        Assert.Empty(_events);
        Assert.Equal(AiBatchItemStatus.Superseded, Assert.Single(await ItemsAsync()).Status);
    }

    private async Task<List<Guid>> KeywordSearchAsync(string query)
    {
        using var client = _host.App.CreateAuthenticatedClient();
        using var response = await client.PostAsJsonAsync("/api/recipes/search", new { query });
        response.EnsureSuccessStatusCode();
        using var body = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        return body.RootElement.GetProperty("results").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
    }

    private Task<List<Guid>> SemanticSearchAsync() => _host.InScopeAsync(async services =>
        (await services.GetRequiredService<RecipeSemanticSearchRepository>()
            .SearchAsync(LiveVector, new RecipeSearchFiltersDto(), new RecipeSemanticSearchOptions(), null))
        .Select(x => x.RecipeId).ToList());

    private void VerifyLiveEmbeddings(Times times) =>
        _live.Verify(x => x.GenerateAsync(It.IsAny<string>(), It.IsAny<CancellationToken>()), times);
}
