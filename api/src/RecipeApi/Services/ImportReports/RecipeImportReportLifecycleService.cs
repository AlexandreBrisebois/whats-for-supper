using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.ImportReports;

/// <summary>
/// Transitions recipe import report lifecycle state as re-import workflows start, succeed, or fail.
/// </summary>
public sealed class RecipeImportReportLifecycleService(IClock clock, RecipeDbContext db)
{
    public async Task MarkAttemptStartedAsync(Guid recipeId, Guid workflowInstanceId)
    {
        var now = clock.UtcNow;
        if (db.Database.IsRelational())
        {
            // Keep the predicate and state transition atomic; the RC1 provider cannot
            // translate primitive-array membership inside ExecuteUpdate.
            await db.Database.ExecuteSqlAsync($"""
                UPDATE recipe_import_reports
                SET status = 'reimporting', last_workflow_instance_id = {workflowInstanceId},
                    last_attempt_at = {now}, reimported_at = NULL, last_error = NULL,
                    updated_at = {now}
                WHERE recipe_id = {recipeId}
                  AND reasons && ARRAY['ingredients', 'steps']::text[]
                """);
            return;
        }

        var report = await db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == recipeId);
        if (report is null
            || (!report.Reasons.Contains("ingredients") && !report.Reasons.Contains("steps"))) return;

