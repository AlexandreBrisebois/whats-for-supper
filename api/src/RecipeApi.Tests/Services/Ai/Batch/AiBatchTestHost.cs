using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using RecipeApi.Data;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Workflow;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Workflow;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Ai.Batch;

internal sealed class AiBatchTestHost : IAsyncDisposable
{
    public static readonly DateTimeOffset Start = new(2026, 12, 16, 18, 0, 0, TimeSpan.Zero);

    private AiBatchTestHost(RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock clock) => Clock = clock;

    public RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock Clock { get; }
    public FakeGeminiBatchClient Gemini { get; } = new();
    public RecordingBatchResultHandler Results { get; } = new(AiBatchJobKind.HeroImage);
    public DelegatingProcessor Hero { get; } = new("GenerateHero");
    public TestWebApplicationFactory App { get; private set; } = null!;

    public static async Task<AiBatchTestHost> CreateAsync(Action<IServiceCollection>? configure = null, bool demo = false)
    {
        var host = new AiBatchTestHost(new() { UtcNow = Start });
        host.App = await TestWebApplicationFactory.CreateWithAuthAsync(
            host.Clock,
            demo ? new() { ["DEMO_MODE"] = "true" } : null,
            configureServices: services =>
            {
                services.AddSingleton<AiExceptionHandler>();
                services.Configure<WorkflowRetryOptions>(_ => { });
                services.AddSingleton<WorkflowFailureNotifier>();
                services.AddSingleton<WorkflowCompletionReconciler>();
                services.AddSingleton<WorkflowZombieReaper>();
                services.AddSingleton<WorkflowTaskExecutor>();
                services.AddSingleton<IWorkflowProcessor>(host.Hero);
                services.AddAiBatchProcessing();
                services.Remove(services.Single(x => x.ImplementationType == typeof(HeroImageBatchResultHandler)));
                services.RemoveAll<IHostedService>();
                services.AddSingleton<IGeminiBatchClient>(host.Gemini);
                services.AddSingleton<IBatchResultHandler>(host.Results);
                configure?.Invoke(services);
            });
        return host;
    }

    public ValueTask DisposeAsync() => App.DisposeAsync();

    public async Task<T> InScopeAsync<T>(Func<IServiceProvider, Task<T>> work)
    {
        await using var scope = App.Services.CreateAsyncScope();
        return await work(scope.ServiceProvider);
    }

    public Task InScopeAsync(Func<IServiceProvider, Task> work) =>
        InScopeAsync(async services =>
        {
            await work(services);
            return true;
        });

    public Task<T> QueryAsync<T>(Func<RecipeDbContext, Task<T>> query) =>
        InScopeAsync(services => query(services.GetRequiredService<RecipeDbContext>()));

    public Task<WorkflowTask> TaskAsync(Guid taskId) =>
        QueryAsync(db => db.WorkflowTasks.AsNoTracking().Include(x => x.Instance).SingleAsync(x => x.TaskId == taskId));

