using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow;
using SkiaSharp;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Agents;

public sealed class HeroImageBatchTests : IAsyncLifetime
{
    private const string RecipeJson = """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "en",
          "name": "Smoky chili",
          "recipeYield": "4 servings",
          "recipeIngredient": ["200 g beans"],
          "supply": [{ "@type": "HowToSupply", "identifier": "supply-1", "name": "beans" }],
          "tool": [],
          "recipeInstructions": [
            {
              "@type": "HowToSection",
              "identifier": "section-1",
              "name": "Cook",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-1",
                  "position": 1,
                  "text": "Simmer the beans.",
                  "itemListElement": [{ "@type": "HowToDirection", "identifier": "direction-1", "text": "Simmer the beans." }]
                }
              ]
            }
          ]
        }
        """;

    private static readonly byte[] CardScan = Picture(SKColors.Gray, 600, 800);
    private static readonly byte[] DishPhoto = Picture(SKColors.Orange, 800, 600);
    private static readonly byte[] CurrentHero = Picture(SKColors.Blue, 400, 400);
    private static readonly byte[] LiveHero = Picture(SKColors.Purple, 400, 400);
    private static readonly byte[] ThoughtPicture = Picture(SKColors.Red, 1024, 1024);
    private static readonly byte[] BatchPicture = Picture(SKColors.Green, 1024, 768);

    private readonly EventLog _events = new();
    private readonly LiveImages _live = new(LiveHero);
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await StartAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task FastCapture_PlatesItsHeroLiveAndQueuesNothing()
    {
        var recipeId = await AddRecipeAsync();

        await CaptureAsync(recipeId, CapturePace.Fast);

        AssertLiveHero(await HeroAsync(recipeId));
        Assert.Single(_live.Requests);
        Assert.True((await RecipeAsync(recipeId)).IsReady);
        Assert.Empty(await ItemsAsync());
        Assert.Empty(_host.Gemini.Calls);
    }

    [Fact]
    public async Task EconomyCapture_IsReadyOnlyOnceItsQueuedHeroIsSaved()
    {
        var recipeId = await AddRecipeAsync();

        var capture = await CaptureAsync(recipeId, CapturePace.Economy);

        Assert.Equal(TaskStatus.WaitingForBatch, await StatusAsync(capture, "GenerateHero"));
        Assert.Equal(TaskStatus.Waiting, await StatusAsync(capture, "SyncRecipe"));
        Assert.Equal(TaskStatus.Waiting, await StatusAsync(capture, "RecipeReady"));
        Assert.False((await RecipeAsync(recipeId)).IsReady);
        Assert.Null(await HeroAsync(recipeId));
        Assert.Empty(_live.Requests);
        var item = Assert.Single(await ItemsAsync());
        Assert.Equal((AiBatchJobKind.HeroImage, AiBatchCoalescingProfile.DeferredCapture, GeminiOptions.DefaultImageModelId),
            (item.BatchJob.JobKind, item.BatchJob.CoalescingProfile, item.BatchJob.ModelId));
        Assert.Equal((recipeId, capture, await TaskIdAsync(capture, "GenerateHero")),
            (item.RecipeId, item.WorkflowInstanceId!.Value, item.WorkflowTaskId!.Value));

        await SubmitAsync();
        Assert.False((await RecipeAsync(recipeId)).IsReady);
        Assert.Null(await HeroAsync(recipeId));

        await FinishAsync(Plated);
        AssertBatchHero(await HeroAsync(recipeId));
        Assert.False((await RecipeAsync(recipeId)).IsReady);

        await RunWorkflowsAsync();
        Assert.True((await RecipeAsync(recipeId)).IsReady);
        Assert.Equal(WorkflowStatus.Completed, await WorkflowStatusAsync(capture));
        Assert.Contains("recipe_ready", _events.Names);
        Assert.DoesNotContain("hero_updated", _events.Names);
        foreach (var attempt in await _host.QueryAsync(db => db.WorkflowProcessorAttempts.AsNoTracking().ToListAsync()))
            WorkflowProcessorHistory.Validate(attempt);
    }

