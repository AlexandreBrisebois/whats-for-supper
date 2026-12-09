using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Workflow;

/// <summary>
/// Reclaims workflow tasks stuck in Processing beyond the stale timeout.
/// </summary>
public sealed class WorkflowZombieReaper(
    IClock clock,
    IServiceScopeFactory scopeFactory,
    ILogger<WorkflowZombieReaper> logger)
{
    private const int StaleTimeoutMinutes = 15;

    public async Task ReapStaleTasksAsync(CancellationToken ct)
    {
        try
        {
            using var scope = scopeFactory.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var boundary = scope.ServiceProvider.GetService<RecoveryBoundary>();
            await using var lease = boundary?.CoordinatesWrites == true
                ? await boundary.EnterAsync(RecoveryAccess.Write, ct) : null;

            var staleThreshold = clock.UtcNow.AddMinutes(-StaleTimeoutMinutes);

            var staleTasks = await db.WorkflowTasks
                .Where(t => t.Status == TaskStatus.Processing && t.UpdatedAt < staleThreshold)
                .ToListAsync(ct);

            if (staleTasks.Any())
            {
                foreach (var task in staleTasks)
                {
                    // A slow live processor is not a zombie. Claim the same lease
                    // as dispatch/reset, then reread after any competing completion.
                    await using var executionLease = await WorkflowExecutionLease.EnterAsync(db, task.TaskId, wait: false, ct);
                    if (executionLease is null) continue;
                    await db.Entry(task).ReloadAsync(ct);
                    if (db.Entry(task).State == EntityState.Detached
                        || task.Status != TaskStatus.Processing || task.UpdatedAt >= staleThreshold
                        || await db.WorkflowResetIntents.AnyAsync(x => x.TaskId == task.TaskId && x.AppliedAt == null, ct)) continue;
                    var originalTime = task.UpdatedAt;
                    task.Status = TaskStatus.Pending;
                    task.RetryCount++;
                    task.UpdatedAt = clock.UtcNow;
                    task.ErrorMessage = $"Reclaimed by Zombie Reaper (stuck in Processing since {originalTime:u})";
                    await db.SaveChangesAsync(ct);
                }

                logger.LogInformation("Zombie Reaper inspected {Count} stale processing tasks.", staleTasks.Count);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Error occurred during Zombie Reaper execution.");
        }
    }
}