        RecordAttemptStarted(report, workflowInstanceId, now);
        await db.SaveChangesAsync();
    }

    internal static void AssociateLaunch(RecipeImportReport report, WorkflowInstance instance, DateTimeOffset now)
    {
        var parameters = JsonSerializer.Deserialize<Dictionary<string, string>>(instance.Parameters!);
        if (instance.WorkflowId is not ("url-import" or "recipe-import") || parameters is null
            || !parameters.TryGetValue("recipeId", out var recipe) || !Guid.TryParse(recipe, out var id) || id != report.RecipeId
            || report.Reasons.Contains("duplicate") || string.IsNullOrWhiteSpace(report.Note)
            || !report.Reasons.Any(x => x is "ingredients" or "steps")
            || !RecipeImportReportMapper.MatchesSnapshot(instance, report.Reasons, report.Note))
            throw new InvalidDataException("Report feedback differs from the accepted repair command.");
        RecordAttemptStarted(report, instance.Id, now);
    }

    internal static void AssociateManualImport(RecipeImportReport report, Guid instanceId, DateTimeOffset now)
    {
        // Ordinary reimport has always associated content reports, including
        // blank notes and mixed duplicate/content feedback. It creates no report.
        if (report.Reasons.Contains("ingredients") || report.Reasons.Contains("steps"))
            RecordAttemptStarted(report, instanceId, now);
    }

    private static void RecordAttemptStarted(RecipeImportReport report, Guid workflowInstanceId, DateTimeOffset now)
    {
        report.Status = RecipeImportReportStatus.Reimporting;
        report.LastWorkflowInstanceId = workflowInstanceId;
        report.LastAttemptAt = now;
        report.ReimportedAt = null;
        report.LastError = null;
        report.UpdatedAt = now;
    }

    public async Task MarkSucceededAsync(Guid recipeId, Guid workflowInstanceId)
    {
        var now = clock.UtcNow;
        if (db.Database.IsRelational())
        {
            await db.Database.ExecuteSqlAsync($"""
                UPDATE recipe_import_reports
                SET status = CASE WHEN 'duplicate' = ANY(reasons)
                                  THEN 'reported' ELSE 'ready_to_review' END,
                    reimported_at = {now}, last_error = NULL, updated_at = {now}
                WHERE recipe_id = {recipeId} AND last_workflow_instance_id = {workflowInstanceId}
                """);
            return;
        }

        var report = await db.RecipeImportReports.SingleOrDefaultAsync(r =>
            r.RecipeId == recipeId && r.LastWorkflowInstanceId == workflowInstanceId);
        if (report is null) return;

        report.Status = report.Reasons.Contains("duplicate")
            ? RecipeImportReportStatus.Reported
            : RecipeImportReportStatus.ReadyToReview;
        report.ReimportedAt = now;
        report.LastError = null;
        report.UpdatedAt = now;
        await db.SaveChangesAsync();
    }

    public async Task MarkFailedAsync(
        Guid recipeId,
        Guid workflowInstanceId,
        string failedStep,
        string errorSummary,
        IReadOnlyList<string>? contentReviewReasons = null)
    {
        var now = clock.UtcNow;
        var failureSummary = RecipeImportReportMapper.BuildFailureSummary(failedStep, errorSummary);
        if (await FlagContentForReviewAsync(recipeId, workflowInstanceId, failedStep, failureSummary, contentReviewReasons)) return;
        if (db.Database.IsRelational())
        {
            await db.RecipeImportReports
                .Where(report =>
                    report.RecipeId == recipeId
                    && report.LastWorkflowInstanceId == workflowInstanceId)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(report => report.Status, RecipeImportReportStatus.ReimportFailed)
                    .SetProperty(report => report.LastError, failureSummary)
                    .SetProperty(report => report.ReimportedAt, (DateTimeOffset?)null)
                    .SetProperty(report => report.UpdatedAt, now));
            return;
        }

        var report = await db.RecipeImportReports.SingleOrDefaultAsync(r =>
            r.RecipeId == recipeId && r.LastWorkflowInstanceId == workflowInstanceId);
        if (report is null) return;

        report.Status = RecipeImportReportStatus.ReimportFailed;
        report.LastError = failureSummary;
        report.ReimportedAt = null;
        report.UpdatedAt = now;
        await db.SaveChangesAsync();
    }

    private async Task<bool> FlagContentForReviewAsync(Guid recipeId, Guid workflowInstanceId,
        string failedStep, string failureSummary, IReadOnlyList<string>? reasons)
    {
        if (reasons is not { Count: > 0 } || reasons.Any(reason => reason is not ("ingredients" or "steps"))) return false;
        var recipeLock = RecipeImportReportService.GetRecipeLock(recipeId);
        await recipeLock.WaitAsync();
        try
        {
            // Existing feedback retains its original authorship and repair owner.
            if (await db.RecipeImportReports.AnyAsync(report => report.RecipeId == recipeId)) return false;
            var workflow = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(instance => instance.Id == workflowInstanceId);
            if (workflow is null || workflow.Status is not (WorkflowStatus.Failed or WorkflowStatus.Paused) ||
                workflow.WorkflowId is not ("recipe-import" or "url-import") ||
                !await db.WorkflowTasks.AnyAsync(task => task.InstanceId == workflowInstanceId && task.TaskName == failedStep &&
                    task.ProcessorName == "ExtractRecipe" && task.Status == RecipeApi.Models.TaskStatus.Failed)) return false;
            using var parameters = JsonDocument.Parse(workflow.Parameters ?? "{}");
            if (!(parameters.RootElement.TryGetProperty("recipeId", out var capturedId) || parameters.RootElement.TryGetProperty("RecipeId", out capturedId)) ||
                capturedId.ValueKind != JsonValueKind.String || !Guid.TryParse(capturedId.GetString(), out var id) || id != recipeId) return false;
            var recipe = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(recipe => recipe.Id == recipeId && recipe.DeletedAt == null);
            if (recipe is null || recipe.IsReady || !CaptureFailureService.HasRetainedRecipeContent(recipe)) return false;
            var now = clock.UtcNow;
            db.RecipeImportReports.Add(new RecipeImportReport
            {
                RecipeId = recipeId,
                Reasons = reasons.Distinct().Order(StringComparer.Ordinal).ToArray(),
                Note = RecipeImportReportMapper.ReviewExplanation(reasons),
                Status = RecipeImportReportStatus.ReadyToReview,
                LastWorkflowInstanceId = workflowInstanceId,
                LastError = failureSummary,
                LastAttemptAt = workflow.CreatedAt,
                CreatedAt = now,
                UpdatedAt = now
            });
            await db.SaveChangesAsync();
            return true;
        }
        finally { recipeLock.Release(); }
    }
}
