using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Workflow;

public sealed class WorkflowResumeService(
    RecipeDbContext db,
    IClock clock,
    IWorkflowOrchestrator orchestrator,
    ILogger<WorkflowResumeService> logger)
{
    private const string OverwritesData = "overwrites_data";
    private const string NoFailedTask = "no_failed_task";
    private const string Busy = "busy";
    private const string NotResumable = "not_resumable";

    private static readonly HashSet<string> OverwritingWorkflows =
        ["db-restore", "db-disaster-recovery", "demo-capture", "demo-restore", "recipes-import", "sync-from-disk"];

    private static readonly HashSet<string> OverwritingProcessors =
        ["RestoreDatabase", "CaptureDemoState", "RestoreDemoState", "ImportRecipes", "SyncFromDisk"];

    private sealed record Outcome(int ResumedTasks, string? SkipReason = null);

    public async Task<WorkflowResumeResultDto> ResumePausedAsync(CancellationToken ct)
    {
        var paused = await db.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
            .Where(x => x.Status == WorkflowStatus.Paused)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .ToListAsync(ct);

        var resumedWorkflows = 0;
        var resumedTasks = 0;
        var skipped = new List<WorkflowResumeSkippedDto>();
        foreach (var instance in paused)
        {
            var outcome = await ResumeSafelyAsync(instance, ct);
            resumedTasks += outcome.ResumedTasks;
            if (outcome.ResumedTasks > 0) resumedWorkflows++;
            if (outcome.SkipReason is { } reason)
                skipped.Add(new() { InstanceId = instance.Id, WorkflowId = instance.WorkflowId, Reason = reason });
        }

        logger.LogInformation("Resumed {TaskCount} tasks in {WorkflowCount} paused workflows; skipped {SkippedCount}",
            resumedTasks, resumedWorkflows, skipped.Count);
        return new() { ResumedWorkflows = resumedWorkflows, ResumedTasks = resumedTasks, Skipped = skipped };
    }

    private async Task<Outcome> ResumeSafelyAsync(WorkflowInstance instance, CancellationToken ct)
    {
        if (OverwritesStoredData(instance)) return new(0, OverwritesData);
        try
        {
            if (UrlCaptureInitialization.IsPending(instance))
                return Initialized(await orchestrator.InitializeUrlCaptureAsync(instance.Id, ct), UrlCaptureInitialization.IsPending);
            if (RecipeFollowupInitialization.IsPending(instance))
                return Initialized(await orchestrator.InitializeRecipeFollowupAsync(instance.Id, ct), RecipeFollowupInitialization.IsPending);
        }
        catch (Exception ex) when (IsRejected(ex))
        {
            LogRejected(ex, instance);
            return new(0, NotResumable);
        }
        finally
        {
            db.ChangeTracker.Clear();
        }

        var failedTaskIds = instance.Tasks.Where(x => x.Status == TaskStatus.Failed)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.TaskId).Select(x => x.TaskId).ToArray();
        if (failedTaskIds.Length == 0) return new(0, NoFailedTask);

        var resumed = 0;
        string? skipReason = null;
        foreach (var taskId in failedTaskIds)
        {
            try
            {
                if (await ResetFailedTaskAsync(instance.Id, taskId, ct)) resumed++;
                else skipReason = Busy;
            }
            catch (Exception ex) when (IsRejected(ex))
            {
                LogRejected(ex, instance);
                skipReason = NotResumable;
            }
            finally
            {
                db.ChangeTracker.Clear();
            }
        }
        return new(resumed, skipReason);
    }

    private async Task<bool> ResetFailedTaskAsync(Guid instanceId, Guid taskId, CancellationToken ct)
    {
        await using var lease = await WorkflowExecutionLease.EnterAsync(db, taskId, wait: false, ct);
        if (lease is null) return false;

        Guid resetId;
        await using (var transaction = await db.Database.BeginTransactionAsync(ct))
        {
            var instance = await WorkflowLifecycle.LoadLockedAsync(db, instanceId, ct);
            var task = instance?.Tasks.SingleOrDefault(x => x.TaskId == taskId && x.Status == TaskStatus.Failed);
            if (task is null) return false;
            resetId = await WorkflowReset.RecordAsync(db, task, instance!, clock.UtcNow, ct);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
        }
        await WorkflowReset.ApplyAsync(db, resetId, clock, ct);
        return true;
    }

    private static bool OverwritesStoredData(WorkflowInstance instance) =>
        OverwritingWorkflows.Contains(instance.WorkflowId)
        || instance.Tasks.Any(x => OverwritingProcessors.Contains(x.ProcessorName));

    private static Outcome Initialized(WorkflowInstance? instance, Func<WorkflowInstance, bool> isPending) =>
        instance is null || isPending(instance) ? new(0, NotResumable) : new(1);

    private static bool IsRejected(Exception ex) =>
        ex is InvalidDataException or InvalidWorkflowException or JsonException or KeyNotFoundException;

    private void LogRejected(Exception ex, WorkflowInstance instance) =>
        logger.LogWarning(ex, "Could not resume paused workflow {InstanceId} ({WorkflowId})", instance.Id, instance.WorkflowId);
}
