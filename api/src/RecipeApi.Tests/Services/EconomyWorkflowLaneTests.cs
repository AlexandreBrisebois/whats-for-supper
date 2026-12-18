using System.Data.Common;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Services.Ai;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;

public sealed class EconomyWorkflowLaneTests : IAsyncLifetime
{
    private readonly EconomyTestProvider _provider = new();
    private readonly RowLocking _locking = new();
    private readonly DelegatingProcessor _extract = new("ExtractRecipe");
    private AiBatchTestHost _host = null!;
    private WorkflowWorker _worker = null!;

    public async Task InitializeAsync()
    {
        _host = await AiBatchTestHost.CreateAsync(services =>
        {
            _provider.Register(services);
            services.ConfigureDbContext<RecipeDbContext>(options => options.AddInterceptors(_locking));
            services.AddSingleton<IWorkflowProcessor>(_extract);
        });
        _worker = ActivatorUtilities.CreateInstance<WorkflowWorker>(_host.App.Services);
    }

    public async Task DisposeAsync()
    {
        _worker.Dispose();
        await _host.DisposeAsync();
    }

    [Fact]
    public async Task RunningRebuild_NeverMakesALiveCaptureWait()
    {
        var rebuilding = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var running = 0;
        _extract.Handler = async task =>
        {
            if (task.Payload!.Contains(CapturePace.Fast)) return null;
            Interlocked.Increment(ref running);
            rebuilding.TrySetResult();
            await release.Task;
            return null;
        };
        for (var recipe = 0; recipe < 12; recipe++) await AddExtractionAsync(CapturePace.Economy);

        await _worker.StartAsync(CancellationToken.None);
        try
        {
            await rebuilding.Task.WaitAsync(TimeSpan.FromSeconds(10));
            var dinner = await AddExtractionAsync(CapturePace.Fast);

            Assert.Equal(TaskStatus.Completed, await SettleAsync(dinner, TaskStatus.Completed));
            Assert.InRange(running, 1, 12);
        }
        finally
        {
            release.TrySetResult();
            await _worker.StopAsync(CancellationToken.None);
        }
    }

    [Theory]
    [InlineData(CapturePace.Economy, true, true)]
    [InlineData(CapturePace.Fast, true, false)]
    [InlineData(null, true, false)]
    [InlineData(CapturePace.Economy, false, true)]
    [InlineData(CapturePace.Fast, false, false)]
    [InlineData(null, false, false)]
    public async Task Extraction_AsksTheTierOfItsWorkflow(string? tier, bool rowLocking, bool flex)
    {
        _locking.Available = rowLocking;
        _extract.Handler = AskAsync;
        var taskId = await AddExtractionAsync(tier);

        await _worker.ProcessPendingTasksAsync(CancellationToken.None);

        Assert.Equal(TaskStatus.Completed, (await _host.TaskAsync(taskId)).Status);
        Assert.Equal((flex ? 1 : 0, flex ? 0 : 1), (_provider.FlexRequests.Count, _provider.StandardPrompts.Count));
    }

    [Theory]
    [InlineData(CapturePace.Economy, CapturePace.Economy, CapturePace.Fast)]
    [InlineData(CapturePace.Economy, CapturePace.Economy, null)]
    [InlineData(CapturePace.Fast, null, CapturePace.Economy)]
    [InlineData(null, CapturePace.Fast, CapturePace.Economy)]
    public async Task RateLimit_SpacesOutOnlyItsOwnTier(string? limited, string? sameTier, string? otherTier)
    {
        _extract.Handler = _ => throw new HttpRequestException("Rate limited", null, HttpStatusCode.TooManyRequests);
        var later = _host.Clock.UtcNow.AddHours(2);
        var retried = await AddExtractionAsync(limited);
        var next = await AddExtractionAsync(sameTier, scheduledAt: later);
        var last = await AddExtractionAsync(sameTier, scheduledAt: later.AddMinutes(30));
        var other = await AddExtractionAsync(otherTier, scheduledAt: later);

        await _worker.ProcessPendingTasksAsync(CancellationToken.None);

        var now = _host.Clock.UtcNow;
        Assert.Equal(
            [now.AddMinutes(1), now.AddMinutes(2), now.AddMinutes(3), later],
            [await ScheduleAsync(retried), await ScheduleAsync(next), await ScheduleAsync(last), await ScheduleAsync(other)]);
    }