    [Theory]
    [InlineData(1)]
    [InlineData(-1)]
    public async Task QueuedRequest_MatchesTheLiveRequest(int finishedDishImageIndex)
    {
        var live = await AddRecipeAsync(finishedDishImageIndex: finishedDishImageIndex);
        await CaptureAsync(live, CapturePace.Fast);
        var queued = await AddRecipeAsync(finishedDishImageIndex: finishedDishImageIndex);
        await CaptureAsync(queued, CapturePace.Economy);

        await SubmitAsync();

        using var expected = JsonDocument.Parse(Assert.Single(_live.Requests));
        var parts = expected.RootElement.GetProperty("contents")[0].GetProperty("parts");
        var sent = Assert.Single(_host.Gemini.Sent);
        Assert.Equal(parts[0].GetProperty("text").GetString(), sent.Text);
        if (finishedDishImageIndex < 0)
        {
            Assert.Contains("Smoky chili", sent.Text);
            Assert.Equal(1, parts.GetArrayLength());
            Assert.Null(sent.Image);
            return;
        }
        Assert.Equal(parts[1].GetProperty("inlineData").GetProperty("data").GetBytesFromBase64(), sent.Image);
        Assert.Equal(DishPhoto, sent.Image);
        Assert.Equal("image/jpeg", sent.ImageMimeType);
        Assert.DoesNotContain("\"data\"", Assert.Single(await ItemsAsync()).RequestPayload);
    }

    [Fact]
    public async Task ProcessNow_PlatesLiveAndDiscardsTheLateResult()
    {
        var recipeId = await AddRecipeAsync();
        var capture = await CaptureAsync(recipeId, CapturePace.Economy);
        await SubmitAsync();

        Assert.Equal(AiBatchPromotionStatus.Promoted, (await _host.PromoteAsync(capture)).Status);
        await RunWorkflowsAsync();

        AssertLiveHero(await HeroAsync(recipeId));
        var ready = await RecipeAsync(recipeId);
        Assert.True(ready.IsReady);

        await FinishAsync(Plated);

        AssertLiveHero(await HeroAsync(recipeId));
        Assert.Equal(ready.UpdatedAt, (await RecipeAsync(recipeId)).UpdatedAt);
        Assert.Equal(AiBatchItemStatus.PromotedLive, Assert.Single(await ItemsAsync()).Status);
        Assert.Single(_live.Requests);
        Assert.DoesNotContain("hero_updated", _events.Names);
    }

    [Theory]
    [InlineData("hero/regenerate")]
    [InlineData("originals")]
    public async Task Regeneration_KeepsTheCurrentHeroUntilItsReplacementArrives(string request)
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        using var client = _host.App.CreateAuthenticatedClient();
        var oldTag = (await client.GetAsync($"/api/recipes/{recipeId}/hero")).Headers.ETag;

        using var photo = new ByteArrayContent(DishPhoto);
        photo.Headers.ContentType = new("image/jpeg");
        using var form = new MultipartFormDataContent { { photo, "file", "dish.jpg" } };
        using var accepted = await client.PostAsync($"/api/recipes/{recipeId}/{request}", request == "originals" ? form : null);
        Assert.True(accepted.IsSuccessStatusCode);
        await RunWorkflowsAsync();

        var item = Assert.Single(await ItemsAsync());
        Assert.Equal(AiBatchCoalescingProfile.Bulk, item.BatchJob.CoalescingProfile);
        Assert.Equal(TaskStatus.WaitingForBatch, await StatusAsync(item.WorkflowInstanceId!.Value, "GenerateHero"));
        Assert.Empty(_live.Requests);
        await SubmitAsync();
        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        Assert.True((await RecipeAsync(recipeId)).IsReady);

        _host.Clock.UtcNow = _host.Clock.UtcNow.AddHours(3);
        await FinishAsync(Plated);
        await RunWorkflowsAsync();

