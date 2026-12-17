using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Models;
using RecipeApi.Services.Ai.Batch;
using Xunit;
using static RecipeApi.Tests.Services.Ai.Batch.AiBatchTestHost;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchPollerHostedServiceTests
{
    [Fact]
    public void Cadence_IsOneMinuteWhileActiveAndBacksOffToFiveMinutesWhenIdle()
    {
        var delay = TimeSpan.FromSeconds(60);
        var idle = new List<double>();
        for (var i = 0; i < 4; i++) idle.Add((delay = AiBatchPollerHostedService.NextDelay(false, delay)).TotalSeconds);

        Assert.Equal([120, 240, 300, 300], idle);
        Assert.Equal(60, AiBatchPollerHostedService.NextDelay(true, delay).TotalSeconds);
    }

    [Fact]
    public async Task FlushedWork_WakesTheIdlePollerImmediately()
    {
        await using var host = await CreateAsync();
        using var poller = ActivatorUtilities.CreateInstance<AiBatchPollerHostedService>(host.App.Services);
        var submitted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        host.Gemini.BeforeCall = call =>
        {
            if (call == "create") submitted.TrySetResult();
            return Task.CompletedTask;
        };
        await poller.StartAsync(CancellationToken.None);
        try
        {
            await host.EnqueueAsync(HeroRequest(await host.AddCaptureAsync()));
            await host.FlushAsync();

            await submitted.Task.WaitAsync(TimeSpan.FromSeconds(30));
        }
        finally { await poller.StopAsync(CancellationToken.None); }
    }

    [Fact]
    public async Task ProcessingFailure_DoesNotStopThePoller()
    {
        await using var host = await CreateAsync();
        using var poller = ActivatorUtilities.CreateInstance<AiBatchPollerHostedService>(host.App.Services);
        var attempts = 0;
        var recovered = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        host.Gemini.BeforeCall = call =>
        {
            if (call != "upload") return Task.CompletedTask;
            if (Interlocked.Increment(ref attempts) == 1) throw new IOException("Disk is full");
            recovered.TrySetResult();
            return Task.CompletedTask;
        };
        await poller.StartAsync(CancellationToken.None);
        try
        {
            await host.EnqueueAsync(HeroRequest(await host.AddCaptureAsync()));
            await host.FlushAsync();
            while ((await host.JobsAsync()).Single().FlushAfterUtc != Start.AddMinutes(5)) await Task.Delay(50);
            host.Clock.UtcNow = Start.AddMinutes(5);
            host.App.Services.GetRequiredService<AiBatchSignal>().Notify();

            await recovered.Task.WaitAsync(TimeSpan.FromSeconds(30));
            Assert.Equal(AiBatchJobKind.HeroImage, (await host.JobsAsync()).Single().JobKind);
        }
        finally { await poller.StopAsync(CancellationToken.None); }
    }
}
