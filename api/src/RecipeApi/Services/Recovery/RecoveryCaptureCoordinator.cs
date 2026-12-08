using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Captures consistent, durable recovery snapshots (and demo baselines) into a staged directory
/// before atomically publishing them.
/// </summary>
internal static class RecoveryCaptureCoordinator
{
    internal static async Task<RecoveryResult> CaptureToAsync(
        RecoverySnapshotService service,
        RecipeDbContext db,
        RecipesRootResolver recipes,
        IConfiguration configuration,
        IClock clock,
        RecoveryBoundary boundary,
        FoodVocabularyStore vocabulary,
        HouseholdFoodOverrideStore foodOverrides,
        IRecoveryCheckpoint checkpoint,
        string root,
        bool demo,
        CancellationToken ct)
    {
        var tables = RecoverySnapshotReader.CurrentTables(demo);
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Snapshot, ct);
        using var binding = boundary.BindLease(lease);

        // Snapshot metadata is regenerated from authoritative rows. Until file
        // delivery has finished, those regenerated files are neither its captured
        // baseline nor its exact candidate. Require reconciliation first rather
        // than publish a snapshot with an obligation it cannot faithfully resume.
        if (await db.RecipePhysicalDeletions.AsNoTracking().AnyAsync(x => x.CompletedAt == null, ct))
            throw new RecoveryBusyException("Complete or reconcile pending recipe physical retirement before taking a snapshot.");
        if (await db.RecipeFilePublications.AsNoTracking().AnyAsync(x => !x.Delivered, ct))
            throw new RecoveryBusyException("Complete or reconcile pending recipe file publication before taking a snapshot.");

        using var duration = CancellationTokenSource.CreateLinkedTokenSource(ct);
        duration.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Recovery:MaxFreezeSeconds", 30), 1, 3600)));
        ct = duration.Token;

        Directory.CreateDirectory(root);
        var id = Guid.NewGuid();
        var stage = Path.Combine(root, ".pending-" + id.ToString("N"));
        var target = Path.Combine(root, id.ToString("N"));
        Directory.CreateDirectory(stage);

        try
        {
            await using var connection = await service.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);

            var lockedTables = string.Join(',', tables.Concat(RecoveryVocabularyCoordinator.VocabularyObservationTables).Distinct(StringComparer.Ordinal));
            await RecoverySnapshotService.ScalarAsync(connection, "LOCK TABLE " + lockedTables + " IN SHARE MODE", ct);
            if (checkpoint is not null) await checkpoint.ReachedAsync("capture-locked", ct);
            if (demo) await RecoveryDemoBaselineCoordinator.ValidateDemoInventoryAsync(vocabulary, connection, ct, currentFormat: true);

            await CaptureSnapshotContentAsync(connection, db, recipes, stage, tables, demo, null, ct);
            await RecoveryVocabularyCoordinator.CaptureVocabularyAsync(vocabulary, foodOverrides, recipes, stage, id, demo, ct);

            var files = new List<RecoveryFile>();
            foreach (var path in RecoverySnapshotService.SafeFiles(stage).Order(StringComparer.Ordinal))
                files.Add(await RecoverySnapshotService.InventoryAsync(stage, path, ct));

            var schemaTables = demo ? RecoveryDemoBaselineCoordinator.CurrentDemoDispositions.Keys.Order(StringComparer.Ordinal).ToArray() : tables;
            var schema = await RecoverySnapshotService.SchemaAsync(connection, ct, schemaTables);
            await RecoverySnapshotService.WriteAsync(
                Path.Combine(stage, "manifest.json"),
                new RecoveryManifest(demo ? 4 : 3, id, clock.UtcNow, schema, tables, files.ToArray()),
                ct);

            await transaction.CommitAsync(ct);
            if (checkpoint is not null) await checkpoint.ReachedAsync("export-staged", ct);
            ct.ThrowIfCancellationRequested();

