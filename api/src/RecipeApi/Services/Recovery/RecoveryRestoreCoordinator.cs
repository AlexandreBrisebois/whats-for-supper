using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

internal static class RecoveryRestoreCoordinator
{
    private sealed record Journal(Guid Operation, Guid Snapshot, string? Previous, string Next);

    internal static string GetJournalPath(RecipesRootResolver recipes) => Path.Combine(recipes.BaseRoot, ".recovery-journal.json");
    private static string GetPointerPath(RecipesRootResolver recipes) => Path.Combine(recipes.BaseRoot, ".recovery-active");

    internal static async Task<RecoveryResult> StatusAsync(RecipeDbContext db, RecipesRootResolver recipes, IConfiguration configuration, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(configuration["Recovery:BackupRoot"])) return new("disabled", "Configure Recovery:BackupRoot to enable exact recovery.");
        if (File.Exists(GetJournalPath(recipes))) return new("reconciliation-required", "Household operations wait for interrupted publication reconciliation.");
        var publication = await db.RecoveryPublications.AsNoTracking().SingleOrDefaultAsync(ct);
        return publication is null ? new("available", "Online recovery configured; no exact restore has committed.")
            : new("available", "Last committed exact restore is identified by snapshotId.", publication.SnapshotId);
    }

    internal static async Task<RecoveryRestorePreflight> PreflightRestoreAsync(RecoverySnapshotService service,
        RecipesRootResolver recipes, RecoveryBoundary boundary, FoodVocabularyStore vocabulary, DemoModeOptions demoPolicy,
        Guid snapshotId, CancellationToken ct)
    {
        demoPolicy.EnsureManagementAvailable();
        var source = await RecoverySnapshotReader.ReadCurrentSnapshotAsync(Path.Combine(service.BackupRoot, snapshotId.ToString("N")), snapshotId, false, ct);
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Snapshot, ct);
        await RecoveryTableValidator.ValidateCurrentSnapshotAsync(service, vocabulary, source, ct);
        await RecoverySnapshotReader.RequireUnchangedSnapshotAsync(source, ct);
        var destination = await RecoveryVocabularyCoordinator.ObserveDestinationVocabularyAsync(vocabulary, recipes, ct);
        _ = RecoveryVocabularyCoordinator.MergeRecoveryVocabulary(source, destination);
        return new(snapshotId, FoodVocabularyDefinitions.Sha256(source.ManifestBytes), destination.Baseline,
            RecoveryVocabularyCoordinator.RequiresExpectedDestinationRevision(source, destination));
    }

    internal static async Task<RecoveryResult> RestoreFromAsync(RecoverySnapshotService service, RecipeDbContext db,
        RecipesRootResolver recipes, IConfiguration configuration, IClock clock, RecoveryBoundary boundary,
        FoodVocabularyStore vocabulary, IRecoveryCheckpoint? checkpoint, string source, Guid snapshotId, CancellationToken ct,
        bool demo = false, Guid? workflowInstanceId = null, string? expectedDestinationRevision = null)
    {
        if (expectedDestinationRevision is not null && !RecoveryVocabularyCoordinator.IsDestinationRevision(expectedDestinationRevision))
            throw new InvalidDataException("Expected destination revision must be a lowercase SHA-256 value.");
        RecoverySnapshotService.RejectLinks(Path.Combine(source, "manifest.json"));
        if (!File.Exists(Path.Combine(source, "manifest.json"))) throw new InvalidDataException("Snapshot manifest is missing.");
        var sourceManifest = FoodVocabularyDefinitions.ReadStrict<RecoveryManifest>(RecoverySnapshotReader.SnapshotText(await File.ReadAllBytesAsync(Path.Combine(source, "manifest.json"), ct)));
        _ = RecoverySnapshotReader.FormatTables(sourceManifest.Version, demo, sourceManifest.Tables);
        var currentSource = RecoverySnapshotReader.IsCurrentFormat(sourceManifest.Version, demo)
            ? await RecoverySnapshotReader.ReadCurrentSnapshotAsync(source, snapshotId, demo, ct) : null;
        DestinationVocabularyObservation destination;
        await using (var observationLease = await boundary.EnterAsync(RecoveryAccess.Snapshot, ct))
            destination = await RecoveryVocabularyCoordinator.ObserveDestinationVocabularyAsync(vocabulary, recipes, ct, demo);
        if (currentSource is not null)
        {
            if (!demo && (expectedDestinationRevision is not null && expectedDestinationRevision != destination.Baseline.Revision
                || RecoveryVocabularyCoordinator.RequiresExpectedDestinationRevision(currentSource, destination) && expectedDestinationRevision is null))
                throw new RecoveryDestinationConflictException("The destination changed or requires its reviewed preflight revision.");
            _ = RecoveryVocabularyCoordinator.MergeRecoveryVocabulary(currentSource, destination);
        }
        else RecoveryVocabularyCoordinator.RequireLegacyDestination(destination);

        var journalPath = GetJournalPath(recipes);
        var pointerPath = GetPointerPath(recipes);
        var operation = Guid.NewGuid();
        var stage = Path.Combine(recipes.BaseRoot, ".recovery-generations", operation.ToString("N"));
        RecoverySnapshotService.RejectLinks(stage);
        RecoverySnapshotService.RejectLinks(journalPath);
        RecoverySnapshotService.RejectLinks(pointerPath);
        Directory.CreateDirectory(stage);
        var journalWritten = false;
        try
        {
            RecoveryManifest manifest;
            try
            {
                manifest = currentSource is null ? await RecoverySnapshotStager.ValidateAndStageAsync(source, stage, snapshotId, ct, demo)
                : await RecoveryVocabularyCoordinator.StageCurrentSnapshotAsync(currentSource, stage, destination, ct);
            }
            catch (InvalidOperationException ex) { throw new InvalidDataException("Snapshot JSON has an invalid content shape.", ex); }
            var tables = RecoverySnapshotReader.FormatTables(manifest.Version, demo, manifest.Tables);
            await using var connection = await service.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            try { await RecoveryTableValidator.ValidateTablesAsync(vocabulary, connection, stage, manifest, ct, demo); }
            catch (PostgresException ex) { throw new InvalidDataException("Snapshot database validation failed: " + ex.MessageText, ex); }
            Directory.Delete(Path.Combine(stage, ".snapshot"), true);
            RecoveryDurability.FlushTree(stage, ct);
            RecoveryDurability.Flush(recipes.BaseRoot);
            if (checkpoint is not null) await checkpoint.ReachedAsync("staged", ct);
            // No live changes above this line. Existing users can continue reading/writing during preflight.
            await using var lease = await boundary.EnterAsync(RecoveryAccess.Publish, ct);
            if (currentSource is not null) await RecoverySnapshotReader.RequireUnchangedSnapshotAsync(currentSource, ct);
            if (File.Exists(journalPath)) throw new RecoveryBusyException("Resume the interrupted restore before starting another.");
            if (await db.RecipePhysicalDeletions.AsNoTracking().AnyAsync(x => x.CompletedAt == null, ct))
                throw new RecoveryBusyException("Complete or reconcile pending recipe physical retirement before restoring household state.");
            if (currentSource is not null)
            {
                var observed = await RecoveryVocabularyCoordinator.ObserveDestinationVocabularyAsync(vocabulary, recipes, ct, demo);
                if (observed.Baseline.Revision != destination.Baseline.Revision)
                    throw new RecoveryDestinationConflictException("The destination changed while the restore was staging.");
            }
            else RecoveryVocabularyCoordinator.RequireLegacyDestination(await RecoveryVocabularyCoordinator.ObserveDestinationVocabularyAsync(vocabulary, recipes, ct, demo));
            if (demo) await RecoveryDemoBaselineCoordinator.ValidateDemoInventoryAsync(vocabulary, connection, ct, currentSource is not null, prospectiveDemoInvalidation: true);
            if (demo && workflowInstanceId is { } resetId)
            {
                // Recheck after draining: another publication may have fenced this claimed worker.
                var eligible = await RecoverySnapshotService.ScalarAsync(connection, $"SELECT count(*)::text FROM workflow_instances i WHERE i.id='{resetId}' AND i.status IN (0,1) AND EXISTS (SELECT 1 FROM workflow_tasks t WHERE t.instance_id=i.id AND t.processor_name='RestoreDemoState' AND t.status IN (1,2))", ct);
                if (eligible != "1") throw new InvalidOperationException("Demo reset work was invalidated; it cannot publish into the current household.");
            }
            var allowedDemoSettings = currentSource is null
                ? $"'family_goto','supper_servings_default','{SettingsService.AisleOrderKey}','{SettingsService.QuickVotesKey}'"
                : $"'family_goto','supper_servings_default','{SettingsService.AisleOrderKey}','{SettingsService.QuickVotesKey}','food_vocabulary_publication'";
            if (demo && await RecoverySnapshotService.ScalarAsync(connection, "SELECT count(*)::text FROM family_settings WHERE key NOT IN (" + allowedDemoSettings + ")", ct) != "0")
                throw new InvalidDataException("Unclassified live setting; declare operator ownership before demo reset. Live state is unchanged.");
            using var duration = CancellationTokenSource.CreateLinkedTokenSource(ct);
            duration.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Recovery:MaxFreezeSeconds", 30), 1, 3600)));
            ct = duration.Token;
            ct.ThrowIfCancellationRequested();
            var journal = new Journal(operation, snapshotId, recipes.Generation, operation.ToString("N"));
            var pendingJournal = journalPath + "." + operation.ToString("N");
            try
            {
                await RecoverySnapshotService.WriteAsync(pendingJournal, journal, CancellationToken.None);
                File.Move(pendingJournal, journalPath);
                journalWritten = true;
                RecoveryDurability.Flush(recipes.BaseRoot);
            }
            finally { if (File.Exists(pendingJournal)) File.Delete(pendingJournal); }
            try
            {
                if (checkpoint is not null) await checkpoint.ReachedAsync("journal", ct);
                var currentRevision = long.Parse(
                    await RecoverySnapshotService.ScalarAsync(connection, "SELECT coalesce((SELECT revision FROM public.schedule_revision_state WHERE id = 1), 0)::text", ct),
                    System.Globalization.CultureInfo.InvariantCulture);
                var restoredRevision = tables.Contains("schedule_revision_state", StringComparer.Ordinal)
                    ? long.Parse(
                        await RecoverySnapshotService.ScalarAsync(connection, "SELECT coalesce((SELECT revision FROM pg_temp.recovery_schedule_revision_state WHERE id = 1), 0)::text", ct),
                        System.Globalization.CultureInfo.InvariantCulture)
                    : 0L;
                foreach (var hostingTable in RecoverySnapshotService.HostingTables.Reverse())
                    if (!tables.Contains(hostingTable, StringComparer.Ordinal))
                        await RecoverySnapshotService.ScalarAsync(connection, $"DELETE FROM public.{hostingTable}", ct);
                foreach (var table in tables.Reverse()) await RecoverySnapshotService.ScalarAsync(connection, $"DELETE FROM public.{table}", ct);
                foreach (var table in tables)
                {
                    var columns = await RecoveryTableValidator.WritableColumnsAsync(connection, table, ct);
                    await RecoverySnapshotService.ScalarAsync(connection, $"INSERT INTO public.{table} ({columns}) SELECT {columns} FROM pg_temp.recovery_{table}", ct);
                }
                if (demo)
                    await RecoveryDemoBaselineCoordinator.ResetDemoActivityAsync(configuration, clock, connection, transaction, workflowInstanceId, ct);
                else
                {
                    await RecoverySnapshotService.ScalarAsync(connection, "DELETE FROM recipe_votes; DELETE FROM voting_round_state; DELETE FROM recipe_search_filter_state; DELETE FROM recipe_search_affinity_facts; DELETE FROM recipe_search_documents", ct);
                    var round = Guid.NewGuid();
                    await RecoverySnapshotService.ScalarAsync(connection, $"INSERT INTO voting_round_state(id,round_id,history_generation,requires_round_identity,week_start_date) VALUES(1,'{round}','{Guid.NewGuid()}',true,(SELECT CASE WHEN count(*)=1 THEN min(week_start_date) END FROM weekly_plans WHERE status=1)); UPDATE weekly_plans SET requires_round_identity=true,last_closed_round_id=NULL,voting_round_id=CASE WHEN status=1 AND (SELECT count(*) FROM weekly_plans WHERE status=1)=1 THEN '{round}'::uuid ELSE NULL END", ct);
                    await RecoverySnapshotService.ScalarAsync(connection, $"UPDATE workflow_tasks SET child_launch_intent_id=NULL WHERE instance_id IN (SELECT id FROM workflow_instances WHERE workflow_id NOT IN ('dreaming','demo-restore')); UPDATE workflow_tasks SET status=4,error_message='Invalidated by exact recovery' WHERE status IN (0,1,2) AND instance_id IN (SELECT id FROM workflow_instances WHERE workflow_id NOT IN ('dreaming','demo-restore')); UPDATE workflow_instances SET status=3 WHERE status IN (0,1,4) AND workflow_id NOT IN ('dreaming','demo-restore'); UPDATE maintenance_commands SET status='skipped',completed_at='{clock.UtcNow:O}'::timestamptz,last_error='Invalidated by exact recovery' WHERE status IN ('pending','processing')", ct);
                    await using (var restored = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(connection).Options))
                    {
                        await restored.Database.UseTransactionAsync(transaction, ct);
                        await new RecipeSearchFilterMaterializer(restored, clock).MaterializeAsync(ct);
                        // Re-derive current inputs even when an older snapshot called its cache current.
                        // This uses the restore transaction and publication lease, never a nested lease.
                        await new SupperProjectionInvalidation(restored, clock, new DeploymentCalendar(configuration))
                            .AuditSavedWeeksAsync(true, ct);
                    }
                    await RecoverySnapshotService.ScalarAsync(connection, "UPDATE recipe_import_reports SET repair_intent_id=NULL,last_workflow_instance_id=NULL,last_error=CASE WHEN status='reimporting' THEN 'Exact recovery invalidated the unfinished import; retry reimport.' ELSE last_error END,status=CASE WHEN status='reimporting' THEN 'reimport_failed' ELSE status END", ct);
                    await QueueDerivedRepairAsync(clock, connection, ct);
                }
                await RecoverySnapshotService.ScalarAsync(connection, $"INSERT INTO recovery_publication(id,operation_id,snapshot_id) VALUES(1,'{operation}','{snapshotId}') ON CONFLICT(id) DO UPDATE SET operation_id=excluded.operation_id,snapshot_id=excluded.snapshot_id", ct);
                await using (var revisionCommand = new NpgsqlCommand(
                    """
                    INSERT INTO public.schedule_revision_state (id, revision)
                    VALUES (1, GREATEST(@current + 1, @restored + 1))
                    ON CONFLICT (id) DO UPDATE SET revision = GREATEST(@current + 1, @restored + 1)
                    """, connection, transaction))
                {
                    revisionCommand.Parameters.AddWithValue("current", currentRevision);
                    revisionCommand.Parameters.AddWithValue("restored", restoredRevision);
                    await revisionCommand.ExecuteNonQueryAsync(ct);
                }
                Dictionary<string, int>? stateCounts = null;
                if (demo)
                {
                    stateCounts = new();
                    foreach (var table in (currentSource is null ? RecoveryDemoBaselineCoordinator.DemoDispositions : RecoveryDemoBaselineCoordinator.CurrentDemoDispositions).Keys)
                        stateCounts[table] = int.Parse(await RecoverySnapshotService.ScalarAsync(connection, $"SELECT count(*)::text FROM public.{table}", ct), System.Globalization.CultureInfo.InvariantCulture);
                }
                await ActivateAsync(recipes, journal.Next);
                if (checkpoint is not null) await checkpoint.ReachedAsync("pointer", ct);
                // Once publication starts, request cancellation must not leave an unclassified outcome.
                await transaction.CommitAsync(CancellationToken.None);
                if (checkpoint is not null) await checkpoint.ReachedAsync("committed", CancellationToken.None);
                CleanupPrevious(recipes, journal);
                File.Delete(journalPath);
                RecoveryDurability.Flush(recipes.BaseRoot);
                return demo
                    ? new("completed", "Demo recipes/preferences restored; calendar, plans, groceries and voting/cooking activity cleared. Model-free derived state is ready.", snapshotId, operation, stateCounts)
                    : new("completed", "Exact state restored. Old workflow/round identities invalidated; derived search is pending reconciliation.", snapshotId);
            }
            catch
            {
                await transaction.DisposeAsync();
                await ReconcileCoreAsync(service, recipes, CancellationToken.None);
                throw;
            }
        }
        finally
        {
            // Never delete a generation that might be active or awaiting commit reconciliation.
            if (!journalWritten && Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }

    internal static async Task ResumeIfInterruptedAsync(RecoverySnapshotService service, RecipesRootResolver recipes,
        RecoveryBoundary boundary, DemoModeOptions demoPolicy, CancellationToken ct)
    {
        if (File.Exists(GetJournalPath(recipes))) await ResumeAsync(service, recipes, boundary, demoPolicy, ct);
    }

    internal static async Task<RecoveryResult> ResumeAsync(RecoverySnapshotService service, RecipesRootResolver recipes,
        RecoveryBoundary boundary, DemoModeOptions demoPolicy, CancellationToken ct)
    {
        if (!demoPolicy.Enabled && !File.Exists(Path.Combine(recipes.BaseRoot, ".demo-coordination")))
            _ = service.BackupRoot;
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Publish, ct);
        return await ReconcileCoreAsync(service, recipes, ct);
    }

    private static async Task<RecoveryResult> ReconcileCoreAsync(RecoverySnapshotService service, RecipesRootResolver recipes, CancellationToken ct)
    {
        var journalPath = GetJournalPath(recipes);
        if (!File.Exists(journalPath)) return new("available", "No interrupted restore.");
        var journal = JsonSerializer.Deserialize<Journal>(await File.ReadAllTextAsync(journalPath, ct), RecoverySnapshotService.Json)
            ?? throw new InvalidDataException("Recovery journal is invalid; household access remains blocked.");
        if (journal.Next != journal.Operation.ToString("N") || journal.Next == journal.Previous || journal.Snapshot == Guid.Empty || !Guid.TryParseExact(journal.Next, "N", out _) || journal.Previous is not null && !Guid.TryParseExact(journal.Previous, "N", out _))
            throw new InvalidDataException("Recovery journal has invalid generations.");
        await using var connection = await service.OpenAsync(ct);
        var committed = await RecoverySnapshotService.ScalarAsync(connection, "SELECT operation_id::text FROM recovery_publication WHERE id=1", ct);
        var didCommit = committed == journal.Operation.ToString();
        await ActivateAsync(recipes, didCommit ? journal.Next : journal.Previous);
        if (didCommit) CleanupPrevious(recipes, journal);
        else
        {
            var abandoned = Path.Combine(recipes.BaseRoot, ".recovery-generations", journal.Next);
            if (Directory.Exists(abandoned)) Directory.Delete(abandoned, true);
        }
        File.Delete(journalPath);
        RecoveryDurability.Flush(recipes.BaseRoot);
        return new("reconciled", committed == journal.Operation.ToString() ? "Committed generation recovered." : "Prior generation recovered; database transaction did not commit.", journal.Snapshot);
    }

    private static void CleanupPrevious(RecipesRootResolver recipes, Journal journal)
    {
        if (journal.Previous is not null)
        {
            var old = Path.Combine(recipes.BaseRoot, ".recovery-generations", journal.Previous);
            if (Directory.Exists(old)) Directory.Delete(old, true);
        }
        else
        {
            foreach (var directory in Directory.EnumerateDirectories(recipes.BaseRoot))
                if (Guid.TryParse(Path.GetFileName(directory), out _)) Directory.Delete(directory, true);
        }
    }

    private static async Task ActivateAsync(RecipesRootResolver recipes, string? generation)
    {
        var pointerPath = GetPointerPath(recipes);
        if (generation is null) { File.Delete(pointerPath); RecoveryDurability.Flush(recipes.BaseRoot); return; }
        if (!Directory.Exists(Path.Combine(recipes.BaseRoot, ".recovery-generations", generation)))
            throw new InvalidDataException("Recovery generation is missing; access remains blocked.");
        var temporary = pointerPath + "." + Guid.NewGuid().ToString("N");
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                await stream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(generation));
                stream.Flush(true);
            }
            File.Move(temporary, pointerPath, true);
            RecoveryDurability.Flush(recipes.BaseRoot);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private static async Task QueueDerivedRepairAsync(IClock clock, NpgsqlConnection connection, CancellationToken ct)
    {
        var instance = Guid.NewGuid();
        await using var command = new NpgsqlCommand("""
            INSERT INTO workflow_instances(id,workflow_id,status,parameters,created_at,updated_at)
            VALUES(@instance,'search-reconciliation',0,'{}',@now,@now);
            INSERT INTO workflow_tasks(task_id,instance_id,task_name,processor_name,payload,status,depends_on,created_at,updated_at)
            VALUES(@task,@instance,'reconcile','ReconcileRecipeSearch','{}',1,'{}',@now,@now);
            """, connection);
        command.Parameters.AddWithValue("instance", instance);
        command.Parameters.AddWithValue("task", Guid.NewGuid());
        command.Parameters.AddWithValue("now", clock.UtcNow);
        await command.ExecuteNonQueryAsync(ct);
    }
}