    [Theory]
    [InlineData(HttpStatusCode.ServiceUnavailable, 120)]
    [InlineData(HttpStatusCode.TooManyRequests, 2)]
    public async Task FlexRefusal_NeverMovesALiveCapture(HttpStatusCode status, int nextRecipeMinutes)
    {
        _extract.Handler = AskAsync;
        _provider.Answer = _ => Task.FromResult(status);
        var later = _host.Clock.UtcNow.AddMinutes(120);
        var economy = await AddExtractionAsync(CapturePace.Economy);
        var nextRecipe = await AddExtractionAsync(CapturePace.Economy, scheduledAt: later);
        var dinner = await AddExtractionAsync(CapturePace.Fast, scheduledAt: later);

        await ProcessWithoutCapacityAsync();

        var task = await _host.TaskAsync(economy);
        Assert.Equal((TaskStatus.Pending, 1, _host.Clock.UtcNow.AddMinutes(1)), (task.Status, task.RetryCount, task.ScheduledAt));
        Assert.NotEqual(WorkflowStatus.Paused, task.Instance.Status);
        Assert.Equal(_host.Clock.UtcNow.AddMinutes(nextRecipeMinutes), await ScheduleAsync(nextRecipe));
        Assert.Equal(later, await ScheduleAsync(dinner));
    }

    [Fact]
    public async Task FlexWithoutCapacityOnTheLastRetry_PausesTheWorkflowInsteadOfPayingFullPrice()
    {
        _extract.Handler = AskAsync;
        _provider.Answer = _ => Task.FromResult(HttpStatusCode.ServiceUnavailable);
        var economy = await AddExtractionAsync(CapturePace.Economy, retryCount: new WorkflowRetryOptions().MaxRetries);

        await ProcessWithoutCapacityAsync();

        var task = await _host.TaskAsync(economy);
        Assert.Equal((TaskStatus.Failed, WorkflowStatus.Paused), (task.Status, task.Instance.Status));
        Assert.Empty(_provider.StandardPrompts);
    }

    private async Task ProcessWithoutCapacityAsync()
    {
        var processing = _worker.ProcessPendingTasksAsync(CancellationToken.None);
        await _provider.RunOutOfRetriesAsync();
        await processing;
    }

    private async Task<object?> AskAsync(WorkflowTask task)
    {
        await _host.App.Services.GetRequiredService<IChatClient>().GetResponseAsync("Extract the chili.");
        return null;
    }

    private async Task<Guid> AddExtractionAsync(string? tier, int retryCount = 0, DateTimeOffset? scheduledAt = null)
    {
        var recipeId = Guid.NewGuid();
        var payload = JsonSerializer.Serialize(new { recipeId, tier });
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-rebuild",
            Status = WorkflowStatus.Processing,
            Parameters = tier is null ? null : JsonSerializer.Serialize(new { recipeId, executionTier = tier }),
            CreatedAt = _host.Clock.UtcNow,
            UpdatedAt = _host.Clock.UtcNow
        };
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract_recipe",
            ProcessorName = "ExtractRecipe",
            Payload = payload,
            Status = TaskStatus.Pending,
            RetryCount = retryCount,
            ScheduledAt = scheduledAt,
            DependsOn = [],
            CreatedAt = _host.Clock.UtcNow,
            UpdatedAt = _host.Clock.UtcNow
        };
        await _host.QueryAsync(db =>
        {
            db.WorkflowInstances.Add(instance);
            db.WorkflowTasks.Add(task);
            return db.SaveChangesAsync();
        });
        return task.TaskId;
    }

    private async Task<DateTimeOffset?> ScheduleAsync(Guid taskId) => (await _host.TaskAsync(taskId)).ScheduledAt;

    private async Task<TaskStatus> SettleAsync(Guid taskId, TaskStatus expected)
    {
        var status = (await _host.TaskAsync(taskId)).Status;
        for (var attempt = 0; status != expected && attempt < 100; attempt++)
        {
            await Task.Delay(100);
            status = (await _host.TaskAsync(taskId)).Status;
        }
        return status;
    }

    private sealed class RowLocking : DbCommandInterceptor
    {
        public bool Available { get; set; } = true;

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData,
            InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default) =>
            Available || !command.CommandText.Contains("SKIP LOCKED")
                ? ValueTask.FromResult(result)
                : throw new InvalidOperationException("Row locking is unavailable.");
    }
}
