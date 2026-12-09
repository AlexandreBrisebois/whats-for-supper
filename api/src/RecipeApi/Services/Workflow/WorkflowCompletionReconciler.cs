using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Workflow;

/// <summary>
/// Reconciles task promotion and workflow instance completion after a task completes.
/// </summary>
public sealed class WorkflowCompletionReconciler(
    IClock clock,
    ILogger<WorkflowCompletionReconciler> logger)
{
    public async Task HandleTaskCompletionAsync(Guid instanceId, RecipeDbContext db, CancellationToken ct)
    {
        try
        {
            var allTasks = await db.WorkflowTasks
                .Where(t => t.InstanceId == instanceId)
                .ToListAsync(ct);

            var waitingTasks = allTasks.Where(t => t.Status == TaskStatus.Waiting).ToList();
            var completedTaskNames = allTasks
                .Where(t => t.Status == TaskStatus.Completed)
                .Select(t => t.TaskName)
                .ToHashSet();

            var anyChanges = false;

            // 1. Promote dependents
            foreach (var task in waitingTasks)
            {
                if (task.DependsOn.All(d => completedTaskNames.Contains(d)))
                {
                    task.Status = TaskStatus.Pending;
                    task.UpdatedAt = clock.UtcNow;
                    anyChanges = true;
                    logger.LogInformation("Promoted task {TaskId} ({TaskName}) from Waiting to Pending",
                        task.TaskId, task.TaskName);
                }
            }

            // 2. Check instance completion
            var hasActiveTasks = allTasks.Any(t =>
                t.Status == TaskStatus.Waiting ||
                t.Status == TaskStatus.Pending ||
                t.Status == TaskStatus.Processing);

            var hasFailedTasks = allTasks.Any(t => t.Status == TaskStatus.Failed);

            if (!hasActiveTasks)
            {
                var instance = await db.WorkflowInstances.FindAsync([instanceId], ct);
                if (instance != null)
                {
                    var targetStatus = hasFailedTasks ? WorkflowStatus.Failed : WorkflowStatus.Completed;

                    if (instance.Status != targetStatus && instance.Status != WorkflowStatus.Paused)
                    {
                        instance.Status = targetStatus;
                        instance.UpdatedAt = clock.UtcNow;
                        anyChanges = true;
                        logger.LogInformation("Workflow instance {InstanceId} marked as {Status}", instanceId, targetStatus);
                    }
                }
            }

            if (anyChanges)
            {
                await db.SaveChangesAsync(ct);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Error handling task completion for instance {InstanceId}", instanceId);
        }
    }
}
