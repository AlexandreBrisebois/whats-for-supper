using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

public partial class RecoverySnapshotService
{
    private sealed record Journal(Guid Operation, Guid Snapshot, string? Previous, string Next);
    private string JournalPath => Path.Combine(recipes.BaseRoot, ".recovery-journal.json");
    private string PointerPath => Path.Combine(recipes.BaseRoot, ".recovery-active");
    public async Task<RecoveryResult> StatusAsync(CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(configuration["Recovery:BackupRoot"])) return new("disabled", "Configure Recovery:BackupRoot to enable exact recovery.");
        if (File.Exists(JournalPath)) return new("reconciliation-required", "Household operations wait for interrupted publication reconciliation.");
        var publication = await db.RecoveryPublications.AsNoTracking().SingleOrDefaultAsync(ct);
        return publication is null ? new("available", "Online recovery configured; no exact restore has committed.")
            : new("available", "Last committed exact restore is identified by snapshotId.", publication.SnapshotId);
    }

    public async Task<RecoveryResult> RestoreExactAsync(Guid snapshotId, CancellationToken ct, string? expectedDestinationRevision = null)
    {
        _demoPolicy.EnsureManagementAvailable();
        return await RestoreFromAsync(Path.Combine(BackupRoot, snapshotId.ToString("N")), snapshotId, ct, expectedDestinationRevision: expectedDestinationRevision);
    }

    private async Task<RecoveryResult> RestoreFromAsync(string source, Guid snapshotId, CancellationToken ct, bool demo = false, Guid? workflowInstanceId = null, string? expectedDestinationRevision = null)
    {
        if (expectedDestinationRevision is not null && !IsDestinationRevision(expectedDestinationRevision))
            throw new InvalidDataException("Expected destination revision must be a lowercase SHA-256 value.");
        RejectLinks(Path.Combine(source, "manifest.json"));
        if (!File.Exists(Path.Combine(source, "manifest.json"))) throw new InvalidDataException("Snapshot manifest is missing.");
        var sourceManifest = FoodVocabularyDefinitions.ReadStrict<RecoveryManifest>(SnapshotText(await File.ReadAllBytesAsync(Path.Combine(source, "manifest.json"), ct)));
        _ = FormatTables(sourceManifest.Version, demo, sourceManifest.Tables);
        var currentSource = IsCurrentFormat(sourceManifest.Version, demo)
            ? await ReadCurrentSnapshotAsync(source, snapshotId, demo, ct) : null;
        DestinationVocabularyObservation destination;
        await using (var observationLease = await boundary.EnterAsync(RecoveryAccess.Snapshot, ct))
            destination = await ObserveDestinationVocabularyAsync(ct, demo);
        if (currentSource is not null)
        {
            if (!demo && (expectedDestinationRevision is not null && expectedDestinationRevision != destination.Baseline.Revision
                || RequiresExpectedDestinationRevision(currentSource, destination) && expectedDestinationRevision is null))
                throw new RecoveryDestinationConflictException("The destination changed or requires its reviewed preflight revision.");
            _ = MergeRecoveryVocabulary(currentSource, destination);
        }
        else RequireLegacyDestination(destination);

        var operation = Guid.NewGuid();
        var stage = Path.Combine(recipes.BaseRoot, ".recovery-generations", operation.ToString("N"));
        RejectLinks(stage);
        RejectLinks(JournalPath);
        RejectLinks(PointerPath);
        Directory.CreateDirectory(stage);
        var journalWritten = false;
        try
        {
            RecoveryManifest manifest;
            try
            {
                manifest = currentSource is null ? await ValidateAndStageAsync(source, stage, snapshotId, ct, demo)
                : await StageCurrentSnapshotAsync(currentSource, stage, destination, ct);
            }
            catch (InvalidOperationException ex) { throw new InvalidDataException("Snapshot JSON has an invalid content shape.", ex); }
            var tables = FormatTables(manifest.Version, demo, manifest.Tables);
            await using var connection = await OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            try { await ValidateTablesAsync(connection, stage, manifest, ct, demo); }
            catch (PostgresException ex) { throw new InvalidDataException("Snapshot database validation failed: " + ex.MessageText, ex); }
            Directory.Delete(Path.Combine(stage, ".snapshot"), true);
            RecoveryDurability.FlushTree(stage, ct);
            RecoveryDurability.Flush(recipes.BaseRoot);
            if (checkpoint is not null) await checkpoint.ReachedAsync("staged", ct);
            // No live changes above this line. Existing users can continue reading/writing during preflight.
            await using var lease = await boundary.EnterAsync(RecoveryAccess.Publish, ct);
            if (currentSource is not null) await RequireUnchangedSnapshotAsync(currentSource, ct);
            if (File.Exists(JournalPath)) throw new RecoveryBusyException("Resume the interrupted restore before starting another.");
            if (await db.RecipePhysicalDeletions.AsNoTracking().AnyAsync(x => x.CompletedAt == null, ct))
                throw new RecoveryBusyException("Complete or reconcile pending recipe physical retirement before restoring household state.");
            if (currentSource is not null)
            {
                var observed = await ObserveDestinationVocabularyAsync(ct, demo);
                if (observed.Baseline.Revision != destination.Baseline.Revision)
                    throw new RecoveryDestinationConflictException("The destination changed while the restore was staging.");
            }
            else RequireLegacyDestination(await ObserveDestinationVocabularyAsync(ct, demo));
            if (demo) await ValidateDemoInventoryAsync(connection, ct, currentSource is not null, prospectiveDemoInvalidation: true);
            if (demo && workflowInstanceId is { } resetId)
            {
                // Recheck after draining: another publication may have fenced this claimed worker.
                var eligible = await ScalarAsync(connection, $"SELECT count(*)::text FROM workflow_instances i WHERE i.id='{resetId}' AND i.status IN (0,1) AND EXISTS (SELECT 1 FROM workflow_tasks t WHERE t.instance_id=i.id AND t.processor_name='RestoreDemoState' AND t.status IN (1,2))", ct);
                if (eligible != "1") throw new InvalidOperationException("Demo reset work was invalidated; it cannot publish into the current household.");
            }
            var allowedDemoSettings = currentSource is null
                ? $"'family_goto','supper_servings_default','{SettingsService.AisleOrderKey}','{SettingsService.QuickVotesKey}'"
                : $"'family_goto','supper_servings_default','{SettingsService.AisleOrderKey}','{SettingsService.QuickVotesKey}','food_vocabulary_publication'";
            if (demo && await ScalarAsync(connection, "SELECT count(*)::text FROM family_settings WHERE key NOT IN (" + allowedDemoSettings + ")", ct) != "0")
                throw new InvalidDataException("Unclassified live setting; declare operator ownership before demo reset. Live state is unchanged.");
            using var duration = CancellationTokenSource.CreateLinkedTokenSource(ct);
            duration.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(configuration.GetValue("Recovery:MaxFreezeSeconds", 30), 1, 3600)));
            ct = duration.Token;
            ct.ThrowIfCancellationRequested();
            var journal = new Journal(operation, snapshotId, recipes.Generation, operation.ToString("N"));
            var pendingJournal = JournalPath + "." + operation.ToString("N");
            try
            {
                await WriteAsync(pendingJournal, journal, CancellationToken.None);
                File.Move(pendingJournal, JournalPath);
                journalWritten = true;
                RecoveryDurability.Flush(recipes.BaseRoot);
            }
            finally { if (File.Exists(pendingJournal)) File.Delete(pendingJournal); }
            try
            {
                if (checkpoint is not null) await checkpoint.ReachedAsync("journal", ct);
                var currentRevision = long.Parse(
                    await ScalarAsync(connection, "SELECT coalesce((SELECT revision FROM public.schedule_revision_state WHERE id = 1), 0)::text", ct),
                    System.Globalization.CultureInfo.InvariantCulture);
                var restoredRevision = tables.Contains("schedule_revision_state", StringComparer.Ordinal)
                    ? long.Parse(
                        await ScalarAsync(connection, "SELECT coalesce((SELECT revision FROM pg_temp.recovery_schedule_revision_state WHERE id = 1), 0)::text", ct),
                        System.Globalization.CultureInfo.InvariantCulture)
                    : 0L;
                foreach (var hostingTable in HostingTables.Reverse())
                    if (!tables.Contains(hostingTable, StringComparer.Ordinal))
                        await ScalarAsync(connection, $"DELETE FROM public.{hostingTable}", ct);
                foreach (var table in tables.Reverse()) await ScalarAsync(connection, $"DELETE FROM public.{table}", ct);
                foreach (var table in tables)
                {
                    var columns = await WritableColumnsAsync(connection, table, ct);
                    await ScalarAsync(connection, $"INSERT INTO public.{table} ({columns}) SELECT {columns} FROM pg_temp.recovery_{table}", ct);
                }
                if (demo)
                    await ResetDemoActivityAsync(connection, transaction, workflowInstanceId, ct);
                else
                {
                    await ScalarAsync(connection, "DELETE FROM recipe_votes; DELETE FROM voting_round_state; DELETE FROM recipe_search_filter_state; DELETE FROM recipe_search_affinity_facts; DELETE FROM recipe_search_documents", ct);
                    var round = Guid.NewGuid();
                    await ScalarAsync(connection, $"INSERT INTO voting_round_state(id,round_id,history_generation,requires_round_identity,week_start_date) VALUES(1,'{round}','{Guid.NewGuid()}',true,(SELECT CASE WHEN count(*)=1 THEN min(week_start_date) END FROM weekly_plans WHERE status=1)); UPDATE weekly_plans SET requires_round_identity=true,last_closed_round_id=NULL,voting_round_id=CASE WHEN status=1 AND (SELECT count(*) FROM weekly_plans WHERE status=1)=1 THEN '{round}'::uuid ELSE NULL END", ct);
                    await ScalarAsync(connection, $"UPDATE workflow_tasks SET child_launch_intent_id=NULL WHERE instance_id IN (SELECT id FROM workflow_instances WHERE workflow_id NOT IN ('dreaming','demo-restore')); UPDATE workflow_tasks SET status=4,error_message='Invalidated by exact recovery' WHERE status IN (0,1,2) AND instance_id IN (SELECT id FROM workflow_instances WHERE workflow_id NOT IN ('dreaming','demo-restore')); UPDATE workflow_instances SET status=3 WHERE status IN (0,1,4) AND workflow_id NOT IN ('dreaming','demo-restore'); UPDATE maintenance_commands SET status='skipped',completed_at='{clock.UtcNow:O}'::timestamptz,last_error='Invalidated by exact recovery' WHERE status IN ('pending','processing')", ct);
                    await using (var restored = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(connection).Options))
                    {
                        await restored.Database.UseTransactionAsync(transaction, ct);
                        await new RecipeApi.Services.RecipeSearchFilterMaterializer(restored, clock).MaterializeAsync(ct);
                        // Re-derive current inputs even when an older snapshot called its cache current.
                        // This uses the restore transaction and publication lease, never a nested lease.
                        await new SupperProjectionInvalidation(restored, clock, new DeploymentCalendar(configuration))
                            .AuditSavedWeeksAsync(true, ct);
                    }
                    await ScalarAsync(connection, "UPDATE recipe_import_reports SET repair_intent_id=NULL,last_workflow_instance_id=NULL,last_error=CASE WHEN status='reimporting' THEN 'Exact recovery invalidated the unfinished import; retry reimport.' ELSE last_error END,status=CASE WHEN status='reimporting' THEN 'reimport_failed' ELSE status END", ct);
                    await QueueDerivedRepairAsync(connection, ct);
                }
                await ScalarAsync(connection, $"INSERT INTO recovery_publication(id,operation_id,snapshot_id) VALUES(1,'{operation}','{snapshotId}') ON CONFLICT(id) DO UPDATE SET operation_id=excluded.operation_id,snapshot_id=excluded.snapshot_id", ct);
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
                    foreach (var table in (currentSource is null ? DemoDispositions : CurrentDemoDispositions).Keys)
                        stateCounts[table] = int.Parse(await ScalarAsync(connection, $"SELECT count(*)::text FROM public.{table}", ct), System.Globalization.CultureInfo.InvariantCulture);
                }
                await ActivateAsync(journal.Next);
                if (checkpoint is not null) await checkpoint.ReachedAsync("pointer", ct);
                // Once publication starts, request cancellation must not leave an unclassified outcome.
                await transaction.CommitAsync(CancellationToken.None);
                if (checkpoint is not null) await checkpoint.ReachedAsync("committed", CancellationToken.None);
                CleanupPrevious(journal);
                File.Delete(JournalPath);
                RecoveryDurability.Flush(recipes.BaseRoot);
                return demo
                    ? new("completed", "Demo recipes/preferences restored; calendar, plans, groceries and voting/cooking activity cleared. Model-free derived state is ready.", snapshotId, operation, stateCounts)
                    : new("completed", "Exact state restored. Old workflow/round identities invalidated; derived search is pending reconciliation.", snapshotId);
            }
            catch
            {
                await transaction.DisposeAsync();
                await ReconcileCoreAsync(CancellationToken.None);
                throw;
            }
        }
        finally
        {
            // Never delete a generation that might be active or awaiting commit reconciliation.
            if (!journalWritten && Directory.Exists(stage)) Directory.Delete(stage, true);
        }
    }

    internal async Task ResumeIfInterruptedAsync(CancellationToken ct)
    {
        if (File.Exists(JournalPath)) await ResumeAsync(ct);
    }

    public async Task<RecoveryResult> ResumeAsync(CancellationToken ct)
    {
        if (!_demoPolicy.Enabled && !File.Exists(Path.Combine(recipes.BaseRoot, ".demo-coordination")))
            _ = BackupRoot;
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Publish, ct);
        return await ReconcileCoreAsync(ct);
    }
    private async Task<RecoveryResult> ReconcileCoreAsync(CancellationToken ct)
    {
        if (!File.Exists(JournalPath)) return new("available", "No interrupted restore.");
        var journal = JsonSerializer.Deserialize<Journal>(await File.ReadAllTextAsync(JournalPath, ct), Json)
            ?? throw new InvalidDataException("Recovery journal is invalid; household access remains blocked.");
        if (journal.Next != journal.Operation.ToString("N") || journal.Next == journal.Previous || journal.Snapshot == Guid.Empty || !Guid.TryParseExact(journal.Next, "N", out _) || journal.Previous is not null && !Guid.TryParseExact(journal.Previous, "N", out _))
            throw new InvalidDataException("Recovery journal has invalid generations.");
        await using var connection = await OpenAsync(ct);
        var committed = await ScalarAsync(connection, "SELECT operation_id::text FROM recovery_publication WHERE id=1", ct);
        var didCommit = committed == journal.Operation.ToString();
        await ActivateAsync(didCommit ? journal.Next : journal.Previous);
        if (didCommit) CleanupPrevious(journal);
        else
        {
            var abandoned = Path.Combine(recipes.BaseRoot, ".recovery-generations", journal.Next);
            if (Directory.Exists(abandoned)) Directory.Delete(abandoned, true);
        }
        File.Delete(JournalPath);
        RecoveryDurability.Flush(recipes.BaseRoot);
        return new("reconciled", committed == journal.Operation.ToString() ? "Committed generation recovered." : "Prior generation recovered; database transaction did not commit.", journal.Snapshot);
    }
    private void CleanupPrevious(Journal journal)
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

    private async Task ActivateAsync(string? generation)
    {
        if (generation is null) { File.Delete(PointerPath); RecoveryDurability.Flush(recipes.BaseRoot); return; }
        if (!Directory.Exists(Path.Combine(recipes.BaseRoot, ".recovery-generations", generation)))
            throw new InvalidDataException("Recovery generation is missing; access remains blocked.");
        var temporary = PointerPath + "." + Guid.NewGuid().ToString("N");
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                await stream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(generation));
                stream.Flush(true);
            }
            File.Move(temporary, PointerPath, true);
            RecoveryDurability.Flush(recipes.BaseRoot);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    private async Task<RecoveryManifest> ValidateAndStageAsync(string source, string stage, Guid id, CancellationToken ct, bool demo = false)
    {
        RejectLinks(source);
        if (demo && !Directory.Exists(Path.Combine(source, "recipes")))
            throw new InvalidDataException("Demo asset directory is missing; recapture the prepared baseline.");
        var manifestPath = Path.Combine(source, "manifest.json");
        if (!File.Exists(manifestPath)) throw new InvalidDataException("Snapshot manifest is missing; legacy exports support merge only.");
        RejectLinks(manifestPath);
        var manifest = JsonSerializer.Deserialize<RecoveryManifest>(await File.ReadAllTextAsync(manifestPath, ct), Json)
            ?? throw new InvalidDataException("Invalid manifest.");
        if (IsCurrentFormat(manifest.Version, demo))
            return await StageCurrentSnapshotAsync(await ReadCurrentSnapshotAsync(source, id, demo, ct), stage, null, ct);
        var tables = FormatTables(manifest.Version, demo, manifest.Tables);
        if (manifest.Version != (demo ? 2 : 1) || manifest.Id != id || manifest.Tables is null || !manifest.Tables.SequenceEqual(tables) || manifest.Files is null)
            throw new InvalidDataException("Unsupported or incomplete snapshot format.");
        var names = new HashSet<string>(StringComparer.Ordinal);
        foreach (var file in manifest.Files)
        {
            if (file is null || file.Path is null || file.Path.Contains('\\') || Path.IsPathRooted(file.Path) || file.Path.Split('/').Any(p => p is "" or "." or "..") || !names.Add(file.Path) || file.Length < 0)
                throw new InvalidDataException("Unsafe or duplicate inventory path.");
            var original = Path.Combine(source, file.Path);
            if (!File.Exists(original)) throw new InvalidDataException($"Missing required artifact: {file.Path}");
            RejectLinks(original);
            var copied = Path.Combine(stage, file.Path.StartsWith("recipes/", StringComparison.Ordinal) ? file.Path[8..] : ".snapshot/" + file.Path);
            Directory.CreateDirectory(Path.GetDirectoryName(copied)!);
            await CopyFileAsync(original, copied, ct);
            var actual = await InventoryAsync(stage, copied, ct);
            if (actual.Length != file.Length || actual.Sha256 != file.Sha256) throw new InvalidDataException($"Integrity failure: {file.Path}");
        }
        var actualNames = SafeFiles(source).Select(p => Path.GetRelativePath(source, p).Replace('\\', '/')).Where(p => p != "manifest.json").ToHashSet(StringComparer.Ordinal);
        if (!actualNames.SetEquals(names)) throw new InvalidDataException("Snapshot contains unlisted artifacts.");
        foreach (var required in tables.Select(t => "tables/" + t + ".json").Append("weekly-household-interest.json"))
            if (!names.Contains(required)) throw new InvalidDataException($"Missing required artifact: {required}");
        if (demo)
        {
            if (!names.Contains("dispositions.json")) throw new InvalidDataException("Missing demo state dispositions; recapture required.");
            var dispositions = JsonSerializer.Deserialize<Dictionary<string, string>>(await File.ReadAllTextAsync(Path.Combine(stage, ".snapshot/dispositions.json"), ct), Json);
            if (dispositions is null || !dispositions.OrderBy(p => p.Key).SequenceEqual(DemoDispositions.OrderBy(p => p.Key)))
                throw new InvalidDataException("Unsupported demo state dispositions; recapture required.");
        }
        using var household = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(stage, ".snapshot/tables/recipes.json"), ct));
        var ids = household.RootElement.EnumerateArray().Select(r => r.GetProperty("id").GetGuid().ToString()).ToHashSet();
        foreach (var name in names)
        {
            if (name.StartsWith("recipes/", StringComparison.Ordinal))
            {
                var parts = name.Split('/');
                if (parts.Length < 3 || !ids.Contains(parts[1]) || (parts[2] != "original" && name != $"recipes/{parts[1]}/hero.webp" && name != $"recipes/{parts[1]}/recovery-row.json"))
                    throw new InvalidDataException("Media inventory references an unknown recipe or artifact.");
            }
            else if (name != "weekly-household-interest.json" && !(demo && name == "dispositions.json") && !tables.Any(t => name == "tables/" + t + ".json")) throw new InvalidDataException("Unknown snapshot artifact.");
        }
        foreach (var row in household.RootElement.EnumerateArray())
        {
            var recipeId = row.GetProperty("id").GetGuid().ToString();
            var folder = Path.Combine(stage, recipeId);
            if (row.GetProperty("image_count").GetInt32() < 0) throw new InvalidDataException("Negative image count.");
            for (var i = 0; i < row.GetProperty("image_count").GetInt32(); i++)
                if (ImageExtensions.Count(ext => names.Contains($"recipes/{recipeId}/original/{i}{ext}")) != 1)
                    throw new InvalidDataException($"Recipe {recipeId}: original/page {i} missing or ambiguous.");
            if (!names.Contains($"recipes/{recipeId}/recovery-row.json")) throw new InvalidDataException("Recipe metadata missing.");
            using var metadata = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(folder, "recovery-row.json"), ct));
            if (!JsonElement.DeepEquals(row, metadata.RootElement)) throw new InvalidDataException("Recipe metadata differs from authoritative row.");
            await WriteRecipeMetadataAsync(row, folder, ct);
        }
        return manifest;
    }

    internal static IEnumerable<string> SafeFiles(string directory)
    {
        RejectLinks(directory);
        foreach (var entry in Directory.EnumerateFileSystemEntries(directory))
        {
            RejectLinks(entry);
            if (Directory.Exists(entry)) { foreach (var file in SafeFiles(entry)) yield return file; }
            else yield return entry;
        }
    }
    private async Task WriteRecipeMetadataAsync(JsonElement row, string folder, CancellationToken ct)
    {
        var id = row.GetProperty("id").GetGuid();
        string? Str(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() : null;
        int Int(string col, int fallback = 0) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetInt32() : fallback;
        bool Bool(string col, bool fallback = false) => row.TryGetProperty(col, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : fallback;
        bool? NullableBool(string col) => row.TryGetProperty(col, out var v) && v.ValueKind is JsonValueKind.True or JsonValueKind.False ? v.GetBoolean() : null;
        Guid? NullableGuid(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String && v.TryGetGuid(out var g) ? g : null;
        DateTimeOffset? NullableDto(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.String && DateTimeOffset.TryParse(v.GetString(), out var d) ? d : null;
        string[]? StrArray(string col) => row.TryGetProperty(col, out var v) && v.ValueKind == JsonValueKind.Array
            ? v.EnumerateArray().Where(x => x.ValueKind == JsonValueKind.String).Select(x => x.GetString()!).ToArray() : null;
        string? JsonCol(string col) => row.TryGetProperty(col, out var v) && v.ValueKind is not (JsonValueKind.Null or JsonValueKind.Undefined)
            ? (v.ValueKind == JsonValueKind.String ? v.GetString() : v.GetRawText()) : null;

        var info = new RecipeInfo
        {
            Id = id,
            Name = Str("name"),
            Description = Str("description"),
            Notes = Str("notes"),
            Rating = (RecipeRating)Int("rating"),
            AddedBy = NullableGuid("added_by"),
            SourceUrl = Str("source_url"),
            CuisineType = Str("cuisine_type"),
            MealTypes = StrArray("meal_types"),
            TotalTime = Str("total_time"),
            ImageCount = Int("image_count"),
            FinishedDishImageIndex = Int("finished_dish_index", -1),
            IsSynthesized = Bool("is_synthesized"),
            IsReady = Bool("is_ready"),
            IsDiscoverable = Bool("is_discoverable"),
            RotationVersion = 1,
            RotationHumanOff = Bool("rotation_human_off"),
            RotationSource = Str("rotation_source") ?? "Unknown",
            CookedSuppressed = Bool("cooked_suppressed"),
            SupperSuitable = NullableBool("supper_suitable"),
            IsVegetarian = NullableBool("is_vegetarian"),
            DeletedAt = NullableDto("deleted_at"),
            LastCookedDate = NullableDto("last_cooked_date"),
            CreatedAt = NullableDto("created_at") ?? default
        };
        await File.WriteAllTextAsync(Path.Combine(folder, "recipe.info"),
            JsonSerializer.Serialize(info, JsonDefaults.CamelCase), ct);

        var canonicalJson = JsonCol("canonical_content");
        var rawMetadata = JsonCol("raw_metadata");
        var servings = row.TryGetProperty("servings", out var sv) && sv.ValueKind == JsonValueKind.Number ? (int?)sv.GetInt32() : null;
        string recipeJson;
        if (!string.IsNullOrWhiteSpace(canonicalJson) &&
            StructuredRecipeContentStore.Read(new Recipe { Id = id, StructuredContent = canonicalJson }) is { } structured)
        {
            recipeJson = StructuredRecipeContentStore.ToSchemaOrgJson(structured, rawMetadata, info.Name, info.Description);
        }
        else if (!string.IsNullOrWhiteSpace(rawMetadata))
        {
            var node = JsonNode.Parse(rawMetadata)?.AsObject();
            if (node is not null)
            {
                node["@context"] ??= "https://schema.org/";
                node["@type"] ??= "Recipe";
                if (!string.IsNullOrWhiteSpace(info.Name) && node["name"] is null) node["name"] = info.Name;
                if (!string.IsNullOrWhiteSpace(info.Description) && node["description"] is null) node["description"] = info.Description;
                if (servings is > 0) node["recipeYield"] = $"{servings} portions";
                if (node["recipeIngredient"] is null)
                {
                    var list = RecipeService.DeserializeIngredients(JsonCol("ingredients"));
                    if (list.Count > 0) node["recipeIngredient"] = JsonSerializer.SerializeToNode(list);
                }
                recipeJson = node.ToJsonString(new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = true });
            }
            else recipeJson = rawMetadata;
        }
        else
        {
            var fallback = new SchemaOrgRecipe
            {
                Context = "https://schema.org/",
                Type = "Recipe",
                Name = info.Name ?? string.Empty,
                Description = info.Description,
                RecipeYield = servings is > 0 ? $"{servings} portions" : null,
                TotalTime = info.TotalTime,
                RecipeIngredient = RecipeService.DeserializeIngredients(JsonCol("ingredients"))
            };
            recipeJson = JsonSerializer.Serialize(fallback, new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = true });
        }
        await File.WriteAllTextAsync(Path.Combine(folder, "recipe.json"), recipeJson, ct);
    }

    private async Task QueueDerivedRepairAsync(NpgsqlConnection connection, CancellationToken ct)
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

    private static Task<string> WritableColumnsAsync(NpgsqlConnection connection, string table, CancellationToken ct)
        => ScalarAsync(connection, $"SELECT string_agg(column_name,',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='public' AND table_name='{table}' AND is_generated='NEVER'", ct);

    private async Task ValidateTablesAsync(NpgsqlConnection connection, string stage, RecoveryManifest manifest, CancellationToken ct,
        bool demo = false, IReadOnlyDictionary<string, byte[]>? artifacts = null)
    {
        try { await ValidateTablesCoreAsync(connection, stage, manifest, ct, demo, artifacts); }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or FormatException or InvalidOperationException or OverflowException)
        { throw new InvalidDataException("Snapshot database or history rows have an invalid content shape.", error); }
    }

    private async Task ValidateTablesCoreAsync(NpgsqlConnection connection, string stage, RecoveryManifest manifest, CancellationToken ct,
        bool demo, IReadOnlyDictionary<string, byte[]>? artifacts)
    {
        Task<string> ReadSnapshotTextAsync(string path)
        {
            if (artifacts is null) return File.ReadAllTextAsync(Path.Combine(stage, ".snapshot", path), ct);
            if (!artifacts.TryGetValue(path, out var bytes)) throw new InvalidDataException("A required snapshot artifact is missing.");
            return Task.FromResult(SnapshotText(bytes));
        }
        var tables = FormatTables(manifest.Version, demo, manifest.Tables);
        var current = IsCurrentFormat(manifest.Version, demo);
        if (demo) await ValidateDemoInventoryAsync(connection, ct, current, prospectiveDemoInvalidation: true);
        var schemaTables = demo
            ? (current
                ? (tables.Contains("hosting_occasions", StringComparer.Ordinal)
                    ? CurrentDemoDispositions.Keys
                    : CurrentDemoDispositions.Keys.Except(HostingTables, StringComparer.Ordinal))
                : DemoDispositions.Keys).Order().ToArray()
            : tables;
        if (manifest.Schema != await SchemaAsync(connection, ct, schemaTables)) throw new InvalidDataException("Snapshot schema is incompatible; use the matching application version or migrate a separate copy.");
        foreach (var table in tables)
        {
            var text = await ReadSnapshotTextAsync("tables/" + table + ".json");
            using var parsed = JsonDocument.Parse(text);
            if (demo && NormalizeDemoRows(table, text, current) != JsonNode.Parse(text)!.ToJsonString())
                throw new InvalidDataException($"Demo {table} must satisfy its declared fresh-state disposition.");
            if (parsed.RootElement.ValueKind != JsonValueKind.Array) throw new InvalidDataException($"{table} must be an explicit array.");
            var writable = await WritableColumnsAsync(connection, table, ct);
            var columns = writable.Split(',').ToHashSet();
            foreach (var row in parsed.RootElement.EnumerateArray())
                if (row.ValueKind != JsonValueKind.Object || !columns.SetEquals(row.EnumerateObject().Select(p => p.Name)) || row.EnumerateObject().Count() != columns.Count)
                    throw new InvalidDataException($"{table} row has missing, duplicate or unknown fields.");
            await ScalarAsync(connection, $"CREATE TEMP TABLE recovery_{table} (LIKE public.{table} INCLUDING ALL) ON COMMIT DROP; INSERT INTO pg_temp.recovery_{table} ({writable}) SELECT {writable} FROM jsonb_populate_recordset(NULL::public.{table}, @json)", ct, text);
        }
        if (!current) await ValidateLegacyTableAuthorityAsync(connection, ct);
        if (demo)
            ValidateDemoSettingReferences(
                await ReadSnapshotTextAsync("tables/family_settings.json"),
                await ReadSnapshotTextAsync("tables/recipes.json"), current);
        var foreignKeys = new List<(string Table, string Definition)>();
        await using (var command = new NpgsqlCommand("SELECT c.conrelid::regclass::text,pg_get_constraintdef(c.oid) FROM pg_constraint c WHERE c.contype='f'", connection))
        await using (var reader = await command.ExecuteReaderAsync(ct))
            while (await reader.ReadAsync(ct)) if (tables.Contains(reader.GetString(0))) foreignKeys.Add((reader.GetString(0), reader.GetString(1)));
        foreach (var (table, definition) in foreignKeys)
        {
            var rewritten = definition;
            foreach (var referenced in tables) rewritten = rewritten.Replace("REFERENCES " + referenced + "(", "REFERENCES pg_temp.recovery_" + referenced + "(", StringComparison.Ordinal);
            await ScalarAsync(connection, $"ALTER TABLE pg_temp.recovery_{table} ADD {rewritten}", ct);
        }
        var invalidGroceryExtraLineageCount = await ScalarAsync(connection, """
            WITH invalid_roots AS (
                SELECT lineage_id
                FROM pg_temp.recovery_grocery_extra_occurrences
                GROUP BY lineage_id
                HAVING count(*) FILTER (WHERE predecessor_id IS NULL) <> 1
            ), invalid_links AS (
                SELECT child.id
                FROM pg_temp.recovery_grocery_extra_occurrences child
                LEFT JOIN pg_temp.recovery_grocery_extra_occurrences predecessor
                    ON predecessor.id = child.predecessor_id
                WHERE child.predecessor_id IS NOT NULL
                  AND (predecessor.id IS NULL
                    OR predecessor.lineage_id <> child.lineage_id
                    OR predecessor.week_start_date + 7 <> child.week_start_date
                    OR predecessor.checked
                    OR predecessor.removed_at IS NOT NULL)
            )
            SELECT (SELECT count(*) FROM invalid_roots) + (SELECT count(*) FROM invalid_links)
            """, ct);
        if (!long.TryParse(invalidGroceryExtraLineageCount, out var invalidLineages) || invalidLineages != 0)
            throw new InvalidDataException("grocery_extra_occurrences contains invalid lineage relationships.");
        using var history = JsonDocument.Parse(await ReadSnapshotTextAsync("weekly-household-interest.json"));
        if (history.RootElement.GetProperty("version").GetInt32() != 1 || history.RootElement.GetProperty("generation").GetGuid() == Guid.Empty)
            throw new InvalidDataException("Invalid history sidecar version or generation.");
        var rows = history.RootElement.GetProperty("rows").Deserialize<List<WeeklyHouseholdInterest>>(Json) ?? throw new InvalidDataException("Missing history rows.");
        using var expected = JsonDocument.Parse(await ReadSnapshotTextAsync("tables/weekly_household_interest.json"));
        if (rows.Count != expected.RootElement.GetArrayLength() || rows.Select(r => (r.WeekStartDate, r.RecipeId)).Distinct().Count() != rows.Count)
            throw new InvalidDataException("History membership mismatch.");
        foreach (var row in expected.RootElement.EnumerateArray())
        {
            var match = rows.SingleOrDefault(r => r.RecipeId == row.GetProperty("recipe_id").GetGuid() && r.WeekStartDate.ToString("yyyy-MM-dd") == row.GetProperty("week_start_date").GetString());
            if (match is null || match.PositiveCount != row.GetProperty("positive_count").GetInt32() || match.Selected != row.GetProperty("selected").GetBoolean() || match.CloseId != row.GetProperty("close_id").GetGuid() || match.CapturedAt != row.GetProperty("captured_at").GetDateTimeOffset())
                throw new InvalidDataException("History content mismatch.");
        }
    }
}
