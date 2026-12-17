using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchTaskParkingTests : IAsyncLifetime
{
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await AiBatchTestHost.CreateAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task DeferredTask_ParksWithoutReleasingDownstreamSteps()
    {
        var capture = await _host.AddCaptureAsync();
        var itemId = await _host.AddItemAsync(capture, AiBatchItemStatus.Queued, AiBatchJobStatus.Collecting);
        _host.Hero.Handler = _ => Task.FromResult<object?>(new BatchDeferredResult(itemId));

        await _host.ExecuteAsync(capture.HeroTaskId);

        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.WaitingForBatch, hero.Status);
        Assert.Equal(0, hero.RetryCount);
        Assert.Null(hero.Result);
        Assert.Equal(WorkflowStatus.Processing, hero.Instance.Status);
        Assert.Equal(TaskStatus.Waiting, (await _host.TaskAsync(capture.SyncTaskId)).Status);

        var attempt = await _host.QueryAsync(db => db.WorkflowProcessorAttempts.AsNoTracking().SingleAsync(x => x.TaskId == capture.HeroTaskId));
        Assert.Contains("\"deferred\"", attempt.Outcome);
        WorkflowProcessorHistory.Validate(attempt);
    }

    [Fact]
    public async Task TaskPromotedWhileStillRunning_ReturnsToTheLiveQueueInsteadOfParking()
    {
        var capture = await _host.AddCaptureAsync();
        var itemId = await _host.AddItemAsync(capture, AiBatchItemStatus.PromotedLive, AiBatchJobStatus.Collecting);
        _host.Hero.Handler = _ => Task.FromResult<object?>(new BatchDeferredResult(itemId));

        await _host.ExecuteAsync(capture.HeroTaskId);

        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.Pending, hero.Status);
        Assert.Null(hero.ScheduledAt);
        var attempt = await _host.QueryAsync(db => db.WorkflowProcessorAttempts.AsNoTracking().SingleAsync(x => x.TaskId == capture.HeroTaskId));
        WorkflowProcessorHistory.Validate(attempt);
    }

    [Fact]
    public async Task ParkedTask_IsNeverReclaimedAsStale()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        _host.Clock.UtcNow = _host.Clock.UtcNow.AddHours(20);

        await _host.InScopeAsync(services => services.GetRequiredService<WorkflowZombieReaper>().ReapStaleTasksAsync(CancellationToken.None));

        var hero = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal(TaskStatus.WaitingForBatch, hero.Status);
        Assert.Equal(0, hero.RetryCount);
    }

    [Fact]
    public async Task WorkflowWithOnlyAParkedTaskLeft_StaysActive()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        await _host.QueryAsync(db => db.WorkflowTasks.Where(x => x.TaskId == capture.SyncTaskId).ExecuteDeleteAsync());

        await _host.InScopeAsync(services => services.GetRequiredService<WorkflowCompletionReconciler>()
            .HandleTaskCompletionAsync(capture.InstanceId, services.GetRequiredService<RecipeDbContext>(), CancellationToken.None));

        Assert.Equal(WorkflowStatus.Processing, (await _host.TaskAsync(capture.HeroTaskId)).Instance.Status);
    }

    [Fact]
    public async Task ParkedTask_IsReportedAsWaitingOnThePublishedWorkflowContract()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.WaitingForBatch);
        var hero = await _host.TaskAsync(capture.HeroTaskId);

        Assert.Equal("Waiting", WorkflowTaskDto.FromModel(hero).Status);
        Assert.Equal("Waiting", WorkflowTaskDiagnosticsDto.FromModel(hero).Status);
    }
}