    public Task<AiBatchJobItem> ItemAsync(Guid itemId) =>
        QueryAsync(db => db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob).SingleAsync(x => x.Id == itemId));

    public Task<BatchDeferredResult?> EnqueueAsync(AiBatchEnqueueRequest request) =>
        InScopeAsync(services => services.GetRequiredService<AiBatchCoordinatorService>().EnqueueAsync(request));

    public Task<AiBatchFlushResult> FlushAsync() =>
        InScopeAsync(services => services.GetRequiredService<AiBatchCoordinatorService>().FlushCollectingBucketsAsync());

    public Task<AiBatchPromotionResult> PromoteAsync(Guid workflowInstanceId) =>
        InScopeAsync(services => services.GetRequiredService<AiBatchCoordinatorService>().PromoteRecipeToLiveAsync(workflowInstanceId));

    public Task<bool> TickAsync() =>
        InScopeAsync(services => services.GetRequiredService<AiBatchProcessor>().RunOnceAsync(CancellationToken.None));

    public async Task<(BatchCapture Capture, Guid ItemId)> AddSubmittedCaptureAsync()
    {
        var capture = await AddCaptureAsync();
        var itemId = (await EnqueueAsync(HeroRequest(capture)))!.ItemId;
        Hero.Handler = _ => Task.FromResult<object?>(new BatchDeferredResult(itemId));
        await ExecuteAsync(capture.HeroTaskId);
        await FlushAsync();
        await TickAsync();
        return (capture, itemId);
    }

    public Task<List<AiBatchJob>> JobsAsync() =>
        QueryAsync(db => db.AiBatchJobs.AsNoTracking().OrderBy(x => x.CreatedAt).ToListAsync());

    public static AiBatchEnqueueRequest HeroRequest(BatchCapture capture) =>
        new(AiBatchJobKind.HeroImage, "models/hero", AiBatchCoalescingProfile.DeferredCapture, capture.RecipeId, "Plate it")
        {
            WorkflowInstanceId = capture.InstanceId,
            WorkflowTaskId = capture.HeroTaskId
        };

    public static AiBatchEnqueueRequest EmbeddingRequest(Guid recipeId, string fingerprint = "f1") =>
        new(AiBatchJobKind.Embeddings, "embedding", AiBatchCoalescingProfile.Bulk, recipeId, "Chili with beans")
        {
            SourceFingerprint = fingerprint
        };

    public Task ExecuteAsync(Guid taskId) => InScopeAsync(async services =>
    {
        using var throttle = new SemaphoreSlim(1, 1);
        var task = await services.GetRequiredService<RecipeDbContext>().WorkflowTasks.AsNoTracking().SingleAsync(x => x.TaskId == taskId);
        await services.GetRequiredService<WorkflowTaskExecutor>().ExecuteTaskWithThrottleAsync(task, throttle, CancellationToken.None);
    });

    public async Task<BatchCapture> AddCaptureAsync(
        string tier = CapturePace.Economy,
        TaskStatus heroStatus = TaskStatus.Pending,
        string workflowId = "recipe-import")
    {
        var recipeId = Guid.NewGuid();
        var parameters = JsonSerializer.Serialize(new { recipeId, executionTier = tier });
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = workflowId,
            Status = WorkflowStatus.Processing,
            Parameters = parameters,
            CreatedAt = Clock.UtcNow,
            UpdatedAt = Clock.UtcNow
        };
        var hero = NewTask(instance.Id, "generate_hero", "GenerateHero", heroStatus, parameters);
        var sync = NewTask(instance.Id, "sync_recipe", "SyncRecipe", TaskStatus.Waiting, parameters, "generate_hero");
        await QueryAsync(async db =>
        {
            db.Recipes.Add(new Recipe { Id = recipeId, Name = "Chili", AddedBy = App.DefaultFamilyMemberId, CreatedAt = Clock.UtcNow, UpdatedAt = Clock.UtcNow });
            db.WorkflowInstances.Add(instance);
            db.WorkflowTasks.AddRange(hero, sync);
            return await db.SaveChangesAsync();
        });
        return new(recipeId, instance.Id, hero.TaskId, sync.TaskId);
    }

    public async Task<Guid> AddItemAsync(BatchCapture capture, string itemStatus, string jobStatus)
    {
        var job = new AiBatchJob
        {
            Id = Guid.NewGuid(),
            JobKind = AiBatchJobKind.HeroImage,
            CoalescingProfile = AiBatchCoalescingProfile.DeferredCapture,
            ModelId = "models/hero",
            Status = jobStatus,
            ItemCount = 1,
            FlushAfterUtc = Clock.UtcNow.AddMinutes(10),
            CreatedAt = Clock.UtcNow,
            UpdatedAt = Clock.UtcNow
        };
        var id = Guid.NewGuid();
        await QueryAsync(async db =>
        {
            db.AiBatchJobs.Add(job);
            db.AiBatchJobItems.Add(new AiBatchJobItem
            {
                Id = id,
                BatchJobId = job.Id,
                RecipeId = capture.RecipeId,
                WorkflowInstanceId = capture.InstanceId,
                WorkflowTaskId = capture.HeroTaskId,
                ItemKey = id.ToString("N"),
                RequestPayload = """{"text":"Plate it"}""",
                Status = itemStatus,
                CreatedAt = Clock.UtcNow,
                UpdatedAt = Clock.UtcNow
            });
            return await db.SaveChangesAsync();
        });
        return id;
    }

    private WorkflowTask NewTask(Guid instanceId, string name, string processor, TaskStatus status, string payload, params string[] dependsOn) => new()
    {
        TaskId = Guid.NewGuid(),
        InstanceId = instanceId,
        TaskName = name,
        ProcessorName = processor,
        Payload = payload,
        Status = status,
        DependsOn = dependsOn,
        CreatedAt = Clock.UtcNow,
        UpdatedAt = Clock.UtcNow
    };
}

internal sealed record BatchCapture(Guid RecipeId, Guid InstanceId, Guid HeroTaskId, Guid SyncTaskId);

internal sealed class DelegatingProcessor(string name) : IWorkflowProcessor
{
    public string ProcessorName => name;
    public Func<WorkflowTask, Task<object?>> Handler { get; set; } = _ => Task.FromResult<object?>(null);
    public Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct) => Handler(task);
}

internal sealed class RecordingBatchResultHandler(string jobKind) : IBatchResultHandler
{
    public string JobKind => jobKind;
    public List<GeminiBatchResult> Handled { get; } = [];
    public Func<AiBatchJobItem, GeminiBatchResult, BatchItemOutcome> Respond { get; set; } = (_, result) =>
        result.Error is null ? BatchItemOutcome.Succeeded(new { message = "saved" }) : BatchItemOutcome.Failed(result.Error);

    public Task<BatchItemOutcome> HandleAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct)
    {
        Handled.Add(result);
        return Task.FromResult(Respond(item, result));
    }
}
