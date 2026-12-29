using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record DemoBaselineInspection(bool Ready, Guid? BaselineId, string[] Missing, string? ErrorCode, string RecoveryState);

internal static class RecoveryDemoBaselineCoordinator
{
    internal static readonly string[] DemoTables = [.. RecoverySnapshotService.Tables, "recipe_search_documents"];
    internal static readonly IReadOnlyDictionary<string, string> DemoDispositions = new SortedDictionary<string, string>(StringComparer.Ordinal)
    {
        ["ai_batch_jobs"] = "clear",
        ["ai_batch_job_items"] = "clear",
        ["family_members"] = "restore",
        ["recipes"] = "restore-clear-cooking-history",
        ["structured_recipe_operations"] = "restore",
        ["recipe_file_publications"] = "restore",
        ["recipe_search_documents"] = "restore-compatible-rebuild-lexical",
        ["feature_flag_overrides"] = "restore",
        ["family_settings"] = "restore-declared-keys",
        ["ingredient_categories"] = "restore",
        ["recipe_import_reports"] = "clear",
        ["duplicate_review_dismissals"] = "clear",
        ["recipe_repair_intents"] = "clear",
        ["workflow_child_intents"] = "retain-original-commands",
        ["workflow_reset_intents"] = "retain-original-commands",
        ["workflow_processor_attempts"] = "retain-original-observations",
        ["workflow_launch_intents"] = "retain-original-commands",
        ["workflow_lifecycle_records"] = "retain-inert-history",
        ["maintenance_command_lifecycle_records"] = "retain-inert-history",
        ["recipe_physical_deletions"] = "retain-physical-lifecycle",
        ["weekly_plans"] = "clear",
        ["calendar_events"] = "clear",
        ["supper_dishes"] = "clear",
        ["grocery_extra_occurrences"] = "clear",
        ["grocery_mutation_outcomes"] = "clear",
        ["supper_servings"] = "clear",
        ["schedule_revision_state"] = "clear",
        ["recipe_votes"] = "clear",
        ["weekly_household_interest"] = "clear",
        ["voting_round_state"] = "fresh-current-round",
        ["recipe_search_filter_state"] = "rebuild",
        ["recipe_search_affinity_facts"] = "rebuild",
        ["workflow_instances"] = "fence-except-reset-and-qualified-future-dreaming",
        ["workflow_tasks"] = "fence-except-reset-and-qualified-future-dreaming",
        ["maintenance_commands"] = "invalidate",
        ["recovery_publication"] = "fresh-publication",
        ["household_food_overrides"] = "restore",
        ["hosting_occasions"] = "clear",
        ["hosting_guest_tokens"] = "clear",
        ["hosting_mutation_outcomes"] = "clear",
        ["agent_suggestions"] = "clear"
    };
    private static readonly HashSet<string> DemoClearTables = ["recipe_repair_intents", "recipe_import_reports", "duplicate_review_dismissals", "weekly_plans", "calendar_events", "supper_dishes", "weekly_household_interest", "grocery_extra_occurrences", "supper_servings", "grocery_mutation_outcomes", "schedule_revision_state", "hosting_occasions", "hosting_guest_tokens", "hosting_mutation_outcomes", "agent_suggestions"];

    internal static string ResolveDemoBaselineRoot(DataRootResolver data, RecipesRootResolver recipes)
    {
        var root = Path.GetFullPath(Path.Combine(data.Root, "demo"));
        RecoverySnapshotService.RejectLinks(root);
        if (RecoverySnapshotService.Contains(root, recipes.BaseRoot) || RecoverySnapshotService.Contains(recipes.BaseRoot, root))
            throw new InvalidOperationException("Demo baseline storage must be outside the active recipe root.");
        return root;
    }

    private static string DemoSelectionPath(string root) => Path.Combine(root, "current");

