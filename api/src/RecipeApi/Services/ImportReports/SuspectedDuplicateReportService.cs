using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.ImportReports;

public sealed class SuspectedDuplicateReportService
{
    private readonly IClock _clock;
    private readonly RecipeDbContext _db;
    private readonly ILogger<SuspectedDuplicateReportService>? _logger;

    public SuspectedDuplicateReportService(IClock clock, RecipeDbContext db)
        : this(clock, db, null)
    {
    }

    public SuspectedDuplicateReportService(
        IClock clock,
        RecipeDbContext db,
        ILogger<SuspectedDuplicateReportService>? logger)
    {
        _clock = clock;
        _db = db;
        _logger = logger;
    }

    public async Task<bool> FlagSuspectedDuplicateIfNoneAsync(Guid recipeId, CancellationToken ct = default)
    {
        var recipeLock = RecipeImportReportService.GetRecipeLock(recipeId);
        await recipeLock.WaitAsync(ct);
        try
        {
            var existingReport = await _db.RecipeImportReports.AsNoTracking()
                .SingleOrDefaultAsync(r => r.RecipeId == recipeId, ct);
            if (existingReport is not null)
                return existingReport.Reasons.Contains("duplicate");

            var recipe = await _db.Recipes.AsNoTracking()
                .SingleOrDefaultAsync(r => r.Id == recipeId && r.DeletedAt == null && r.IsReady, ct);
            if (recipe is null)
                return false;

            var match = await DuplicateRecipeDetector.FindBestMatchAsync(_db, recipe, ct);
            if (match is null)
                return false;

            var now = _clock.UtcNow;
            var report = new RecipeImportReport
            {
                RecipeId = recipeId,
                Reasons = ["duplicate"],
                Note = null,
                Status = RecipeImportReportStatus.Reported,
                ReportedBy = null,
                UpdatedBy = null,
                LastWorkflowInstanceId = null,
                CreatedAt = now,
                UpdatedAt = now
            };
            _db.RecipeImportReports.Add(report);
            try
            {
                await _db.SaveChangesAsync(ct);
                _logger?.LogInformation(
                    "Flagged recipe {RecipeId} as suspected duplicate of {CandidateRecipeId} via {MatchKind}",
                    recipeId,
                    match.RecipeId,
                    match.MatchKind);
                return true;
            }
            catch (DbUpdateException ex)
            {
                _db.Entry(report).State = EntityState.Detached;
                _logger?.LogWarning(
                    ex,
                    "Concurrent import report already exists for recipe {RecipeId}; preserving existing report",
                    recipeId);
                var raced = await _db.RecipeImportReports.AsNoTracking()
                    .SingleOrDefaultAsync(r => r.RecipeId == recipeId, ct);
                return raced?.Reasons.Contains("duplicate") ?? false;
            }
        }
        finally
        {
            recipeLock.Release();
        }
    }

    internal async Task<Guid?> ResolveSuspectedDuplicateIdAsync(
        Recipe recipe,
        RecipeImportReport? report,
        CancellationToken ct = default)
    {
        if (report is null || !report.Reasons.Contains("duplicate"))
            return null;

        var match = await DuplicateRecipeDetector.FindBestMatchAsync(_db, recipe, ct);
        return match?.RecipeId;
    }

    internal async Task RecordDismissalIfDuplicateCounterpartActiveAsync(
        Recipe recipe,
        RecipeImportReport report,
        CancellationToken ct = default)
    {
        var counterpartId = await ResolveSuspectedDuplicateIdAsync(recipe, report, ct);
        if (counterpartId is not Guid matchId)
            return;

        await DuplicateReviewDismissalStore.RecordDismissalIfCounterpartActiveAsync(
            _db,
            recipe.Id,
            matchId,
            _clock.UtcNow,
            ct);
    }
}
