using System.Text.Json;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Workflow;

/// <summary>
/// Publishes failure diagnostics and SSE events when a workflow task exhausts retries
/// and reaches a fatal failure state.
/// </summary>
public sealed class WorkflowFailureNotifier(
    IServiceScopeFactory scopeFactory,
    ILogger<WorkflowFailureNotifier> logger)
{
    public async Task NotifyFailureAsync(
        WorkflowInstance instance,
        WorkflowTask failedTask,
        Exception failure,
        RecipeDbContext db,
        CancellationToken ct)
    {
        await RecordImportReportFailureAsync(instance, failedTask, failure);
        await PublishRecipeFailedEventAsync(instance, failedTask, db, ct);
    }

    private async Task PublishRecipeFailedEventAsync(
        WorkflowInstance instance,
        WorkflowTask failedTask,
        RecipeDbContext db,
        CancellationToken ct)
    {
        // Indexing runs independently of import. Its failure must not remove
        // the pending capture or offer an import Retry for a saved recipe.
        if (instance.WorkflowId == "index-recipe-search") return;

        try
        {
            var recipeId = TryGetRecipeId(instance);

            if (recipeId is null)
            {
                logger.LogWarning("WorkflowFailed: no recipeId found in instance {InstanceId} — skipping recipe_failed SSE event", instance.Id);
                return;
            }

            object? partialData = null;
            var recipe = await db.Recipes.FindAsync([recipeId.Value], ct);
            if (recipe != null)
            {
                string? imageUrl = recipe.ImageCount > 0
                    ? $"/api/recipes/{recipe.Id}/image/0"
                    : null;

                partialData = new { name = recipe.Name, imageUrl };
            }

            using var publishScope = scopeFactory.CreateScope();
            var publisher = publishScope.ServiceProvider.GetRequiredService<IScheduleEventPublisher>();

            await publisher.PublishRecipeFailedAsync(
                recipeId.Value,
                instance.Id,
                failedTask.ErrorMessage ?? "Unknown error",
                failedTask.TaskName,
                partialData);

            logger.LogInformation(
                "Published recipe_failed SSE event for recipe {RecipeId}, failed step {FailedStep}",
                recipeId.Value, failedTask.TaskName);
        }
        catch (Exception ex)
        {
            // Publishing failure must never crash the worker — log and continue
            logger.LogError(ex, "Failed to publish recipe_failed SSE event for workflow instance {InstanceId}", instance.Id);
        }
    }

    private async Task RecordImportReportFailureAsync(
        WorkflowInstance instance,
        WorkflowTask failedTask,
        Exception failure)
    {
        if (instance.WorkflowId is not ("recipe-import" or "url-import")) return;

        var recipeId = TryGetRecipeId(instance);
        if (recipeId is null) return;

        try
        {
            using var failureScope = scopeFactory.CreateScope();
            var reportService = failureScope.ServiceProvider.GetService<RecipeImportReportService>();
            if (reportService is null) return;

            await reportService.MarkFailedAsync(
                recipeId.Value,
                instance.Id,
                failedTask.TaskName,
                failedTask.ErrorMessage ?? "Unknown error",
                failedTask.ProcessorName == "ExtractRecipe" && failure is RecipeContentReviewException review ? review.Reasons : null);
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Failed to record import-report diagnostics for workflow instance {InstanceId}. This is non-fatal.",
                instance.Id);
        }
    }

    private Guid? TryGetRecipeId(WorkflowInstance instance)
    {
        if (string.IsNullOrEmpty(instance.Parameters)) return null;

        try
        {
            using var document = JsonDocument.Parse(instance.Parameters);
            if (document.RootElement.TryGetProperty("recipeId", out var idProperty)
                || document.RootElement.TryGetProperty("RecipeId", out idProperty))
            {
                return idProperty.GetGuid();
            }
        }
        catch (Exception ex)
        {
            logger.LogWarning(
                ex,
                "Could not parse recipeId from workflow instance {InstanceId} parameters",
                instance.Id);
        }

        return null;
    }
}
