using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Workflow;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services;

public class WorkflowWorker : BackgroundService
{
    private readonly IClock _clock;
    private readonly IServiceScopeFactory _scopeFactory;
    private readonly ILogger<WorkflowWorker> _logger;
    private readonly IOptions<WorkflowRetryOptions> _retryOptions;
    private readonly WorkflowZombieReaper _zombieReaper;
    private readonly WorkflowTaskExecutor _taskExecutor;
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _processorThrottles = new();
    private int _initialized;
    private DateTimeOffset _lastReapTime = DateTimeOffset.MinValue;
    private const int MinDelayMs = 500;
    private const int MaxDelayMs = 60_000;
    private const int ReapIntervalMinutes = 5;

    [ActivatorUtilitiesConstructor]
    public WorkflowWorker(
        IClock clock,
        IServiceScopeFactory scopeFactory,
        ILogger<WorkflowWorker> logger,
        IOptions<WorkflowRetryOptions> retryOptions,
        WorkflowZombieReaper zombieReaper,
        WorkflowTaskExecutor taskExecutor)
    {
        _clock = clock;
        _scopeFactory = scopeFactory;
        _logger = logger;
        _retryOptions = retryOptions;
        _zombieReaper = zombieReaper;
        _taskExecutor = taskExecutor;
    }

    internal WorkflowWorker(
        IClock clock,
        IServiceScopeFactory scopeFactory,
        ILogger<WorkflowWorker> logger,
        AiExceptionHandler aiExceptionHandler,
        IOptions<WorkflowRetryOptions> retryOptions)
        : this(
            clock,
            scopeFactory,
            logger,
            retryOptions,
            new WorkflowZombieReaper(clock, scopeFactory, NullLogger<WorkflowZombieReaper>.Instance),
            new WorkflowTaskExecutor(
                clock,
                scopeFactory,
                NullLogger<WorkflowTaskExecutor>.Instance,
                aiExceptionHandler,
                retryOptions,
                new WorkflowCompletionReconciler(clock, NullLogger<WorkflowCompletionReconciler>.Instance),
                new WorkflowFailureNotifier(scopeFactory, NullLogger<WorkflowFailureNotifier>.Instance)))
    {
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (Interlocked.CompareExchange(ref _initialized, 1, 0) == 0)
        {
            await InitializeThrottles();
        }

        _logger.LogInformation("WorkflowWorker started");
        await Task.WhenAll(RunLaneAsync(economy: false, stoppingToken), RunLaneAsync(economy: true, stoppingToken));
        _logger.LogInformation("WorkflowWorker stopped");
    }

