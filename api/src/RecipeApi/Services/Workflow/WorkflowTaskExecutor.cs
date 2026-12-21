using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Workflow;
using RecipeApi.Workflow.Exceptions;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Workflow;

public sealed class WorkflowTaskExecutor(
    IClock clock,
    IServiceScopeFactory scopeFactory,
    ILogger<WorkflowTaskExecutor> logger,
    AiExceptionHandler aiExceptionHandler,
    IOptions<WorkflowRetryOptions> retryOptions,
    WorkflowCompletionReconciler completionReconciler,
    WorkflowFailureNotifier failureNotifier)
{
    private readonly RetryScheduler _retryScheduler = new(retryOptions.Value);
    private readonly int _maxRetries = retryOptions.Value.MaxRetries;

    public async Task ExecuteTaskWithThrottleAsync(WorkflowTask task, SemaphoreSlim throttle, CancellationToken ct)
    {
        try
        {
            await throttle.WaitAsync(ct);

            try
            {
                using var taskScope = scopeFactory.CreateScope();
                var services = taskScope.ServiceProvider;
                var db = services.GetRequiredService<RecipeDbContext>();
                await using var recoveryLease = task.ProcessorName is not ("CaptureDemoState" or "RestoreDemoState")
                    && services.GetService<RecoveryBoundary>() is { } recovery
                    ? await recovery.EnterAsync(RecoveryAccess.Write, ct) : null;
                await using var executionLease = await WorkflowExecutionLease.EnterAsync(db, task.TaskId, wait: false, ct);
                if (executionLease is null) return;
                await ProcessTaskAsync(task, db, ct);
            }
            finally
            {
                throttle.Release();
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Error executing task {TaskId} with processor {ProcessorName}",
                task.TaskId, task.ProcessorName);
        }
    }

    private async Task ProcessTaskAsync(WorkflowTask task, RecipeDbContext db, CancellationToken ct)
    {
        WorkflowProcessorAttempt? attempt = null;
        var processorReturned = false;
        string? returnedResult = null;
        try
        {
            var instance = await db.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
                .SingleOrDefaultAsync(x => x.Id == task.InstanceId, ct);
            var refreshedTask = instance?.Tasks.SingleOrDefault(x => x.TaskId == task.TaskId)
                ?? throw new InvalidOperationException($"Task {task.TaskId} not found");
            refreshedTask.Instance = instance!;

            if (refreshedTask.Status != TaskStatus.Pending
                || refreshedTask.Instance is null
                || refreshedTask.Instance.Status == WorkflowStatus.Paused
                || refreshedTask.ProcessorName is UrlCaptureInitialization.ProcessorName
                    or RecipeFollowupInitialization.ProcessorName) return;
            task = refreshedTask;

            if (task.ScheduledAt > clock.UtcNow)
            {
                logger.LogInformation("Task {TaskId} ({ProcessorName}) was rescheduled while waiting for throttle slot. Skipping execution.",
                    task.TaskId, task.ProcessorName);
                return;
            }

            if (await db.WorkflowResetIntents.AnyAsync(x => x.TaskId == task.TaskId && x.AppliedAt == null, ct)) return;

            task.Instance = null!;
            db.WorkflowTasks.Attach(task);

            attempt = WorkflowProcessorHistory.Begin(db, task, instance!, clock.UtcNow);
            task.Status = TaskStatus.Processing;
            task.UpdatedAt = clock.UtcNow;
            task.ErrorMessage = null;
            task.StackTrace = null;
            try { await db.SaveChangesAsync(ct); }
            catch (Exception admissionEx)
            {
                logger.LogError(admissionEx, "Processor admission was not acknowledged for task {TaskId}", task.TaskId);
                return;
            }

            logger.LogInformation("Processing task {TaskId} with processor {ProcessorName}",
                task.TaskId, task.ProcessorName);

            using var executionScope = scopeFactory.CreateScope();
            var processors = executionScope.ServiceProvider
                .GetServices<IWorkflowProcessor>()
                .ToList();

            var processor = processors.FirstOrDefault(p => p.ProcessorName == task.ProcessorName);
            if (processor == null)
            {
                throw new InvalidOperationException(
                    $"No processor found for '{task.ProcessorName}'. Available: {string.Join(", ", processors.Select(p => p.ProcessorName))}");
            }

            var result = await processor.ExecuteAsync(task, ct);
            if (result is BatchDeferredResult deferred)
            {
                await ParkForBatchAsync(task, attempt, deferred, db, ct);
                return;
            }

            returnedResult = result is null ? null : JsonSerializer.Serialize(result, JsonDefaults.CamelCase);
            processorReturned = true;

            task.Status = TaskStatus.Completed;
            task.UpdatedAt = clock.UtcNow;

            if (result != null)
            {
                task.Result = returnedResult;
            }

            try
            {
                await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "succeeded", processorReturned, returnedResult, clock.UtcNow, ct);
                await db.SaveChangesAsync(ct);
            }
            catch (Exception outcomeEx)
            {
                logger.LogError(outcomeEx, "Processor outcome was not acknowledged for task {TaskId}", task.TaskId);
                try
                {
                    var committed = await db.WorkflowProcessorAttempts.AsNoTracking()
                        .SingleOrDefaultAsync(x => x.Id == attempt.Id, CancellationToken.None);
                    if (committed?.Outcome is not null && committed.RequestHash == attempt.RequestHash
                        && committed.OutcomeHash == attempt.OutcomeHash)
                    {
                        WorkflowProcessorHistory.Validate(committed);
                        await db.Entry(task).ReloadAsync(CancellationToken.None);
                        await db.Entry(attempt).ReloadAsync(CancellationToken.None);
                        if (task.Status == TaskStatus.Completed)
                            await completionReconciler.HandleTaskCompletionAsync(task.InstanceId, db, CancellationToken.None);
                    }
                }
                catch (Exception readbackEx)
                {
                    logger.LogWarning(readbackEx, "Processor outcome readback remains unresolved for task {TaskId}", task.TaskId);
                }
                return;
            }

            await completionReconciler.HandleTaskCompletionAsync(task.InstanceId, db, ct);

            logger.LogInformation("Completed task {TaskId} with processor {ProcessorName}",
                task.TaskId, task.ProcessorName);
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested)
        {
            if (task.Status == TaskStatus.Processing)
            {
                try
                {
                    task.Status = TaskStatus.Pending;
                    task.UpdatedAt = clock.UtcNow;
                    await db.SaveChangesAsync(CancellationToken.None);
                }
                catch (Exception resetEx)
                {
                    logger.LogWarning(resetEx, "Failed to reset cancelled task {TaskId} back to Pending", task.TaskId);
                }
            }
            throw;
        }
        catch (Exception ex) when (!AiCapabilityService.IsHardFailure(ex) && (ex is TransientWorkflowException || aiExceptionHandler.IsTransient(ex) || Is429Exception(ex)) && task.RetryCount < _maxRetries)
        {
            var is429 = Is429Exception(ex);
            var failureType = is429 ? "rate-limit" : "transient";
            task.RetryCount++;
            task.Status = TaskStatus.Pending;
            task.ScheduledAt = _retryScheduler.ComputeNextScheduledAt(task.RetryCount, clock.UtcNow);
            task.ErrorMessage = ex.Message;
            task.UpdatedAt = clock.UtcNow;

            var isQuietWindow = task.RetryCount > retryOptions.Value.RetryScheduleMinutes.Length;
            var quietWindowLabel = isQuietWindow ? " [quiet-window]" : "";

            logger.LogWarning(ex,
                "Task {TaskId} ({ProcessorName}) {FailureType} failure, retry {Retry}/{Max}, next at {ScheduledAt}{QuietWindow}",
                task.TaskId, task.ProcessorName, failureType, task.RetryCount, _maxRetries, task.ScheduledAt, quietWindowLabel);

            try
            {
                if (attempt is not null)
                    await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "retry", processorReturned, returnedResult, clock.UtcNow, ct);
                await db.SaveChangesAsync(ct);
            }
            catch (Exception saveEx)
            {
                logger.LogError(saveEx, "Failed to save retry state for primary task {TaskId}. Task may be stuck.", task.TaskId);
                return;
            }

            if (is429)
            {
                await StaggerPendingTasksAsync(task, db, ct);
            }
        }
        catch (Exception ex)
        {
            await RecordAiFailureAsync(ex);

            logger.LogError(ex, "Fatal failure on task {TaskId} ({ProcessorName}), retries exhausted after {RetryCount}: {Message}",
                task.TaskId, task.ProcessorName, task.RetryCount, ex.Message);

            task.Status = TaskStatus.Failed;

            var aiError = aiExceptionHandler.MapException(ex);
            task.ErrorMessage = aiError.ToString();
            task.StackTrace = ex.StackTrace;
            task.UpdatedAt = clock.UtcNow;

            try
            {
                if (attempt is not null)
                    await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "failed", processorReturned, returnedResult, clock.UtcNow, ct);
                await db.SaveChangesAsync(ct);
            }
            catch (Exception saveEx)
            {
                logger.LogError(saveEx, "Failed to save fatal error state for task {TaskId}. Task may be stuck in Processing.", task.TaskId);
                return;
            }

            try
            {
                var instance = task.Instance
                    ?? await db.WorkflowInstances.FindAsync([task.InstanceId], ct);
                if (instance != null)
                {
                    instance.Status = WorkflowStatus.Paused;
                    instance.UpdatedAt = clock.UtcNow;
                    await db.SaveChangesAsync(ct);

                    await failureNotifier.NotifyFailureAsync(instance, task, ex, db, ct);
                }
            }
            catch (Exception instanceEx)
            {
                logger.LogWarning(instanceEx, "Failed to pause instance {InstanceId} for failed task {TaskId}. This is non-fatal.", task.InstanceId, task.TaskId);
            }
        }
    }

    private async Task ParkForBatchAsync(WorkflowTask task, WorkflowProcessorAttempt attempt,
        BatchDeferredResult deferred, RecipeDbContext db, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var recipeId = await db.AiBatchJobItems.Where(x => x.Id == deferred.ItemId).Select(x => x.RecipeId).SingleOrDefaultAsync(ct);
        await AiBatchLocks.LockRecipeAsync(db, recipeId, ct);
        var waiting = await db.AiBatchJobItems.AnyAsync(x => x.Id == deferred.ItemId && AiBatchItemStatus.Open.Contains(x.Status), ct);

        task.Status = waiting ? TaskStatus.WaitingForBatch : TaskStatus.Pending;
        task.ScheduledAt = null;
        task.UpdatedAt = clock.UtcNow;
        await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "deferred", false, null, clock.UtcNow, ct);
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);

        logger.LogInformation("Deferred task {TaskId} ({ProcessorName}) to batch item {BatchItemId}: {Status}",
            task.TaskId, task.ProcessorName, deferred.ItemId, task.Status);
    }

    private async Task StaggerPendingTasksAsync(WorkflowTask failedTask, RecipeDbContext db, CancellationToken ct)
    {
        try
        {
            var otherTasks = await db.WorkflowTasks
                .Where(t => t.ProcessorName == failedTask.ProcessorName && t.Status == TaskStatus.Pending && t.TaskId != failedTask.TaskId)
                .Where(WorkflowThrottle.InTier(WorkflowThrottle.EconomyTaskId is not null))
                .OrderBy(t => t.ScheduledAt)
                .ToListAsync(ct);

            if (otherTasks.Any())
            {
                var staggerTime = failedTask.ScheduledAt ?? clock.UtcNow;
                foreach (var t in otherTasks)
                {
                    staggerTime = staggerTime.AddMinutes(1);
                    t.ScheduledAt = staggerTime;
                    t.UpdatedAt = clock.UtcNow;
                }

                await db.SaveChangesAsync(ct);
                logger.LogInformation("Proactively rescheduled {Count} other pending tasks of type {ProcessorName} with 1-minute staggering",
                    otherTasks.Count, failedTask.ProcessorName);
            }
        }
        catch (Exception rescheduleEx)
        {
            logger.LogWarning(rescheduleEx, "Failed to proactively reschedule other tasks of type {ProcessorName}. This is non-fatal.", failedTask.ProcessorName);
        }
    }

    private async Task RecordAiFailureAsync(Exception ex)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var aiCapability = scope.ServiceProvider.GetService<IAiCapabilityService>();
            if (aiCapability is not null)
            {
                await aiCapability.RecordExceptionAsync(ex, CancellationToken.None);
            }
        }
        catch (Exception recordEx)
        {
            logger.LogWarning(recordEx, "Failed to record AI capability failure.");
        }
    }

    private static bool Is429Exception(Exception ex) =>
        !AiCapabilityService.IsHardFailure(ex)
        && (ex is HttpRequestException { StatusCode: HttpStatusCode.TooManyRequests }
            || ex.Message.Contains("429", StringComparison.OrdinalIgnoreCase)
            || ex.Message.Contains("high demand", StringComparison.OrdinalIgnoreCase)
            || ex.Message.Contains("TooManyRequests", StringComparison.OrdinalIgnoreCase));
}
