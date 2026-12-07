using System.Text.Json;
using System.Text.Json.Nodes;
using Npgsql;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class RecoveryTableValidator
{
    internal static async Task ValidateCurrentSnapshotAsync(RecoverySnapshotService service, FoodVocabularyStore vocabulary,
        CurrentSnapshotSource source, CancellationToken ct)
    {
        await using var connection = await service.OpenAsync(ct);
        await using var transaction = await connection.BeginTransactionAsync(ct);
        try { await ValidateTablesAsync(vocabulary, connection, string.Empty, source.Manifest, ct, source.Manifest.Version == 4, source.Artifacts); }
        catch (PostgresException error) when (error.SqlState.StartsWith("22", StringComparison.Ordinal)
            || error.SqlState.StartsWith("23", StringComparison.Ordinal))
        { throw new InvalidDataException("Snapshot database validation failed: " + error.MessageText, error); }
    }

    internal static Task<string> WritableColumnsAsync(NpgsqlConnection connection, string table, CancellationToken ct)
        => RecoverySnapshotService.ScalarAsync(connection, $"SELECT string_agg(column_name,',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema='public' AND table_name='{table}' AND is_generated='NEVER'", ct);

    internal static async Task ValidateTablesAsync(FoodVocabularyStore vocabulary, NpgsqlConnection connection, string stage,
        RecoveryManifest manifest, CancellationToken ct, bool demo = false, IReadOnlyDictionary<string, byte[]>? artifacts = null)
    {
        try { await ValidateTablesCoreAsync(vocabulary, connection, stage, manifest, ct, demo, artifacts); }
        catch (Exception error) when (error is JsonException or KeyNotFoundException or FormatException or InvalidOperationException or OverflowException)
        { throw new InvalidDataException("Snapshot database or history rows have an invalid content shape.", error); }
    }

    private static async Task ValidateTablesCoreAsync(FoodVocabularyStore vocabulary, NpgsqlConnection connection, string stage,
        RecoveryManifest manifest, CancellationToken ct, bool demo, IReadOnlyDictionary<string, byte[]>? artifacts)
    {
        Task<string> ReadSnapshotTextAsync(string path)
        {
            if (artifacts is null) return File.ReadAllTextAsync(Path.Combine(stage, ".snapshot", path), ct);
            if (!artifacts.TryGetValue(path, out var bytes)) throw new InvalidDataException("A required snapshot artifact is missing.");
            return Task.FromResult(RecoverySnapshotReader.SnapshotText(bytes));
        }
        var tables = RecoverySnapshotReader.FormatTables(manifest.Version, demo, manifest.Tables);
        var current = RecoverySnapshotReader.IsCurrentFormat(manifest.Version, demo);
        if (demo) await RecoveryDemoBaselineCoordinator.ValidateDemoInventoryAsync(vocabulary, connection, ct, current, prospectiveDemoInvalidation: true);
        var schemaTables = demo
            ? (current
                ? (tables.Contains("hosting_occasions", StringComparer.Ordinal)
                    ? RecoveryDemoBaselineCoordinator.CurrentDemoDispositions.Keys
                    : RecoveryDemoBaselineCoordinator.CurrentDemoDispositions.Keys.Except(RecoverySnapshotService.HostingTables, StringComparer.Ordinal))
                : RecoveryDemoBaselineCoordinator.DemoDispositions.Keys).Order().ToArray()
            : tables;
        if (manifest.Schema != await RecoverySnapshotService.SchemaAsync(connection, ct, schemaTables)) throw new InvalidDataException("Snapshot schema is incompatible; use the matching application version or migrate a separate copy.");
        foreach (var table in tables)
        {
            var text = await ReadSnapshotTextAsync("tables/" + table + ".json");
            using var parsed = JsonDocument.Parse(text);
            if (demo && RecoveryDemoBaselineCoordinator.NormalizeDemoRows(table, text, current) != JsonNode.Parse(text)!.ToJsonString())
                throw new InvalidDataException($"Demo {table} must satisfy its declared fresh-state disposition.");
            if (parsed.RootElement.ValueKind != JsonValueKind.Array) throw new InvalidDataException($"{table} must be an explicit array.");
            var writable = await WritableColumnsAsync(connection, table, ct);
            var columns = writable.Split(',').ToHashSet();
            foreach (var row in parsed.RootElement.EnumerateArray())
                if (row.ValueKind != JsonValueKind.Object || !columns.SetEquals(row.EnumerateObject().Select(p => p.Name)) || row.EnumerateObject().Count() != columns.Count)
                    throw new InvalidDataException($"{table} row has missing, duplicate or unknown fields.");
            await RecoverySnapshotService.ScalarAsync(connection, $"CREATE TEMP TABLE recovery_{table} (LIKE public.{table} INCLUDING ALL) ON COMMIT DROP; INSERT INTO pg_temp.recovery_{table} ({writable}) SELECT {writable} FROM jsonb_populate_recordset(NULL::public.{table}, @json)", ct, text);
        }
        if (!current) await RecoveryDemoBaselineCoordinator.ValidateLegacyTableAuthorityAsync(connection, ct);
        if (demo)
            RecoveryDemoBaselineCoordinator.ValidateDemoSettingReferences(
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
            await RecoverySnapshotService.ScalarAsync(connection, $"ALTER TABLE pg_temp.recovery_{table} ADD {rewritten}", ct);
        }
        var invalidGroceryExtraLineageCount = await RecoverySnapshotService.ScalarAsync(connection, """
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
        var rows = history.RootElement.GetProperty("rows").Deserialize<List<WeeklyHouseholdInterest>>(RecoverySnapshotService.Json) ?? throw new InvalidDataException("Missing history rows.");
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
