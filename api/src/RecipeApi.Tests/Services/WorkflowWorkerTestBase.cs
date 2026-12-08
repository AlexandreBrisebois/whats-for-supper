using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Workflow;
using Xunit;

namespace RecipeApi.Tests.Services;


public abstract class WorkflowWorkerTestBase : IAsyncLifetime, IDisposable
{
    private protected readonly RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock _clock = new() { UtcNow = new DateTimeOffset(2026, 10, 12, 12, 0, 0, TimeSpan.Zero) };

    protected readonly RecipeDbContext _db;
    protected readonly WorkflowWorker _worker;
    protected readonly IServiceProvider _serviceProvider;
    protected readonly CancellationTokenSource _cts;
    protected readonly List<string> _executedProcessorNames;
    protected readonly string _dbName = $"WorkflowWorkerTest_{Guid.NewGuid():N}";
    private bool _disposed;

    protected WorkflowWorkerTestBase()
    {
        _executedProcessorNames = [];

        var services = new ServiceCollection();

        // Add configuration with WorkflowThrottle and WorkflowRetry settings
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowThrottle:GenerateHero"] = "2",
                ["WorkflowThrottle:Default"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        // In-memory database for testing — use a constant name so all DbContext instances
        // created from this service provider use the SAME shared in-memory database store
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(_dbName));

        // Register mock processors
        services.AddScoped<IWorkflowProcessor>(sp => new MockWorkflowProcessor("ExtractRecipe", _executedProcessorNames));
        services.AddScoped<IWorkflowProcessor>(sp => new MockWorkflowProcessor("GenerateHero", _executedProcessorNames));
        services.AddScoped<IWorkflowProcessor>(sp => new MockWorkflowProcessor("SyncRecipe", _executedProcessorNames));

        services.AddSingleton<WorkflowRootResolver>();
        services.AddLogging(opts =>
        {
            opts.SetMinimumLevel(LogLevel.Debug);
            opts.AddConsole();
        });

        _serviceProvider = services.BuildServiceProvider();
        _db = _serviceProvider.GetRequiredService<RecipeDbContext>();
        _cts = new CancellationTokenSource();

        var loggerFactory = _serviceProvider.GetRequiredService<ILoggerFactory>();
        var logger = loggerFactory.CreateLogger<WorkflowWorker>();
        var scopeFactory = _serviceProvider.GetRequiredService<IServiceScopeFactory>();

        _worker = new WorkflowWorker(_clock, scopeFactory, logger, new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));
    }

    public async Task InitializeAsync()
    {
        await _db.Database.EnsureCreatedAsync();
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _cts.Dispose();
        _worker.Dispose();
        await _db.DisposeAsync();
        if (_serviceProvider is IAsyncDisposable asyncDisposable)
        {
            await asyncDisposable.DisposeAsync();
        }
        else if (_serviceProvider is IDisposable disposable)
        {
            disposable.Dispose();
        }
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _cts.Dispose();
            _worker.Dispose();
            _db.Dispose();
            (_serviceProvider as IDisposable)?.Dispose();
        }
    }

    // Synthetic processor tests still accept their complete command before dispatch.
    // This helper seeds only disposable fixture recipes; no capture is made by Worker.
    protected async Task AcceptLaunchAsync(RecipeDbContext db)
    {
        var storage = new InMemoryStorageProvider();
        var instances = db.ChangeTracker.Entries<WorkflowInstance>()
            .Where(x => x.State == EntityState.Added).Select(x => x.Entity).ToArray();
        foreach (var instance in instances)
        {
            var parameters = System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(instance.Parameters ?? "{}")!;
            if (instance.Tasks.Any(x => x.ProcessorName is "ExtractRecipe" or "GenerateHero"))
            {
                if (!parameters.TryGetValue("recipeId", out var value) || !Guid.TryParse(value, out var id))
                { id = Guid.NewGuid(); parameters["recipeId"] = id.ToString(); }
                if (await db.Recipes.FindAsync(id) is null)
                    db.Recipes.Add(new Recipe { Id = id, Name = "Worker fixture" });
                await storage.SaveAsync("recipes", $"{id}/recipe.info",
                    System.Text.Json.JsonSerializer.Serialize(new RecipeInfo { Id = id }, JsonDefaults.CamelCase));
            }
            instance.Parameters = System.Text.Json.JsonSerializer.Serialize(parameters);
        }
        await db.SaveChangesAsync();
    }

}

public class MockWorkflowProcessor(string processorName, List<string> executedNames) : IWorkflowProcessor
{
    public string ProcessorName => processorName;

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        // Simulate processing delay
        await Task.Delay(100, ct);
        executedNames.Add(processorName);
        return new { Message = $"Executed {processorName}" };
    }
}

/// <summary>
/// Throwing processor for testing error handling.
/// </summary>
public class ThrowingWorkflowProcessor(string processorName, Exception toThrow, int delayMs = 0) : IWorkflowProcessor
{
    public string ProcessorName => processorName;

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        if (delayMs > 0) await Task.Delay(delayMs, ct);
        throw toThrow;
    }
}

/// <summary>
/// Captures <see cref="IScheduleEventPublisher.PublishRecipeFailedAsync"/> calls for assertion in tests.
/// All other publisher methods are no-ops.
/// </summary>
public class CapturingEventPublisher(
    List<(Guid RecipeId, string ErrorMessage, string FailedStep, object? PartialData)> captured)
    : IScheduleEventPublisher
{
    public Task PublishSlotUpdatedAsync(DateOnly date, int status, RecipeApi.Dto.SupperPlanDto plan, string? excludeConnectionId = null, Guid? occurrenceId = null, long revision = 0) => Task.CompletedTask;
    public Task PublishWeekUpdatedAsync(RecipeApi.Dto.ScheduleDays schedule, string? excludeConnectionId = null) => Task.CompletedTask;
    public Task PublishVoteUpdatedAsync(Guid recipeId, int voteCount, string? excludeConnectionId = null) => Task.CompletedTask;
    public Task PublishSmartDefaultsUpdatedAsync(int weekOffset, RecipeApi.Dto.SmartDefaultsDto defaults, string? excludeConnectionId = null) => Task.CompletedTask;
    public Task PublishFillTheGapInvalidatedAsync(int weekOffset, DateOnly weekStartDate, string? excludeConnectionId = null) => Task.CompletedTask;
    public Task PublishAllSuggestionsInvalidatedAsync() => Task.CompletedTask;
    public Task PublishRecipeReadyAsync(Guid recipeId, string name, string? imageUrl, string? excludeConnectionId = null, bool isSuspectedDuplicate = false) => Task.CompletedTask;

    public Task PublishRecipeFailedAsync(Guid recipeId, Guid workflowInstanceId, string errorMessage, string failedStep, object? partialData, string? excludeConnectionId = null)
    {
        captured.Add((recipeId, errorMessage, failedStep, partialData));
        return Task.CompletedTask;
    }

    public Task PublishGroceryUpdatedAsync(int weekOffset, Dictionary<string, bool> groceryState, DateOnly weekStartDate, string? excludeConnectionId = null) => Task.CompletedTask;
}
