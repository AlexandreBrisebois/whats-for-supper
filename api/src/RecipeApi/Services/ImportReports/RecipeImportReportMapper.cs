using RecipeApi.Services.Recipes;
using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.ImportReports;

public static class RecipeImportReportMapper
{
    private const int MaxErrorLength = 2000;

    public static RecipeImportIssueDto? ToPublicDto(RecipeImportReport? report, Guid? suspectedDuplicateRecipeId = null) =>
        report is null
            ? null
            : new RecipeImportIssueDto
            {
                Reasons = report.Reasons,
                Note = report.Note,
                Status = report.Status switch
                {
                    RecipeImportReportStatus.ReadyToReview => "readyToReview",
                    RecipeImportReportStatus.DuplicateDetected => "duplicateDetected",
                    _ => "reported"
                },
                IsReimporting = report.Status == RecipeImportReportStatus.Reimporting,
                ReimportFailureMessage = report.Status == RecipeImportReportStatus.ReimportFailed
                    ? "We couldn’t re-import this recipe. Your report is saved. Add or change a detail, then Save to try again."
                    : null,
                ReimportFailureImportId = report.Status == RecipeImportReportStatus.ReimportFailed
                    ? report.LastWorkflowInstanceId
                    : null,
                SuspectedDuplicateRecipeId = suspectedDuplicateRecipeId
            };

    public static RecipeDetailResponseDto ToDetailResponse(
        Recipe recipe,
        RecipeImportReport? report,
        DateTimeOffset updatedAt,
        Guid? suspectedDuplicateRecipeId = null)
    {
        var dto = RecipeMapper.MapToDto(recipe);
        dto.ImportIssue = ToPublicDto(report, suspectedDuplicateRecipeId);
        return new RecipeDetailResponseDto
        {
            UpdatedAt = updatedAt,
            Recipe = dto
        };
    }

    public static RecipeImportReportSubmissionResponseDto ToSubmissionResponse(
        RecipeDetailResponseDto detail,
        bool reimportStarted,
        Guid? importId,
        bool reimportLaunchFailed) =>
        new()
        {
            UpdatedAt = detail.UpdatedAt,
            Recipe = detail.Recipe,
            ReimportStarted = reimportStarted,
            ImportId = importId,
            ReimportLaunchFailed = reimportLaunchFailed
        };

    public static string ReviewExplanation(IReadOnlyList<string> reasons)
    {
        var missing = reasons.Contains("ingredients") && reasons.Contains("steps") ? "ingredients and cooking steps"
            : reasons.Contains("ingredients") ? "ingredients" : "cooking steps";
        return $"The import did not provide usable {missing}. Please review and correct them.";
    }

    public static string BuildFailureSummary(string failedStep, string errorSummary)
    {
        var normalizedStep = string.Join(' ', failedStep.Split(
            (char[]?)null,
            StringSplitOptions.RemoveEmptyEntries));
        var normalizedError = string.Join(' ', errorSummary.Split(
            (char[]?)null,
            StringSplitOptions.RemoveEmptyEntries));
        var summary = $"{normalizedStep}: {normalizedError}";
        return summary.Length <= MaxErrorLength ? summary : summary[..MaxErrorLength];
    }

    public static bool IsActive(WorkflowStatus status) =>
        status is WorkflowStatus.Pending or WorkflowStatus.Processing;

    public static bool IsEligible(Recipe recipe, string[] reasons, string? note) =>
        RecipeMapper.CanReimport(recipe)
        && !reasons.Contains("duplicate")
        && (reasons.Contains("ingredients") || reasons.Contains("steps"))
        && !string.IsNullOrWhiteSpace(note);

    public static string WorkflowIdFor(Recipe recipe) => !string.IsNullOrEmpty(recipe.SourceUrl)
        ? "url-import"
        : recipe.ImageCount > 0
            ? "recipe-import"
            : throw new InvalidOperationException("Synthesized recipes cannot be reimported.");

    public static Dictionary<string, string> WorkflowParameters(Recipe recipe, string[] reasons, string? note)
    {
        var parameters = new Dictionary<string, string>
        {
            ["recipeId"] = recipe.Id.ToString(),
            ["repairReasons"] = string.Join(',', reasons),
            ["repairNote"] = note!
        };
        if (!string.IsNullOrEmpty(recipe.SourceUrl)) parameters["url"] = recipe.SourceUrl;
        return parameters;
    }

    public static bool MatchesSnapshot(WorkflowInstance workflow, string[] reasons, string? note)
    {
        var parameters = workflow.Parameters is null
            ? null
            : JsonSerializer.Deserialize<Dictionary<string, string>>(workflow.Parameters);
        return parameters is not null
            && parameters.TryGetValue("repairReasons", out var snapshotReasons)
            && parameters.TryGetValue("repairNote", out var snapshotNote)
            && string.Equals(snapshotReasons, string.Join(',', reasons), StringComparison.Ordinal)
            && string.Equals(snapshotNote, note, StringComparison.Ordinal);
    }
}
