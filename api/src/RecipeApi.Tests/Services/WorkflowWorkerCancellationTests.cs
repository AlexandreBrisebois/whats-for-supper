using RecipeApi.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;

public class WorkflowWorkerCancellationTests
{
    private readonly RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock _clock =
        new() { UtcNow = new DateTimeOffset(2026, 10, 12, 12, 0, 0, TimeSpan.Zero) };

    private sealed class CancellingProcessor(TaskCompletionSource started, CancellationTokenSource workerCts) : IWorkflowProcessor
    {
        public string ProcessorName => "ExtractRecipe";

        public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
        {
            started.TrySetResult();
            workerCts.Cancel();
            await Task.Delay(Timeout.Infinite, ct);
            return null;
        }
    }

    [Fact]
    public async Task ShutdownCancellation_ResetsTaskToPending_WithoutIncrementingRetryOrFailing()
    {
        var started = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        using var workerCts = new CancellationTokenSource();

        var services = new ServiceCollection();
        var dbName = $"CancellationTest_{Guid.NewGuid():N}";
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "2",
                ["WorkflowThrottle:GenerateHero"] = "4",
                ["WorkflowThrottle:Default"] = "5"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddDbContext<RecipeDbContext>(opts => opts.UseTestDatabase(dbName));
        services.AddScoped<IWorkflowProcessor>(_ => new CancellingProcessor(started, workerCts));
        services.AddLogging();

        using var provider = services.BuildServiceProvider();
        var db = provider.GetRequiredService<RecipeDbContext>();
        var scopeFactory = provider.GetRequiredService<IServiceScopeFactory>();

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "test-cancel",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            CreatedAt = now,
            UpdatedAt = now,
            RetryCount = 0,
            DependsOn = []
        };
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        using var worker = new WorkflowWorker(
            _clock,
            scopeFactory,
            new Mock<ILogger<WorkflowWorker>>().Object,
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions()));

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            worker.ProcessPendingTasksAsync(workerCts.Token));

        using var verifyScope = provider.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var updatedTask = await verifyDb.WorkflowTasks.SingleAsync(t => t.TaskId == task.TaskId);
        var updatedInstance = await verifyDb.WorkflowInstances.SingleAsync(i => i.Id == instance.Id);

        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(0, updatedTask.RetryCount);
        Assert.Null(updatedTask.ErrorMessage);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status);
    }

    [Theory]
    [InlineData("4", "6", "0")]
    [InlineData("0", "-2", "3")]
    public async Task InitializeThrottles_HandlesConfiguredLimitsAboveMaxOrNonPositive(
        string extractRecipe, string generateHero, string defaultLimit)
    {
        var services = new ServiceCollection();
        var dbName = $"ThrottleConfigTest_{Guid.NewGuid():N}";
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = extractRecipe,
                ["WorkflowThrottle:GenerateHero"] = generateHero,
                ["WorkflowThrottle:Default"] = defaultLimit
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddDbContext<RecipeDbContext>(opts => opts.UseTestDatabase(dbName));
        services.AddLogging();

        using var provider = services.BuildServiceProvider();
        var scopeFactory = provider.GetRequiredService<IServiceScopeFactory>();

        using var worker = new WorkflowWorker(
            _clock,
            scopeFactory,
            new Mock<ILogger<WorkflowWorker>>().Object,
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions()));

        using var cts = new CancellationTokenSource(TimeSpan.FromMilliseconds(150));
        await worker.StartAsync(cts.Token);
        await worker.StopAsync(CancellationToken.None);
    }
}
