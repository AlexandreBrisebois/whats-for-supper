using System.Data;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.ImportReports;

public sealed record DuplicateLibrarySweepResult(
    int CandidatePairsChecked,
    int NewlyFlagged,
    int TotalOpenDuplicateReports);

public sealed class DuplicateLibrarySweepService(
    RecipeDbContext db,
    IClock clock,
    ILogger<DuplicateLibrarySweepService> logger)
{
    private const int CandidatePairLimit = 500;
    private const double TrigramPrefilterThreshold = 0.45;

    private sealed record CandidatePair(Guid OlderId, Guid NewerId);

    public async Task<DuplicateLibrarySweepResult> SweepAsync(CancellationToken ct = default)
    {
        var candidates = await QueryCandidatePairsAsync(ct);
        if (candidates.Count == 0)
        {
            var existingCount = await CountOpenDuplicateReportsAsync(ct);
            return new DuplicateLibrarySweepResult(0, 0, existingCount);
        }

        var recipeIds = candidates
            .SelectMany(c => new[] { c.OlderId, c.NewerId })
            .Distinct()
            .ToArray();

        var recipes = await db.Recipes.AsNoTracking()
            .Where(r => recipeIds.Contains(r.Id) && r.IsReady && r.DeletedAt == null)
            .ToDictionaryAsync(r => r.Id, ct);

        var now = clock.UtcNow;
        var flaggedIds = new HashSet<Guid>();
        var newReports = new List<RecipeImportReport>();

        foreach (var pair in candidates)
        {
            if (flaggedIds.Contains(pair.NewerId))
                continue;

            if (!recipes.TryGetValue(pair.OlderId, out var older)
                || !recipes.TryGetValue(pair.NewerId, out var newer))
                continue;

            var match = DuplicateRecipeDetector.EvaluatePair(newer, older);
            if (match is null)
                continue;

            flaggedIds.Add(newer.Id);
            newReports.Add(new RecipeImportReport
            {
                RecipeId = newer.Id,
                Reasons = ["duplicate"],
                Note = null,
                Status = RecipeImportReportStatus.DuplicateDetected,
                ReportedBy = null,
                UpdatedBy = null,
                LastWorkflowInstanceId = null,
                CreatedAt = now,
                UpdatedAt = now
            });
        }

        var newlyFlagged = 0;
        if (newReports.Count > 0)
        {
            db.RecipeImportReports.AddRange(newReports);
            try
            {
                await db.SaveChangesAsync(ct);
                newlyFlagged = newReports.Count;
            }
            catch (DbUpdateException ex)
            {
                logger.LogWarning(ex, "Batch duplicate report insert encountered concurrent writes; retrying individually.");
                foreach (var report in newReports)
                    db.Entry(report).State = EntityState.Detached;

                foreach (var report in newReports)
                {
                    if (await db.RecipeImportReports.AsNoTracking().AnyAsync(r => r.RecipeId == report.RecipeId, ct))
                        continue;

                    db.RecipeImportReports.Add(report);
                    try
                    {
                        await db.SaveChangesAsync(ct);
                        newlyFlagged++;
                    }
                    catch (DbUpdateException)
                    {
                        db.Entry(report).State = EntityState.Detached;
                    }
                }
            }
        }

        var totalOpen = await CountOpenDuplicateReportsAsync(ct);
        logger.LogInformation(
            "Dreaming duplicate sweep completed: candidatePairs={Candidates}, newlyFlagged={Flagged}, totalOpenDuplicates={Total}",
            candidates.Count,
            newlyFlagged,
            totalOpen);

        return new DuplicateLibrarySweepResult(candidates.Count, newlyFlagged, totalOpen);
    }

    private async Task<int> CountOpenDuplicateReportsAsync(CancellationToken ct) =>
        await db.Database
            .SqlQueryRaw<int>("SELECT COUNT(*)::int AS \"Value\" FROM recipe_import_reports WHERE 'duplicate' = ANY(reasons)")
            .SingleAsync(ct);

    private async Task<List<CandidatePair>> QueryCandidatePairsAsync(CancellationToken ct)
    {
        var connection = db.Database.GetDbConnection();
        var shouldClose = connection.State != ConnectionState.Open;
        if (shouldClose)
            await connection.OpenAsync(ct);

        try
        {
            await using var cmd = connection.CreateCommand();
            cmd.CommandText = """
                SELECT
                    older.id AS older_id,
                    newer.id AS newer_id
                FROM recipes older
                JOIN recipes newer
                  ON older.id <> newer.id
                 AND (older.created_at < newer.created_at
                      OR (older.created_at = newer.created_at AND older.id < newer.id))
                WHERE older.is_ready = TRUE
                  AND older.deleted_at IS NULL
                  AND newer.is_ready = TRUE
                  AND newer.deleted_at IS NULL
                  AND NOT EXISTS (
                      SELECT 1 FROM recipe_import_reports rir
                      WHERE rir.recipe_id = newer.id
                  )
                  AND NOT EXISTS (
                      SELECT 1 FROM duplicate_review_dismissals d
                      WHERE d.recipe_a_id = LEAST(older.id, newer.id)
                        AND d.recipe_b_id = GREATEST(older.id, newer.id)
                  )
                  AND (
                      (
                          older.source_url IS NOT NULL
                          AND newer.source_url IS NOT NULL
                          AND split_part(rtrim(lower(trim(older.source_url)), '/'), '?', 1)
                            = split_part(rtrim(lower(trim(newer.source_url)), '/'), '?', 1)
                      )
                      OR (
                          older.name IS NOT NULL
                          AND newer.name IS NOT NULL
                          AND lower(trim(older.name)) = lower(trim(newer.name))
                      )
                      OR (
                          older.name IS NOT NULL
                          AND newer.name IS NOT NULL
                          AND lower(older.name) % lower(newer.name)
                          AND similarity(lower(older.name), lower(newer.name)) >= @trgmThreshold
                      )
                  )
                ORDER BY newer.created_at DESC, newer.id DESC, older.created_at ASC, older.id ASC
                LIMIT @pairLimit
                """;
            cmd.Parameters.Add(new NpgsqlParameter("trgmThreshold", TrigramPrefilterThreshold));
            cmd.Parameters.Add(new NpgsqlParameter("pairLimit", CandidatePairLimit));

            var pairs = new List<CandidatePair>();
            await using var reader = await cmd.ExecuteReaderAsync(ct);
            while (await reader.ReadAsync(ct))
            {
                pairs.Add(new CandidatePair(reader.GetGuid(0), reader.GetGuid(1)));
            }
            return pairs;
        }
        finally
        {
            if (shouldClose)
                await connection.CloseAsync();
        }
    }
}
