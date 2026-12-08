using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Captures;

namespace RecipeApi.Services;

public enum CaptureFailureRetryResult { Queued, AlreadyRetrying, NotFound, NotFailedCapture }
public enum CaptureFailureClearResultKind { Cleared, NotFound, NotFailedCapture }

public record CaptureFailureClearResult(CaptureFailureClearResultKind Kind, Guid? CleanupCommandId = null);

public class CaptureFailureService(
    CaptureActivityReader activityReader,
    CaptureFailureCommandService commandService)
{
    public const string DeleteFailedCaptureResidueCommand = "DeleteFailedCaptureResidue";

    public CaptureFailureService(RecipeDbContext db, IClock clock, IWorkflowOrchestrator orchestrator)
        : this(new CaptureActivityReader(db), new CaptureFailureCommandService(db, clock, orchestrator))
    {
    }

    public Task<List<CaptureFailureDto>> GetActiveFailuresAsync(CancellationToken ct = default) =>
        activityReader.GetActiveFailuresAsync(ct);

    public Task<CaptureFailureDetailsDto?> GetFailureDetailsAsync(Guid workflowInstanceId, CancellationToken ct = default) =>
        activityReader.GetFailureDetailsAsync(workflowInstanceId, ct);

    public Task<List<CaptureActivityItemDto>> GetActivityAsync(CancellationToken ct = default) =>
        activityReader.GetActivityAsync(ct);

    public Task<CaptureFailureRetryResult> RetryAsync(Guid workflowInstanceId, CancellationToken ct = default) =>
        commandService.RetryAsync(workflowInstanceId, ct);

    public Task<CaptureFailureClearResult> ClearAsync(Guid workflowInstanceId, Guid? requestedBy = null, CancellationToken ct = default) =>
        commandService.ClearAsync(workflowInstanceId, requestedBy, ct);

    internal static Guid? TryGetRecipeId(string? parameters) =>
        CaptureActivityReader.TryGetRecipeId(parameters);

    // Non-null persisted content also represents explicit human clears.
    internal static bool HasRetainedRecipeContent(Recipe recipe) =>
        recipe.Ingredients is not null || recipe.RawMetadata is not null || recipe.StructuredContent is not null;

    internal static bool ShouldRetainRecipe(Recipe recipe) => recipe.IsReady;

    internal static bool ShouldRetainRecipe(RecipeDbContext db, Recipe recipe) =>
        recipe.IsReady
        || db.RecipeImportReports.AsNoTracking()
            .Any(r => r.RecipeId == recipe.Id && r.Status == RecipeImportReportStatus.ReadyToReview);
}
