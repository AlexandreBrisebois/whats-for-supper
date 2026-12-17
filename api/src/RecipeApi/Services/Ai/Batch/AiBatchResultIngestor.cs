using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Workflow;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Ai.Batch;

public sealed class AiBatchResultIngestor(
    RecipeDbContext db,
    IClock clock,
    IEnumerable<IBatchResultHandler> handlers,
    WorkflowCompletionReconciler completionReconciler,
    WorkflowFailureNotifier failureNotifier,
    ILogger<AiBatchResultIngestor> logger)
{
    public async Task IngestAsync(AiBatchJob job, GeminiBatchJobState state, IAsyncEnumerable<GeminiBatchResult> results, CancellationToken ct)
    {
        var expected = await db.AiBatchJobItems.AsNoTracking().Include(x => x.BatchJob)
            .Where(x => x.BatchJobId == job.Id && x.Status == AiBatchItemStatus.Submitted)
            .ToDictionaryAsync(x => x.ItemKey, ct);
        await foreach (var result in results.WithCancellation(ct))
            if (expected.Remove(result.Key, out var item))
                await ApplyAsync(item, result, ct);

        var missing = state.ErrorMessage ?? (state.Status is AiBatchJobStatus.Succeeded or AiBatchJobStatus.PartiallySucceeded
            ? "Gemini returned no result for this item."
            : $"Gemini batch job {state.Status}.");
        foreach (var item in expected.Values)
            await ApplyAsync(item, new(item.ItemKey) { Error = missing }, ct);

        await CloseAsync(job, state, ct);
    }

    private async Task ApplyAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct)
    {
        await using var lease = item.WorkflowTaskId is { } taskId
            ? await WorkflowExecutionLease.EnterAsync(db, taskId, wait: false, ct)
            : null;
        if (item.WorkflowTaskId is not null && lease is null)
        {
            logger.LogInformation("Task {TaskId} is still executing; batch item {BatchItemId} waits for the next poll", item.WorkflowTaskId, item.Id);
            return;
        }

        try
        {
            var handler = handlers.SingleOrDefault(x => x.JobKind == item.BatchJob.JobKind)
                ?? throw new InvalidOperationException($"No batch result handler is registered for '{item.BatchJob.JobKind}'.");
            await SettleAsync(item.Id, current => handler.HandleAsync(current, result, ct), ct);
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogError(ex, "Batch item {BatchItemId} for recipe {RecipeId} could not be saved", item.Id, item.RecipeId);
            await SettleAsync(item.Id, _ => Task.FromResult(BatchItemOutcome.Failed(ex.Message)), ct);
        }
    }

    private async Task SettleAsync(Guid itemId, Func<AiBatchJobItem, Task<BatchItemOutcome>> handle, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var recipeId = await db.AiBatchJobItems.Where(x => x.Id == itemId).Select(x => x.RecipeId).SingleOrDefaultAsync(ct);
        await AiBatchLocks.LockRecipeAsync(db, recipeId, ct);
        var item = await db.AiBatchJobItems.SingleOrDefaultAsync(x => x.Id == itemId && x.Status == AiBatchItemStatus.Submitted, ct);
        if (item is null) return;

        var task = item.WorkflowTaskId is null
            ? null
            : await db.WorkflowTasks.Include(x => x.Instance).SingleAsync(x => x.TaskId == item.WorkflowTaskId, ct);
        var isSettled = task?.Status is TaskStatus.Completed or TaskStatus.Failed;
        var outcome = isSettled ? BatchItemOutcome.Superseded() : await handle(item);

        item.Status = outcome.Status;
        item.ErrorMessage = outcome.Error;
        item.UpdatedAt = clock.UtcNow;
        if (task is not null && !isSettled) ApplyToTask(task, outcome);
        await db.SaveChangesAsync(ct);
        if (task?.Status == TaskStatus.Completed) await completionReconciler.HandleTaskCompletionAsync(task.InstanceId, db, ct);
        await transaction.CommitAsync(ct);

        logger.LogInformation("Batch item {BatchItemId} for recipe {RecipeId} settled as {Status}", item.Id, item.RecipeId, item.Status);
        if (outcome.Error is not null && task is not null)
            await failureNotifier.NotifyFailureAsync(task.Instance, task, new InvalidOperationException(outcome.Error), db, ct);
        if (outcome.AfterCommit is { } afterCommit) await NotifyAsync(item.Id, afterCommit, ct);
    }

    private void ApplyToTask(WorkflowTask task, BatchItemOutcome outcome)
    {
        task.UpdatedAt = clock.UtcNow;
        if (outcome.Error is null)
        {
            task.Status = TaskStatus.Completed;
            if (outcome.TaskResult is not null) task.Result = JsonSerializer.Serialize(outcome.TaskResult, JsonDefaults.CamelCase);
            return;
        }

        task.Status = TaskStatus.Failed;
        task.ErrorMessage = outcome.Error;
        task.Instance.Status = WorkflowStatus.Paused;
        task.Instance.UpdatedAt = clock.UtcNow;
    }

    private async Task NotifyAsync(Guid itemId, Func<CancellationToken, Task> afterCommit, CancellationToken ct)
    {
        try { await afterCommit(ct); }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Follow-up notification for settled batch item {BatchItemId} failed", itemId);
        }
    }

    private async Task CloseAsync(AiBatchJob job, GeminiBatchJobState state, CancellationToken ct)
    {
        var counts = await db.AiBatchJobItems.Where(x => x.BatchJobId == job.Id)
            .GroupBy(x => x.Status).Select(x => new { x.Key, Count = x.Count() })
            .ToDictionaryAsync(x => x.Key, x => x.Count, ct);
        if (counts.ContainsKey(AiBatchItemStatus.Submitted)) return;

        var succeeded = counts.GetValueOrDefault(AiBatchItemStatus.Succeeded);
        var failed = counts.GetValueOrDefault(AiBatchItemStatus.Failed);
        var status = state.Status == AiBatchJobStatus.Succeeded && failed > 0 ? AiBatchJobStatus.PartiallySucceeded : state.Status;
        var now = clock.UtcNow;
        await db.AiBatchJobs.Where(x => x.Id == job.Id).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.Status, status)
            .SetProperty(j => j.OutputFileName, state.OutputFileName)
            .SetProperty(j => j.ErrorMessage, state.ErrorMessage)
            .SetProperty(j => j.SucceededCount, succeeded)
            .SetProperty(j => j.FailedCount, failed)
            .SetProperty(j => j.CompletedAt, now)
            .SetProperty(j => j.UpdatedAt, now), ct);
        logger.LogInformation(
            "Batch job {BatchJobId} ({JobKind}, {ExternalJobName}) closed as {Status}: {SucceededCount} succeeded, {FailedCount} failed in {DurationMs} ms",
            job.Id, job.JobKind, job.ExternalJobName, status, succeeded, failed, (long)(now - job.CreatedAt).TotalMilliseconds);
    }
}
