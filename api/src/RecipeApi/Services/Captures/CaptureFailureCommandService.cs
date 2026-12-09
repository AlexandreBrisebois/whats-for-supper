using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Captures;

/// <summary>
/// Retries and clears failed capture workflow instances.
/// </summary>
public sealed class CaptureFailureCommandService(
    RecipeDbContext db,
    IClock clock,
    IWorkflowOrchestrator orchestrator)
{
    public async Task<CaptureFailureRetryResult> RetryAsync(Guid workflowInstanceId, CancellationToken ct = default)
    {
        var instance = await db.WorkflowInstances
            .Include(i => i.Tasks)
            .FirstOrDefaultAsync(i => i.Id == workflowInstanceId, ct);

        if (instance is null) return CaptureFailureRetryResult.NotFound;
        if (!CaptureActivityReader.IsFailedCapture(instance)) return CaptureFailureRetryResult.NotFailedCapture;

        if (UrlCaptureInitialization.IsPending(instance))
        {
            var initialized = await orchestrator.InitializeUrlCaptureAsync(instance.Id, ct);
            if (initialized is null) return CaptureFailureRetryResult.NotFound;
            return UrlCaptureInitialization.IsPending(initialized)
                ? CaptureFailureRetryResult.NotFailedCapture
                : CaptureFailureRetryResult.Queued;
        }

        if (RecipeFollowupInitialization.IsPending(instance))
        {
            var initialized = await orchestrator.InitializeRecipeFollowupAsync(instance.Id, ct);
            if (initialized is null) return CaptureFailureRetryResult.NotFound;
            return RecipeFollowupInitialization.IsPending(initialized)
                ? CaptureFailureRetryResult.NotFailedCapture
                : CaptureFailureRetryResult.Queued;
        }

        var failedTask = CaptureActivityReader.GetFailedTask(instance);
        if (failedTask is null) return CaptureFailureRetryResult.NotFailedCapture;

        failedTask.Status = Models.TaskStatus.Pending;
        failedTask.ScheduledAt = clock.UtcNow;
        failedTask.ErrorMessage = null;
        failedTask.StackTrace = null;
        failedTask.UpdatedAt = clock.UtcNow;

        instance.Status = WorkflowStatus.Processing;
        instance.UpdatedAt = clock.UtcNow;

        await db.SaveChangesAsync(ct);
        return CaptureFailureRetryResult.Queued;
    }

    public async Task<CaptureFailureClearResult> ClearAsync(Guid workflowInstanceId, Guid? requestedBy = null, CancellationToken ct = default)
    {
        // Match publication's leading supper-input boundary before workflow/recipe rows.
        await using var transaction = await SupperServingsService.BeginAsync(db, ct)
            ?? await db.Database.BeginTransactionAsync(ct);
        Guid? recipeId = null;
        Guid? commandId = null;
        try
        {
            var instance = await WorkflowLifecycle.LoadLockedAsync(db, workflowInstanceId, ct);

            if (instance is null) return new(CaptureFailureClearResultKind.NotFound);
            if (!CaptureActivityReader.IsFailedCapture(instance)) return new(CaptureFailureClearResultKind.NotFailedCapture);

            recipeId = CaptureActivityReader.TryGetRecipeId(instance.Parameters);
            if (recipeId is not null)
            {
                await RecipeRotation.LockRowAsync(db, recipeId.Value, ct);
                var recipe = await db.Recipes
                    .IgnoreQueryFilters()
                    .FirstOrDefaultAsync(r => r.Id == recipeId.Value, ct);

                if (recipe is not null && !CaptureFailureService.ShouldRetainRecipe(db, recipe))
                {
                    recipe.DeletedAt ??= clock.UtcNow;
                    recipe.DeletedBy ??= requestedBy;
                    recipe.DeleteNote = $"failed-capture-clear workflowInstanceId={workflowInstanceId}";
                    recipe.IsDiscoverable = false;
                    recipe.UpdatedAt = clock.UtcNow;
                }
            }

            var command = new MaintenanceCommand
            {
                Id = Guid.NewGuid(),
                CommandType = CaptureFailureService.DeleteFailedCaptureResidueCommand,
                Status = "pending",
                Payload = JsonSerializer.Serialize(new
                {
                    recipeId,
                    workflowInstanceId,
                    sourceWorkflowId = instance.WorkflowId,
                    reason = "user-cleared-failed-capture",
                }, JsonDefaults.CamelCase),
                RequestedBy = requestedBy,
                CreatedAt = clock.UtcNow,
            };

            commandId = command.Id;
            db.MaintenanceCommands.Add(command);
            await WorkflowLifecycle.RetainAsync(db, instance, "cleared", command.Id, clock.UtcNow, ct, command);
            db.WorkflowInstances.Remove(instance);
            await db.SaveChangesAsync(ct);

            await transaction.CommitAsync(ct);
            return new(CaptureFailureClearResultKind.Cleared, command.Id);
        }
        catch
        {
            try { await transaction.RollbackAsync(CancellationToken.None); } catch { /* Preserve an uncertain committed outcome. */ }
            await transaction.DisposeAsync();
            await WorkflowLifecycle.ReloadAttemptAsync(db, workflowInstanceId, commandId, recipeId);
            throw;
        }
    }
}