    private async Task RunLaneAsync(bool economy, CancellationToken stoppingToken)
    {
        var idleCount = 0;

        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                if (!economy)
                {
                    if (_clock.UtcNow - _lastReapTime > TimeSpan.FromMinutes(ReapIntervalMinutes))
                    {
                        await ReapStaleTasksAsync(stoppingToken);
                        _lastReapTime = _clock.UtcNow;
                    }
                    await ReconcileAcceptedWorkAsync(stoppingToken);
                }

                var taskCount = await ProcessPendingTasksAsync(economy, stoppingToken);

                if (taskCount > 0)
                {
                    idleCount = 0;
                    await Task.Delay(MinDelayMs, stoppingToken);
                }
                else
                {
                    idleCount++;
                    var delay = (int)Math.Min(MinDelayMs * Math.Pow(2, idleCount), MaxDelayMs);
                    await Task.Delay(delay, stoppingToken);
                }
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Error in WorkflowWorker loop");
                await Task.Delay(1000, stoppingToken);
            }
        }
    }

    private Task InitializeThrottles()
    {
        using var scope = _scopeFactory.CreateScope();
        var services = scope.ServiceProvider;
        var configuration = services.GetRequiredService<IConfiguration>();

        var throttleConfig = configuration.GetSection("WorkflowThrottle");
        var defaultThrottle = Math.Max(1, throttleConfig.GetValue<int>("Default", 5));

        var extractLimit = Math.Max(1, throttleConfig.GetValue<int>("ExtractRecipe", 1));
        var generateHeroLimit = Math.Max(1, throttleConfig.GetValue<int>("GenerateHero", 2));
        var syncRecipeLimit = Math.Max(1, throttleConfig.GetValue<int>("SyncRecipe", defaultThrottle));

        foreach (var economy in new[] { false, true })
        {
            _processorThrottles[WorkflowThrottle.SlotName("ExtractRecipe", economy)] = new SemaphoreSlim(extractLimit, extractLimit);
            _processorThrottles[WorkflowThrottle.SlotName("GenerateHero", economy)] = new SemaphoreSlim(generateHeroLimit, generateHeroLimit);
            _processorThrottles[WorkflowThrottle.SlotName("SyncRecipe", economy)] = new SemaphoreSlim(syncRecipeLimit, syncRecipeLimit);
        }

        _logger.LogInformation("WorkflowWorker throttles initialized: ExtractRecipe={ExtractRecipe}, GenerateHero={GenerateHero}, SyncRecipe={SyncRecipe}",
            _processorThrottles["ExtractRecipe"].CurrentCount,
            _processorThrottles["GenerateHero"].CurrentCount,
            _processorThrottles["SyncRecipe"].CurrentCount);

        _logger.LogInformation(
            "WorkflowWorker retry schedule: [{Schedule}], MaxRetries={MaxRetries}, QuietWindow={Start}:00-{End}:00 UTC",
            string.Join(", ", _retryOptions.Value.RetryScheduleMinutes),
            _retryOptions.Value.MaxRetries,
            _retryOptions.Value.QuietWindowStartHour,
            _retryOptions.Value.QuietWindowEndHour);

        var schedule = _retryOptions.Value.RetryScheduleMinutes;
        for (var i = 1; i < schedule.Length; i++)
        {
            if (schedule[i] < schedule[i - 1])
            {
                _logger.LogWarning(
                    "WorkflowRetry.RetryScheduleMinutes is not monotonically non-decreasing at index {Index}: {Prev} > {Curr}. Using as-is.",
                    i, schedule[i - 1], schedule[i]);
                break;
            }
        }

        return Task.CompletedTask;
    }

    public async Task<int> ProcessPendingTasksAsync(CancellationToken ct)
    {
        await ReconcileAcceptedWorkAsync(ct);
        var picked = await Task.WhenAll(ProcessPendingTasksAsync(economy: false, ct), ProcessPendingTasksAsync(economy: true, ct));
        return picked.Sum();
    }

    private Task ReapStaleTasksAsync(CancellationToken ct) => _zombieReaper.ReapStaleTasksAsync(ct);

    private SemaphoreSlim GetOrCreateThrottle(string processorName)
    {
        return _processorThrottles.GetOrAdd(processorName, name =>
        {
            _logger.LogInformation("Created default throttle for processor {ProcessorName} with limit 5", name);
            return new SemaphoreSlim(5, 5);
        });
    }

    private async Task ReconcileAcceptedWorkAsync(CancellationToken ct)
    {
        using var scope = _scopeFactory.CreateScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<RecipeDbContext>();

        await using (var resetRecovery = services.GetService<RecoveryBoundary>() is { } resetBoundary
            ? await resetBoundary.EnterAsync(RecoveryAccess.Write, ct) : null)
            await WorkflowReset.ReconcilePendingAsync(db, _clock, ct);

        if (services.GetService<IWorkflowOrchestrator>() is not null
            || services.GetService<RecipeImportReportService>() is not null)
        {
            await using var recoveryLease = services.GetService<RecoveryBoundary>() is { } recovery
                ? await recovery.EnterAsync(RecoveryAccess.Write, ct) : null;
            if (services.GetService<RecipeImportReportService>() is { } reports)
                await reports.ReconcilePendingAsync(ct);
            if (services.GetService<IWorkflowOrchestrator>() is { } launches)
                await launches.ReconcileLaunchesAsync(ct);
        }
    }

    private async Task<int> ProcessPendingTasksAsync(bool economy, CancellationToken ct)
    {
        using var scope = _scopeFactory.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var now = _clock.UtcNow;
        List<WorkflowTask> pendingTasks = [];

        var considered = new HashSet<Guid>();
        while (pendingTasks.Count < 10)
        {
            var candidates = await ReadPendingBatchAsync(db, now, considered.ToArray(), economy, ct);
            if (candidates.Count == 0) break;
            foreach (var candidate in candidates)
            {
                considered.Add(candidate.TaskId);
                if (candidate.Instance is null) continue;
                pendingTasks.Add(candidate);
                if (pendingTasks.Count == 10) break;
            }
            if (candidates.Count < 10) break;
        }

        if (!pendingTasks.Any())
        {
            _logger.LogTrace("No pending tasks found at {Now}", now);
            return 0;
        }

        _logger.LogInformation("Picked up {TaskCount} pending tasks", pendingTasks.Count);

        await Task.WhenAll(pendingTasks.Select(task => ExecuteInLaneAsync(task, economy, ct)));

        return pendingTasks.Count;
    }

    private Task ExecuteInLaneAsync(WorkflowTask task, bool economy, CancellationToken ct)
    {
        var throttle = GetOrCreateThrottle(WorkflowThrottle.SlotName(task.ProcessorName, economy));
        return economy
            ? WorkflowThrottle.RunEconomyAsync(task.TaskId, () => _taskExecutor.ExecuteTaskWithThrottleAsync(task, throttle, ct))
            : _taskExecutor.ExecuteTaskWithThrottleAsync(task, throttle, ct);
    }

    private async Task<List<WorkflowTask>> ReadPendingBatchAsync(RecipeDbContext db,
        DateTimeOffset now, Guid[] excludedTaskIds, bool economy, CancellationToken ct)
    {
        try
        {
            return await QueryBatchWithSkipLocked(db, now, excludedTaskIds, economy, ct);
        }
        catch (Exception ex)
        {
            _logger.LogDebug(ex, "SKIP LOCKED query failed, using fallback");
            return await db.WorkflowTasks
                .Where(t => t.Status == TaskStatus.Pending &&
                            !excludedTaskIds.Contains(t.TaskId) &&
                            t.Instance != null &&
                            t.Instance.Status != WorkflowStatus.Paused &&
                            !db.WorkflowResetIntents.Any(r => r.TaskId == t.TaskId && r.AppliedAt == null) &&
                            t.ProcessorName != UrlCaptureInitialization.ProcessorName &&
                            t.ProcessorName != RecipeFollowupInitialization.ProcessorName &&
                            (t.ScheduledAt == null || t.ScheduledAt <= now))
                .Where(WorkflowThrottle.InTier(economy))
                .OrderBy(t => t.ScheduledAt)
                .Take(10)
                .Include(t => t.Instance)
                .ToListAsync(ct);
        }
    }

    private static async Task<List<WorkflowTask>> QueryBatchWithSkipLocked(
        RecipeDbContext db, DateTimeOffset now, Guid[] excludedTaskIds, bool economy, CancellationToken ct)
    {
        return await db.WorkflowTasks
            .FromSql($@"
                SELECT t.task_id, t.instance_id, t.task_name, t.processor_name, t.payload,
                       t.status, t.depends_on, t.retry_count, t.scheduled_at,
                       t.error_message, t.stack_trace, t.created_at, t.updated_at, 
                       t.result, t.child_launch_intent_id, t.reset_intent_id
                FROM workflow_tasks t
                WHERE t.status = {(int)TaskStatus.Pending}
                  AND NOT (t.task_id = ANY({excludedTaskIds}))
                  AND EXISTS (SELECT 1 FROM workflow_instances i
                              WHERE i.id = t.instance_id
                                AND i.status <> {(int)WorkflowStatus.Paused}
                                AND (COALESCE(i.parameters->>{CapturePace.ExecutionTierParameter}, '') = {CapturePace.Economy}) = {economy})
                  AND NOT EXISTS (SELECT 1 FROM workflow_reset_intents r
                                  WHERE r.task_id = t.task_id
                                    AND r.applied_at IS NULL)
                  AND t.processor_name NOT IN ({UrlCaptureInitialization.ProcessorName}, {RecipeFollowupInitialization.ProcessorName})
                  AND (t.scheduled_at IS NULL OR t.scheduled_at <= {now})
                ORDER BY t.scheduled_at ASC
                LIMIT 10
                FOR UPDATE SKIP LOCKED")
            .Include(t => t.Instance)
            .ToListAsync(ct);
    }

    public override void Dispose()
    {
        foreach (var throttle in _processorThrottles.Values)
        {
            throttle?.Dispose();
        }
        base.Dispose();
    }
}