            RecoveryDurability.FlushTree(stage, ct);
            Directory.Move(stage, target);
            RecoveryDurability.Flush(root);
            return new("completed", "Independent snapshot published; copy to a separate failure domain for disk-loss protection.", id);
        }
        finally
        {
            if (Directory.Exists(stage))
                Directory.Delete(stage, true);
        }
    }

    private static async Task CaptureSnapshotContentAsync(
        NpgsqlConnection connection,
        RecipeDbContext db,
        RecipesRootResolver recipes,
        string stage,
        string[] tables,
        bool demo,
        Guid? fallbackHistoryGeneration,
        CancellationToken ct)
    {
        Directory.CreateDirectory(Path.Combine(stage, "tables"));
        Directory.CreateDirectory(Path.Combine(stage, "recipes"));

        foreach (var table in tables)
        {
            var rows = await RecoverySnapshotService.ScalarAsync(connection, $"SELECT coalesce(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]')::text FROM {table} t", ct);
            if (demo) rows = RecoveryDemoBaselineCoordinator.NormalizeDemoRows(table, rows, currentFormat: true);
            await File.WriteAllTextAsync(Path.Combine(stage, "tables", table + ".json"), rows, ct);
        }

        using (var household = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(stage, "tables", "recipes.json"), ct)))
        {
            foreach (var row in household.RootElement.EnumerateArray())
                await CopyRecipeAsync(recipes, row, stage, ct);
        }

        var history = demo
            ? new List<WeeklyHouseholdInterest>()
            : await db.WeeklyHouseholdInterests.AsNoTracking().OrderBy(r => r.WeekStartDate).ThenBy(r => r.RecipeId).ToListAsync(ct);
        var state = await db.VotingRoundStates.AsNoTracking().SingleOrDefaultAsync(ct);
        await RecoverySnapshotService.WriteAsync(
            Path.Combine(stage, "weekly-household-interest.json"),
            new { version = 1, generation = state?.HistoryGeneration ?? fallbackHistoryGeneration ?? Guid.NewGuid(), rows = history },
            ct);

        if (demo)
            await RecoverySnapshotService.WriteAsync(Path.Combine(stage, "dispositions.json"), RecoveryDemoBaselineCoordinator.CurrentDemoDispositions, ct);
    }

    private static async Task CopyRecipeAsync(RecipesRootResolver recipes, JsonElement row, string stage, CancellationToken ct)
    {
        var id = row.GetProperty("id").GetGuid();
        var source = Path.Combine(recipes.Root, id.ToString());
        var destination = Path.Combine(stage, "recipes", id.ToString());
        Directory.CreateDirectory(destination);
        RecoverySnapshotService.RejectLinks(source);

        var count = row.GetProperty("image_count").GetInt32();
        if (count < 0) throw new InvalidDataException($"Recipe {id}: invalid image count.");
        for (var index = 0; index < count; index++)
        {
            var matches = RecoverySnapshotService.ImageExtensions.Select(ext => Path.Combine(source, "original", index + ext)).Where(File.Exists).ToArray();
            if (matches.Length != 1) throw new InvalidDataException($"Recipe {id}: original/page {index} is missing or ambiguous.");
        }

        // Actual originals, PDF and hero bytes are authoritative; stale metadata/search sidecars are not.
        if (Directory.Exists(source))
        {
            foreach (var path in RecoverySnapshotService.SafeFiles(source))
            {
                RecoverySnapshotService.RejectLinks(path);
                var relative = Path.GetRelativePath(source, path).Replace('\\', '/');
                if (relative != "hero.webp" && !relative.StartsWith("original/", StringComparison.Ordinal)) continue;
                var target = Path.Combine(destination, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(target)!);
                await RecoverySnapshotService.CopyFileAsync(path, target, ct);
                ct.ThrowIfCancellationRequested();
            }
        }

        // Preserve all database content without accidentally trusting an old export envelope.
        await File.WriteAllTextAsync(Path.Combine(destination, "recovery-row.json"), row.GetRawText(), ct);
    }
}