    internal static async Task<RecoveryResult> CaptureDemoAsync(RecoverySnapshotService service,
        RecipesRootResolver recipes, DataRootResolver data, DemoModeOptions demoPolicy, CancellationToken ct)
    {
        demoPolicy.EnsureManagementAvailable();
        var root = ResolveDemoBaselineRoot(data, recipes);
        Directory.CreateDirectory(recipes.BaseRoot);
        var marker = Path.Combine(recipes.BaseRoot, ".demo-coordination");
        if (!File.Exists(marker)) await File.WriteAllTextAsync(marker, "2", ct);
        RecoveryDurability.Flush(marker);
        RecoveryDurability.Flush(recipes.BaseRoot);
        var captured = await service.CaptureToAsync(root, true, ct);
        var id = captured.SnapshotId!.Value;
        var source = Path.Combine(root, id.ToString("N"));
        var validation = Path.Combine(root, ".validate-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(validation);
        try
        {
            var manifest = await service.ValidateAndStageAsync(source, validation, id, ct, true);
            await using var connection = await service.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await service.ValidateTablesAsync(connection, validation, manifest, ct, true);
            await SelectDemoAsync(root, id, ct);
            return new("completed", "Complete demo baseline selected; calendar, plans, groceries and voting/cooking activity will reset empty.", id);
        }
        finally { if (Directory.Exists(validation)) Directory.Delete(validation, true); }
    }

    private static async Task SelectDemoAsync(string root, Guid id, CancellationToken ct)
    {
        var selection = DemoSelectionPath(root);
        var temporary = selection + "." + Guid.NewGuid().ToString("N");
        try
        {
            await using (var stream = new FileStream(temporary, FileMode.CreateNew, FileAccess.Write, FileShare.None))
            {
                await stream.WriteAsync(System.Text.Encoding.UTF8.GetBytes(id.ToString("N")), ct);
                stream.Flush(true);
            }
            ct.ThrowIfCancellationRequested();
            File.Move(temporary, selection, true);
            RecoveryDurability.Flush(root);
        }
        finally { if (File.Exists(temporary)) File.Delete(temporary); }
    }

    internal static Task<RecoveryResult> RestoreDemoAsync(RecoverySnapshotService service,
        RecipesRootResolver recipes, DataRootResolver data, Guid? workflowInstanceId, CancellationToken ct)
    {
        var root = ResolveDemoBaselineRoot(data, recipes);
        var selection = DemoSelectionPath(root);
        RecoverySnapshotService.RejectLinks(selection);
        if (!File.Exists(selection) || !Guid.TryParseExact(File.ReadAllText(selection).Trim(), "N", out var id))
            throw new InvalidDataException("Complete demo baseline required. Disable demo mode and recapture the prepared household.");
        return service.RestoreFromAsync(Path.Combine(root, id.ToString("N")), id, ct, true, workflowInstanceId);
    }

    internal static async Task<DemoBaselineInspection> InspectDemoAsync(RecoverySnapshotService service,
        RecipesRootResolver recipes, DataRootResolver data, CancellationToken ct)
    {
        var state = File.Exists(service.JournalPath) ? "reconciliation-required" : "available";
        if (!File.Exists(Path.Combine(data.Root, "demo", "current")))
            return new(false, null, ["current"], "RECAPTURE_REQUIRED", state);
        string? stage = null;
        Guid? selected = null;
        try
        {
            var root = ResolveDemoBaselineRoot(data, recipes);
            var selection = DemoSelectionPath(root);
            RecoverySnapshotService.RejectLinks(selection);
            if (!Guid.TryParseExact(File.ReadAllText(selection).Trim(), "N", out var id))
                return new(false, null, ["current"], "RECAPTURE_REQUIRED", state);
            selected = id;
            var source = Path.Combine(root, id.ToString("N"));
            stage = Path.Combine(root, ".inspect-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(stage);
            var manifest = await service.ValidateAndStageAsync(source, stage, id, ct, true);
            await using var connection = await service.OpenAsync(ct);
            await using var transaction = await connection.BeginTransactionAsync(ct);
            await service.ValidateTablesAsync(connection, stage, manifest, ct, true);
            return new(true, id, [], null, state);
        }
        catch (Exception ex) when (ex is InvalidDataException or IOException or JsonException or InvalidOperationException or NpgsqlException)
        {
            return new(false, selected, [], "BASELINE_INVALID", state);
        }
        finally { if (stage is not null && Directory.Exists(stage)) Directory.Delete(stage, true); }
    }

    internal static string NormalizeDemoRows(string table, string rows)
    {
        if (DemoClearTables.Contains(table)) return "[]";
        var values = JsonNode.Parse(rows)!.AsArray();
        if (table == "recipe_search_documents")
            foreach (var row in values) row!.AsObject().Remove("embedding");
        if (table == "recipes")
            foreach (var row in values)
            {
                var obj = row!.AsObject();
                obj["last_cooked_date"] = null;
                foreach (var retiredKey in new[]
                {
                    "is_healthy_choice", "dietary_profile", "fop_flags", "fop_classification",
                    "health_profile", "health_event", "balance_summary",
                    "isHealthyChoice", "dietaryProfile", "fopFlags", "fopClassification",
                    "healthProfile", "healthEvent", "balanceSummary"
                })
                {
                    obj.Remove(retiredKey);
                }
                if (obj["cooked_suppressed"]!.GetValue<bool>())
                {
                    var recipe = new Recipe
                    {
                        SupperSuitable = obj["supper_suitable"]?.GetValue<bool>(),
                        MealTypes = obj["meal_types"]?.Deserialize<string[]>(),
                        RotationHumanOff = obj["rotation_human_off"]!.GetValue<bool>()
                    };
                    obj["cooked_suppressed"] = false;
                    obj["is_discoverable"] = obj["is_ready"]!.GetValue<bool>() && RecipeRotation.Suitable(recipe) && !recipe.RotationHumanOff;
                }
            }
        if (table == "family_settings" && values.Any(row => row!["key"]!.GetValue<string>() is not ("family_goto" or SupperServingsService.DefaultKey or SettingsService.AisleOrderKey or SettingsService.QuickVotesKey or SettingsService.CapturePaceKey)
            && row["key"]!.GetValue<string>() != "food_vocabulary_publication"))
            throw new InvalidDataException("Unclassified household setting; declare ownership before demo capture/reset.");
        return values.ToJsonString();
    }

    internal static async Task ValidateDemoInventoryAsync(NpgsqlConnection connection, CancellationToken ct)
    {
        var names = await RecoverySnapshotService.ScalarAsync(connection, "SELECT string_agg(tablename,',' ORDER BY tablename) FROM pg_tables WHERE schemaname='public'", ct);
        var actual = names.Split(',');
        if (!actual.SequenceEqual(DemoDispositions.Keys.Order()))
            throw new InvalidDataException("Household schema has unclassified state; recapture requires an explicit disposition for every table.");
    }

    internal static void ValidateDemoSettingReferences(string settingRows, string recipeRows)
    {
        using var recipes = JsonDocument.Parse(recipeRows);
        var ids = recipes.RootElement.EnumerateArray().Select(r => r.GetProperty("id").GetGuid()).ToHashSet();
        using var settings = JsonDocument.Parse(settingRows);
        foreach (var row in settings.RootElement.EnumerateArray())
        {
            var value = row.GetProperty("value");
            if (row.GetProperty("key").GetString() == "food_vocabulary_publication")
            {
                _ = FoodVocabularyStore.InspectMembership(value.GetRawText());
                continue;
            }
            if (row.GetProperty("key").GetString() == SupperServingsService.DefaultKey)
            {
                SupperServingsService.ValidateDefaultSetting(value);
                continue;
            }
            if (row.GetProperty("key").GetString() is SettingsService.AisleOrderKey or SettingsService.QuickVotesKey or SettingsService.CapturePaceKey)
            {
                continue;
            }
            if (value.ValueKind != JsonValueKind.Object || !value.TryGetProperty("items", out var items) || items.ValueKind != JsonValueKind.Array)
                throw new InvalidDataException("Declared family_goto setting must contain an explicit items array.");
            foreach (var item in items.EnumerateArray())
                if (item.ValueKind != JsonValueKind.Object || !item.TryGetProperty("recipeId", out var reference)
                    || reference.ValueKind != JsonValueKind.String || !reference.TryGetGuid(out var id) || !ids.Contains(id))
                    throw new InvalidDataException("Declared family_goto setting references a recipe outside the baseline.");
        }
    }

    internal static async Task ResetDemoActivityAsync(IConfiguration configuration, IClock clock, NpgsqlConnection connection,
        NpgsqlTransaction transaction, Guid? workflowInstanceId, CancellationToken ct)
    {
        var anchor = new DeploymentCalendar(configuration).Capture(clock.UtcNow).CurrentWeekStartDate;
        await RecoverySnapshotService.ScalarAsync(connection, "DELETE FROM ai_batch_job_items; DELETE FROM ai_batch_jobs; DELETE FROM recipe_votes; DELETE FROM voting_round_state; DELETE FROM recipe_search_filter_state; DELETE FROM recipe_search_affinity_facts", ct);
        var round = Guid.NewGuid();
        await RecoverySnapshotService.ScalarAsync(connection, $"INSERT INTO voting_round_state(id,round_id,history_generation,requires_round_identity,week_start_date) VALUES(1,'{round}','{Guid.NewGuid()}',true,'{anchor:yyyy-MM-dd}')", ct);
        await using var restored = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(connection).Options);
        await restored.Database.UseTransactionAsync(transaction, ct);
        restored.WeeklyPlans.Add(new WeeklyPlan
        {
            WeekStartDate = anchor,
            Status = WeeklyPlanStatus.VotingOpen,
            VotingRoundId = round,
            RequiresRoundIdentity = true,
            CreatedAt = clock.UtcNow,
            GroceryState = "{}",
            GroceryItems = "[]"
        });
        var futureMaintenance = await restored.WorkflowInstances.AsNoTracking().Include(i => i.Tasks)
            .Where(i => i.WorkflowId == "dreaming" && i.Status == WorkflowStatus.Pending).ToListAsync(ct);
        var preserved = futureMaintenance.Where(i => IsSafeFutureDemoMaintenance(i, clock.UtcNow)).Select(i => i.Id).ToHashSet();
        preserved.Add(workflowInstanceId ?? Guid.Empty);
        var preserve = string.Join(',', preserved.Select(id => $"'{id}'"));
        await RecoverySnapshotService.ScalarAsync(connection, $"UPDATE workflow_tasks SET child_launch_intent_id=NULL WHERE instance_id NOT IN ({preserve}); UPDATE workflow_tasks SET status=4,error_message='Invalidated by demo reset' WHERE status IN (0,1,2,5) AND instance_id NOT IN ({preserve}); UPDATE workflow_instances SET status=3,updated_at='{clock.UtcNow:O}'::timestamptz WHERE status IN (0,1,4) AND id NOT IN ({preserve}); UPDATE maintenance_commands SET status='skipped',completed_at='{clock.UtcNow:O}'::timestamptz,last_error='Invalidated by demo reset' WHERE status IN ('pending','processing')", ct);
        var builder = new RecipeSearchDocumentBuilder();
        var documents = await restored.RecipeSearchDocuments.ToDictionaryAsync(d => d.RecipeId, ct);
        foreach (var recipe in await restored.Recipes.AsNoTracking().ToListAsync(ct))
        {
            var content = builder.Build(recipe);
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
            if (!documents.TryGetValue(recipe.Id, out var document))
            {
                document = new RecipeSearchDocument { RecipeId = recipe.Id };
                restored.RecipeSearchDocuments.Add(document);
            }
            var compatible = document.EmbeddingJson is not null && document.EmbeddingFingerprint == fingerprint;
            if (!compatible) { document.Embedding = null; document.EmbeddingFingerprint = null; }
            document.EmbeddingStatus = compatible ? "ready" : "pending";
            document.DocumentText = content.DocumentText;
            document.SearchMetadata = content.SearchMetadata;
            document.SchemaVersion = content.SchemaVersion;
            document.SourceFingerprint = fingerprint;
            document.IndexStatus = "ready";
            document.LastIndexedAt = clock.UtcNow;
        }
        await restored.SaveChangesAsync(ct);
        await new RecipeSearchFilterMaterializer(restored, clock).MaterializeAsync(ct);
    }

    private static bool IsSafeFutureDemoMaintenance(WorkflowInstance instance, DateTimeOffset now)
    {
        var roots = instance.Tasks.Where(t => t.DependsOn.Length == 0).ToArray();
        return roots.Length != 0 && roots.All(t => t.Status == Models.TaskStatus.Pending && t.ScheduledAt > now)
            && instance.Tasks.All(t => t.Status is Models.TaskStatus.Waiting or Models.TaskStatus.Pending && t.RetryCount == 0)
            && IsReviewedDemoMaintenanceGraph(instance);
    }

    internal static bool IsReviewedDemoMaintenanceGraph(WorkflowInstance instance)
    {
        try
        {
            using var parameters = JsonDocument.Parse(instance.Parameters ?? "{}");
            if (parameters.RootElement.ValueKind != JsonValueKind.Object || parameters.RootElement.EnumerateObject().Any()) return false;
            foreach (var task in instance.Tasks)
            {
                if (task.ProcessorName is "PruneWorkflows" or "ProcessMaintenanceCommands" or "PruneMaintenanceCommands"
                    or "FinalizeOverdueMeals" or "CloseExpiredVoting" or "RolloverGroceryExtras" or "DetectDuplicateRecipes" or "ReconcileRecipeRotation"
                    or "MaterializeRecipeSearchFilters" or "GenerateDreamingReport") continue;
                if (task.ProcessorName != "StartWorkflow") return false;
                using var payload = JsonDocument.Parse(task.Payload ?? "{}");
                if (!payload.RootElement.TryGetProperty("workflowId", out var target)
                    || target.GetString() is not ("db-backup" or "sync-to-disk" or "search-reconciliation" or "dreaming")) return false;
            }
            return true;
        }
        catch (JsonException) { return false; }
        catch (InvalidOperationException) { return false; }
    }
}