        AssertBatchHero(await HeroAsync(recipeId));
        var recipe = await RecipeAsync(recipeId);
        Assert.Equal((true, _host.Clock.UtcNow), (recipe.IsReady, recipe.UpdatedAt));
        Assert.Equal(WorkflowStatus.Completed, await WorkflowStatusAsync(item.WorkflowInstanceId!.Value));
        var newTag = (await client.GetAsync($"/api/recipes/{recipeId}/hero")).Headers.ETag;
        Assert.NotEqual(oldTag, newTag);
        var update = Assert.Single(_events.Frames);
        Assert.Equal("hero_updated", update.Name);
        Assert.Equal(["etag", "recipeId", "updatedAt"], update.Data.EnumerateObject().Select(x => x.Name).Order());
        Assert.Equal((recipeId, newTag!.ToString(), recipe.UpdatedAt),
            (update.Data.GetProperty("recipeId").GetGuid(), update.Data.GetProperty("etag").GetString(), update.Data.GetProperty("updatedAt").GetDateTimeOffset()));
    }

    [Fact]
    public async Task HeroUpdate_IsAnnouncedOnlyAfterItIsCommitted()
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        await RegenerateAsync(recipeId);
        await SubmitAsync();
        var visible = new List<(string ItemStatus, DateTimeOffset UpdatedAt)>();
        _events.BeforeWrite = async () => visible.Add((Assert.Single(await ItemsAsync()).Status, (await RecipeAsync(recipeId)).UpdatedAt));

        await FinishAsync(Plated);

        Assert.Equal([(AiBatchItemStatus.Succeeded, _host.Clock.UtcNow)], visible);
    }

    [Theory]
    [InlineData("true", false, true)]
    [InlineData("true", true, true)]
    [InlineData("false", false, false)]
    [InlineData("false", true, false)]
    public async Task Rebuild_QueuesAHeroOnlyWhenForced(string regenerateHero, bool economy, bool queued)
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        var parameters = new Dictionary<string, string>
        {
            ["recipeId"] = recipeId.ToString(),
            ["rebuildMode"] = "force-rebuild",
            ["regenerateHero"] = regenerateHero
        };
        if (economy) parameters["executionTier"] = CapturePace.Economy;

        await RunAsync("recipe-rebuild", parameters);

        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        Assert.Empty(_live.Requests);
        Assert.Equal(queued ? [AiBatchCoalescingProfile.Bulk] : [], (await ItemsAsync()).Select(x => x.BatchJob.CoalescingProfile));
    }

    [Fact]
    public async Task ForcedRebuildMarkedFast_PlatesLive()
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);

        await RunAsync("recipe-rebuild", new()
        {
            ["recipeId"] = recipeId.ToString(),
            ["rebuildMode"] = "force-rebuild",
            ["regenerateHero"] = "true",
            ["executionTier"] = CapturePace.Fast
        });

        AssertLiveHero(await HeroAsync(recipeId));
        Assert.Single(_live.Requests);
        Assert.Empty(await ItemsAsync());
    }

    [Theory]
    [MemberData(nameof(UnusableAnswers))]
    public async Task RegenerationWithoutAUsableImage_KeepsTheCurrentHero(string answer, string reason)
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        var regeneration = await RegenerateAsync(recipeId);
        await SubmitAsync();

        await FinishAsync(x => Read(x, answer));
        await RunWorkflowsAsync();

        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        var recipe = await RecipeAsync(recipeId);
        Assert.Equal((true, AiBatchTestHost.Start), (recipe.IsReady, recipe.UpdatedAt));
        await AssertFailedAsync(regeneration, reason);
    }

    [Theory]
    [MemberData(nameof(UnusableAnswers))]
    public async Task CaptureWithoutAUsableImage_IsNeverReady(string answer, string reason)
    {
        var recipeId = await AddRecipeAsync();
        var capture = await CaptureAsync(recipeId, CapturePace.Economy);
        await SubmitAsync();

        await FinishAsync(x => Read(x, answer));
        await RunWorkflowsAsync();

        Assert.Null(await HeroAsync(recipeId));
        Assert.False((await RecipeAsync(recipeId)).IsReady);
        Assert.Equal(CardScan, await OriginalAsync(recipeId));
        Assert.Equal(TaskStatus.Waiting, await StatusAsync(capture, "SyncRecipe"));
        await AssertFailedAsync(capture, reason);
    }

    [Fact]
    public async Task LiveAnswerWithoutAnImage_LeavesTheCaptureUnready()
    {
        _live.Hero = null;
        var recipeId = await AddRecipeAsync();

        var capture = await CaptureAsync(recipeId, CapturePace.Fast);

        Assert.Null(await HeroAsync(recipeId));
        Assert.False((await RecipeAsync(recipeId)).IsReady);
        Assert.Equal(TaskStatus.Failed, await StatusAsync(capture, "GenerateHero"));
        Assert.Equal(TaskStatus.Waiting, await StatusAsync(capture, "SyncRecipe"));
    }

    [Fact]
    public async Task FinishedHero_OfADeletedRecipeIsDropped()
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        await RegenerateAsync(recipeId);
        await SubmitAsync();
        await _host.QueryAsync(db => db.Recipes.Where(x => x.Id == recipeId).ExecuteDeleteAsync());
        await StoreAsync(store => store.DeleteAsync(recipeId));

        await FinishAsync(Plated);

        Assert.Null(await HeroAsync(recipeId));
        Assert.Empty(_events.Frames);
        Assert.Equal(AiBatchJobStatus.Succeeded, Assert.Single(await _host.JobsAsync()).Status);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task FinishedHero_NeverTouchesARecipeOnItsWayOut(bool retiring)
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);
        await RegenerateAsync(recipeId);
        await SubmitAsync();
        await _host.QueryAsync(async db =>
        {
            if (retiring)
                db.RecipePhysicalDeletions.Add(new RecipePhysicalDeletion
                {
                    RecipeId = recipeId,
                    OperationId = Guid.NewGuid(),
                    Kind = "purge",
                    Payload = "{}",
                    PayloadHash = new string('a', 64),
                    RecipeHash = new string('b', 64),
                    CreatedAt = AiBatchTestHost.Start
                });
            else (await db.Recipes.SingleAsync(x => x.Id == recipeId)).DeletedAt = AiBatchTestHost.Start;
            return await db.SaveChangesAsync();
        });

        await FinishAsync(Plated);

        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        Assert.DoesNotContain("hero_updated", _events.Names);
        Assert.Equal(AiBatchItemStatus.Failed, Assert.Single(await ItemsAsync()).Status);
    }

    [Fact]
    public async Task CrashBetweenTheHeroFileAndTheDatabase_IsRecoveredByTheNextPoll()
    {
        var recipeId = await AddRecipeAsync();
        var capture = await CaptureAsync(recipeId, CapturePace.Economy);
        await SubmitAsync();
        await ExecuteSqlAsync("""
            CREATE FUNCTION lose_connection() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'connection lost'; END $$;
            CREATE TRIGGER lose_connection BEFORE UPDATE ON ai_batch_job_items FOR EACH ROW EXECUTE FUNCTION lose_connection();
            """);

        await FinishAsync(Plated);

        AssertBatchHero(await HeroAsync(recipeId));
        Assert.Equal(AiBatchItemStatus.Submitted, Assert.Single(await ItemsAsync()).Status);
        Assert.Equal(TaskStatus.WaitingForBatch, await StatusAsync(capture, "GenerateHero"));
        Assert.Equal(AiBatchTestHost.Start, (await RecipeAsync(recipeId)).UpdatedAt);

        await ExecuteSqlAsync("DROP TRIGGER lose_connection ON ai_batch_job_items");
        await _host.TickAsync();
        await RunWorkflowsAsync();

        AssertBatchHero(await HeroAsync(recipeId));
        Assert.True((await RecipeAsync(recipeId)).IsReady);
        Assert.Equal(AiBatchItemStatus.Succeeded, Assert.Single(await ItemsAsync()).Status);
    }

    [Fact]
    public async Task CrashWhileWritingTheHeroFile_LeavesTheCurrentHeroWhole()
    {
        var recipeId = await AddRecipeAsync(isReady: true, hero: CurrentHero);

        await Assert.ThrowsAsync<IOException>(() => StoreAsync(store => store.SaveHeroImageAsync(recipeId, new InterruptedStream())));

        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        Assert.Equal(["hero.webp", "recipe.info", "recipe.json"], RecipeFiles(recipeId));
    }

    [Fact]
    public async Task DemoMode_QueuesAndPlatesNothing()
    {
        await _host.DisposeAsync();
        _host = await StartAsync(demo: true);
        var pending = await AddRecipeAsync();
        var ready = await AddRecipeAsync(isReady: true, hero: CurrentHero);

        await CaptureAsync(pending, CapturePace.Economy);
        await RegenerateAsync(ready);

        Assert.Null(await HeroAsync(pending));
        Assert.False((await RecipeAsync(pending)).IsReady);
        Assert.Equal(CurrentHero, await HeroAsync(ready));
        Assert.Empty(await ItemsAsync());
        Assert.Empty(_host.Gemini.Calls);
        Assert.Empty(_live.Requests);
    }

    public static TheoryData<string, string> UnusableAnswers() => new()
    {
        { """{"error":{"message":"quota exhausted"}}""", "quota exhausted" },
        { Answer("""{"text":"I cannot plate that."}"""), "text instead of an image" },
        { Answer(ImagePart(ThoughtPicture, thought: true)), "no final image" },
        { Answer(ImagePart([1, 2, 3])), "could not be decoded" },
        { Answer(ImagePart(BatchPicture[..^400])), "could not be decoded" }
    };

    private Task<AiBatchTestHost> StartAsync(bool demo = false) => AiBatchTestHost.CreateAsync(services =>
    {
        services.AddSingleton<IRecipeStore, LocalRecipeStore>();
        services.Configure<GeminiOptions>(x => x.ApiKey = "test-key");
        services.AddSingleton<IHttpClientFactory>(new DemoAiBoundaryTests.ClientFactory(_live.Connect()));
        services.Remove(services.Single(x => x.ImplementationInstance is RecordingBatchResultHandler));
        services.AddScoped<IBatchResultHandler, HeroImageBatchResultHandler>();
        services.AddScoped(_ => BundledWorkflows());
        services.AddScoped<IWorkflowOrchestrator, WorkflowOrchestrator>();
        services.RemoveAll<IWorkflowProcessor>();
        services.AddScoped<IWorkflowProcessor, RecipeHeroAgent>();
        services.AddScoped<IWorkflowProcessor, SyncRecipeProcessor>();
        services.AddScoped<IWorkflowProcessor, RecipeReadyProcessor>();
        services.AddSingleton(_events.Connect());
    }, demo);

    private static WorkflowRepository BundledWorkflows()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!Directory.Exists(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows")))
            root = root.Parent ?? throw new DirectoryNotFoundException("The bundled workflows were not found above the test output.");
        var storage = new InMemoryStorageProvider();
        foreach (var name in new[] { "recipe-import.yaml", "recipe-hero-regeneration.yaml", "recipe-rebuild.yaml" })
            storage.SaveAsync("workflows", name, File.ReadAllText(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows", name))).GetAwaiter().GetResult();
        return new(storage);
    }

    private async Task<Guid> AddRecipeAsync(bool isReady = false, byte[]? hero = null, int finishedDishImageIndex = 1)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Smoky chili",
            ImageCount = 2,
            IsReady = isReady,
            AddedBy = _host.App.DefaultFamilyMemberId,
            CreatedAt = AiBatchTestHost.Start,
            UpdatedAt = AiBatchTestHost.Start
        };
        await _host.QueryAsync(db =>
        {
            db.Recipes.Add(recipe);
            return db.SaveChangesAsync();
        });
        await StoreAsync(async store =>
        {
            await store.SaveOriginalImageAsync(recipe.Id, 0, "image/jpeg", new MemoryStream(CardScan));
            await store.SaveOriginalImageAsync(recipe.Id, 1, "image/jpeg", new MemoryStream(DishPhoto));
            await store.WriteInfoAsync(new RecipeInfo { Id = recipe.Id, ImageCount = 2, FinishedDishImageIndex = finishedDishImageIndex });
            await store.WriteRecipeJsonAsync(recipe.Id, RecipeJson);
            if (hero is not null) await store.SaveHeroImageAsync(recipe.Id, new MemoryStream(hero));
        });
        return recipe.Id;
    }

    private Task<Guid> CaptureAsync(Guid recipeId, string tier) =>
        RunAsync("recipe-import", new() { ["recipeId"] = recipeId.ToString(), ["executionTier"] = tier });

    private Task<Guid> RegenerateAsync(Guid recipeId) =>
        RunAsync("recipe-hero-regeneration", new() { ["recipeId"] = recipeId.ToString() });

    private async Task<Guid> RunAsync(string workflowId, Dictionary<string, string> parameters)
    {
        var instance = await _host.InScopeAsync(services => services.GetRequiredService<IWorkflowOrchestrator>().TriggerAsync(workflowId, parameters));
        await RunWorkflowsAsync();
        return instance.Id;
    }

    private async Task RunWorkflowsAsync()
    {
        while (await _host.QueryAsync(db => db.WorkflowTasks.AsNoTracking()
            .Where(x => x.Status == TaskStatus.Pending && x.ScheduledAt == null)
            .FirstOrDefaultAsync()) is { } task)
        {
            if (task.ProcessorName is "GenerateHero" or "SyncRecipe" or "RecipeReady") await _host.ExecuteAsync(task.TaskId);
            else await CompleteAsync(task);
        }
    }

    private Task CompleteAsync(WorkflowTask task) => _host.InScopeAsync(async services =>
    {
        var db = services.GetRequiredService<RecipeDbContext>();
        await db.WorkflowTasks.Where(x => x.TaskId == task.TaskId).ExecuteUpdateAsync(x => x.SetProperty(t => t.Status, TaskStatus.Completed));
        await services.GetRequiredService<RecipeApi.Services.Workflow.WorkflowCompletionReconciler>()
            .HandleTaskCompletionAsync(task.InstanceId, db, CancellationToken.None);
    });

    private async Task SubmitAsync()
    {
        await _host.FlushAsync();
        await _host.TickAsync();
        Assert.NotEmpty(_host.Gemini.Sent);
    }

    private async Task FinishAsync(Func<GeminiBatchRequest, GeminiBatchResult> answer)
    {
        _host.Gemini.Answer = answer;
        _host.Gemini.Complete();
        await _host.TickAsync();
    }

    private static GeminiBatchResult Plated(GeminiBatchRequest request) =>
        Read(request, Answer(ImagePart(ThoughtPicture, thought: true), ImagePart(BatchPicture)));

    private static GeminiBatchResult Read(GeminiBatchRequest request, string answer) =>
        GeminiBatchJsonl.ReadContentResult($$"""{"key":"{{request.Key}}",{{answer[1..]}}""");

    private static string Answer(params string[] parts) =>
        $$$$"""{"response":{"candidates":[{"content":{"parts":[{{{{string.Join(',', parts)}}}}]}}]}}""";

    private static string ImagePart(byte[] image, bool thought = false) =>
        JsonSerializer.Serialize(new { thought, inlineData = new { mimeType = "image/jpeg", data = Convert.ToBase64String(image) } });

    private async Task AssertFailedAsync(Guid workflowId, string reason)
    {
        var item = Assert.Single(await ItemsAsync());
        Assert.Equal(AiBatchItemStatus.Failed, item.Status);
        Assert.Contains(reason, item.ErrorMessage);
        Assert.Equal(TaskStatus.Failed, await StatusAsync(workflowId, "GenerateHero"));
        Assert.Equal(WorkflowStatus.Paused, await WorkflowStatusAsync(workflowId));
        Assert.DoesNotContain("hero_updated", _events.Names);
        Assert.Empty(_live.Requests);
    }

    private Task<Recipe> RecipeAsync(Guid recipeId) => _host.QueryAsync(db => db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId));

    private Task<List<AiBatchJobItem>> ItemsAsync() =>
        _host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob).ToListAsync());

    private Task<TaskStatus> StatusAsync(Guid workflowId, string processor) => _host.QueryAsync(db =>
        db.WorkflowTasks.Where(x => x.InstanceId == workflowId && x.ProcessorName == processor).Select(x => x.Status).SingleAsync());

    private Task<Guid> TaskIdAsync(Guid workflowId, string processor) => _host.QueryAsync(db =>
        db.WorkflowTasks.Where(x => x.InstanceId == workflowId && x.ProcessorName == processor).Select(x => x.TaskId).SingleAsync());

    private Task<WorkflowStatus> WorkflowStatusAsync(Guid workflowId) =>
        _host.QueryAsync(db => db.WorkflowInstances.Where(x => x.Id == workflowId).Select(x => x.Status).SingleAsync());

    private Task ExecuteSqlAsync(string sql) => _host.QueryAsync(db => db.Database.ExecuteSqlRawAsync(sql));

    private Task StoreAsync(Func<IRecipeStore, Task> work) => work(_host.App.Services.GetRequiredService<IRecipeStore>());

    private async Task<byte[]?> HeroAsync(Guid recipeId) =>
        await ReadAsync(await _host.App.Services.GetRequiredService<IRecipeStore>().ReadHeroImageAsync(recipeId));

    private async Task<byte[]?> OriginalAsync(Guid recipeId) =>
        await ReadAsync(await _host.App.Services.GetRequiredService<IRecipeStore>().ReadOriginalImageAsync(recipeId, 0));

    private static async Task<byte[]?> ReadAsync((Stream Stream, string ContentType)? image)
    {
        if (image is not { } found) return null;
        await using var source = found.Stream;
        using var copy = new MemoryStream();
        await source.CopyToAsync(copy);
        return copy.ToArray();
    }

    private IEnumerable<string> RecipeFiles(Guid recipeId) =>
        Directory.GetFiles(Path.Combine(_host.App.Services.GetRequiredService<RecipesRootResolver>().Root, recipeId.ToString()))
            .Select(x => Path.GetFileName(x)).Order();

    [Fact]
    public async Task LiveAndBatchRequestsAskForTheSameImageSize()
    {
        var recipeId = await AddRecipeAsync();
        await CaptureAsync(recipeId, CapturePace.Fast);

        var live = JsonDocument.Parse(Assert.Single(_live.Requests)).RootElement.GetProperty("generationConfig").GetProperty("imageConfig");
        using var batch = new MemoryStream();
        GeminiBatchJsonl.WriteRequest(batch, new GeminiBatchRequest("k", "prompt"));
        var queued = JsonDocument.Parse(batch.ToArray().AsSpan(0, (int)batch.Length - 1).ToArray()).RootElement
            .GetProperty("request").GetProperty("generationConfig").GetProperty("imageConfig");

        Assert.Equal("2K", live.GetProperty("imageSize").GetString());
        Assert.Equal("1:1", live.GetProperty("aspectRatio").GetString());
        Assert.Equal(live.GetRawText(), queued.GetRawText());
    }

    private static void AssertLiveHero(byte[]? hero) => TestHeroPictures.AssertSavedHero(hero, 400, 400, SKColors.Purple);

    private static void AssertBatchHero(byte[]? hero)
    {
        Assert.NotNull(hero);
        using var data = SKData.CreateCopy(hero);
        using var codec = SKCodec.Create(data);
        Assert.Equal((SKEncodedImageFormat.Webp, 768, 768), (codec.EncodedFormat, codec.Info.Width, codec.Info.Height));
        using var bitmap = SKBitmap.Decode(codec);
        var middle = bitmap.GetPixel(384, 384);
        Assert.True(middle.Green > 100 && middle.Red < 40 && middle.Blue < 40, $"The hero is {middle}, not the final batch image.");
    }

    private static byte[] Picture(SKColor color, int width, int height)
    {
        using var bitmap = new SKBitmap(width, height);
        bitmap.Erase(color);
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return encoded.ToArray();
    }

    private sealed class LiveImages(byte[] hero)
    {
        public byte[]? Hero { get; set; } = hero;
        public List<string> Requests { get; } = [];

        public HttpMessageHandler Connect() => new Handler(this);

        private sealed class Handler(LiveImages images) : HttpMessageHandler
        {
            protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            {
                images.Requests.Add(await request.Content!.ReadAsStringAsync(ct));
                var part = images.Hero is null ? """{"text":"I cannot plate that."}""" : ImagePart(images.Hero);
                using var answer = JsonDocument.Parse(Answer(part));
                return new(HttpStatusCode.OK)
                {
                    Content = new StringContent(answer.RootElement.GetProperty("response").GetRawText(), Encoding.UTF8, "application/json")
                };
            }
        }
    }

    private sealed class EventLog
    {
        public List<(string Name, JsonElement Data)> Frames { get; } = [];
        public IEnumerable<string> Names => Frames.Select(x => x.Name);
        public Func<Task> BeforeWrite { get; set; } = () => Task.CompletedTask;

        public SseConnectionManager Connect()
        {
            var connections = new SseConnectionManager();
            var context = new DefaultHttpContext();
            context.Response.Body = new Body(this);
            connections.AddConnection(context.Response);
            return connections;
        }

        private sealed class Body(EventLog log) : MemoryStream
        {
            public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken ct = default)
            {
                await log.BeforeWrite();
                var lines = Encoding.UTF8.GetString(buffer.Span).Split('\n');
                using var data = JsonDocument.Parse(lines[1]["data: ".Length..]);
                log.Frames.Add((lines[0]["event: ".Length..], data.RootElement.Clone()));
            }
        }
    }

    private sealed class InterruptedStream : MemoryStream
    {
        public override async Task CopyToAsync(Stream destination, int bufferSize, CancellationToken ct)
        {
            await destination.WriteAsync(new byte[100], ct);
            throw new IOException("The disk went away.");
        }
    }
}
