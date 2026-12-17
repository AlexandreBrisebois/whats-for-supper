namespace RecipeApi.Services.Ai.Batch;

public sealed class AiBatchPollerHostedService(
    IServiceScopeFactory scopeFactory,
    AiBatchSignal signal,
    DemoModeOptions demoMode,
    ILogger<AiBatchPollerHostedService> logger) : BackgroundService
{
    private static readonly TimeSpan ActiveDelay = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan MaximumIdleDelay = TimeSpan.FromSeconds(300);

    internal static TimeSpan NextDelay(bool active, TimeSpan previous) =>
        active ? ActiveDelay : TimeSpan.FromTicks(Math.Min(previous.Ticks * 2, MaximumIdleDelay.Ticks));

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (demoMode.Enabled) return;

        var delay = ActiveDelay;
        while (!stoppingToken.IsCancellationRequested)
        {
            var active = true;
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                active = await scope.ServiceProvider.GetRequiredService<AiBatchProcessor>().RunOnceAsync(stoppingToken);
            }
            catch (Exception ex) when (!stoppingToken.IsCancellationRequested)
            {
                logger.LogError(ex, "AI batch poll failed");
            }

            delay = NextDelay(active, delay);
            await signal.WaitAsync(delay, stoppingToken);
        }
    }
}
