using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Services.Workflow;
using RecipeApi.Tests.Services.Ai;
using RecipeApi.Tests.Services.Ai.Batch;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;

public sealed class EconomyZombieReaperTests : IAsyncLifetime
{
    private static readonly TimeSpan Beat = TimeSpan.FromMinutes(5);

    private readonly EconomyTestProvider _provider = new();
    private readonly TaskCompletionSource<HttpStatusCode> _answer = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync()
    {
        _host = await AiBatchTestHost.CreateAsync(_provider.Register);
        _provider.Answer = ct => _answer.Task.WaitAsync(ct);
    }

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task RunningEconomyCall_IsNeverReclaimed()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.Processing);
        var asking = EconomyTestProvider.AskEconomyAsync(_host, capture.HeroTaskId);

        for (var beat = 0; beat < 5; beat++) await LiveForAsync(Beat, capture);
        await ReapAsync();

        var task = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal((TaskStatus.Processing, 0, AiBatchTestHost.Start + 5 * Beat), (task.Status, task.RetryCount, task.UpdatedAt));
        _answer.SetResult(HttpStatusCode.OK);
        Assert.Equal("flex", (await asking).Text);
    }

    [Fact]
    public async Task CrashedEconomyCall_IsReclaimedFifteenMinutesAfterItsLastSign()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.Processing);
        using var crash = new CancellationTokenSource();
        var asking = EconomyTestProvider.AskEconomyAsync(_host, capture.HeroTaskId, ct: crash.Token);
        await LiveForAsync(Beat, capture);
        await crash.CancelAsync();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => asking);
        await _provider.Time.WaitForTimersAsync(0);

        await PassAsync(TimeSpan.FromMinutes(15));
        Assert.Equal(TaskStatus.Processing, (await _host.TaskAsync(capture.HeroTaskId)).Status);

        await PassAsync(TimeSpan.FromSeconds(1));
        var task = await _host.TaskAsync(capture.HeroTaskId);
        Assert.Equal((TaskStatus.Pending, 1), (task.Status, task.RetryCount));
    }

    [Fact]
    public async Task FinishedTask_IsNotTouchedByALateSignOfLife()
    {
        var capture = await _host.AddCaptureAsync(heroStatus: TaskStatus.Processing);
        var asking = EconomyTestProvider.AskEconomyAsync(_host, capture.HeroTaskId);
        await LiveForAsync(Beat, capture);
        await _host.QueryAsync(db => db.WorkflowTasks.Where(x => x.TaskId == capture.HeroTaskId)
            .ExecuteUpdateAsync(x => x.SetProperty(t => t.Status, TaskStatus.Completed)));

        _host.Clock.UtcNow += Beat;
        _provider.Time.Advance(Beat);
        await _provider.Time.WaitForTimersAsync(1);

        Assert.Equal(AiBatchTestHost.Start + Beat, (await _host.TaskAsync(capture.HeroTaskId)).UpdatedAt);
        _answer.SetResult(HttpStatusCode.OK);
        await asking;
    }

    private async Task LiveForAsync(TimeSpan duration, BatchCapture capture)
    {
        await _provider.Time.WaitForTimersAsync(1);
        _host.Clock.UtcNow += duration;
        _provider.Time.Advance(duration);
        await _provider.Time.WaitForTimersAsync(1);
        Assert.Equal(_host.Clock.UtcNow, (await _host.TaskAsync(capture.HeroTaskId)).UpdatedAt);
    }

    private Task PassAsync(TimeSpan duration)
    {
        _host.Clock.UtcNow += duration;
        _provider.Time.Advance(duration);
        return ReapAsync();
    }

    private Task ReapAsync() => _host.App.Services.GetRequiredService<WorkflowZombieReaper>().ReapStaleTasksAsync(CancellationToken.None);
}
