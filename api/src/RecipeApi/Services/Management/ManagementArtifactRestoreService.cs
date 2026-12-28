using System.Globalization;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementArtifactRestoreService(
    RecipeDbContext db,
    DataRootResolver dataRoot,
    IClock clock,
    ILogger logger)
{
    private const int CategoryBatchSize = 500;
    private string DataRoot => dataRoot.Root;
    private string HouseholdStatePath => SyncBundlePublisher.HouseholdStatePath(DataRoot);

    public async Task RestoreRecipeImportReportsAsync(CancellationToken ct)
    {
        List<RecipeImportReportBackup> reports;
        try
        {
            using var document = await SyncBundlePublisher.TryReadHouseholdStateAsync(DataRoot, ct);
            if (document is null)
            {
                logger.LogInformation("Household state backup not found at {Path}; skipping import reports", HouseholdStatePath);
                return;
            }
            if (!document.Root.TryGetProperty("recipeImportReports", out var reportsProp) || reportsProp.ValueKind == JsonValueKind.Null)
                return;

            reports = reportsProp.Deserialize<List<RecipeImportReportBackup>>(JsonDefaults.CamelCase) ?? [];
        }
        catch (Exception ex) when (ex is JsonException or IOException or InvalidDataException)
        {
            logger.LogError(ex, "Failed to read recipe import reports from {Path}; skipping", HouseholdStatePath);
            return;
        }

        var recipeIds = await db.Recipes
            .IgnoreQueryFilters()
            .Select(recipe => recipe.Id)
            .ToHashSetAsync(ct);
        var memberIds = await db.FamilyMembers
            .Select(member => member.Id)
            .ToHashSetAsync(ct);

        var restoredCount = 0;
        foreach (var backup in reports)
        {
            if (ct.IsCancellationRequested) break;
            if (!recipeIds.Contains(backup.RecipeId))
            {
                logger.LogWarning("Skipping recipe import report for missing recipe {RecipeId}", backup.RecipeId);
                continue;
            }

            var interrupted = backup.Status == RecipeImportReportStatus.Reimporting;
            var existing = await db.RecipeImportReports.FindAsync([backup.RecipeId], ct);
            if (existing is null)
            {
                existing = new RecipeImportReport { RecipeId = backup.RecipeId };
                db.RecipeImportReports.Add(existing);
            }

            existing.Reasons = backup.Reasons;
            existing.Note = backup.Note;
            existing.Status = interrupted ? RecipeImportReportStatus.Reported : backup.Status;
            existing.ReportedBy = backup.ReportedBy is Guid reportedBy && memberIds.Contains(reportedBy)
                ? reportedBy
                : null;
            existing.UpdatedBy = backup.UpdatedBy is Guid updatedBy && memberIds.Contains(updatedBy)
                ? updatedBy
                : null;
            existing.CreatedAt = backup.CreatedAt;
            existing.UpdatedAt = backup.UpdatedAt;
            existing.LastWorkflowInstanceId = interrupted ? null : backup.LastWorkflowInstanceId;
            existing.LastAttemptAt = interrupted ? null : backup.LastAttemptAt;
            existing.ReimportedAt = interrupted ? null : backup.ReimportedAt;
            existing.LastError = interrupted ? null : backup.LastError;
            restoredCount++;
        }

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} recipe import reports from {Path}", restoredCount, HouseholdStatePath);
    }

    public Task RestoreIngredientCategoriesAsync(CancellationToken ct)
    {
        SyncBundlePublisher.EnsurePublishedOrRecover(DataRoot);
        return RestoreIngredientCategoriesFromPathAsync(SyncBundlePublisher.IngredientCategoriesPath(DataRoot), ct);
    }

    public async Task<int> RestoreIngredientCategoriesFromPathAsync(string categoriesPath, CancellationToken ct)
    {
        if (!File.Exists(categoriesPath))
        {
            logger.LogWarning("Ingredient categories file not found at {Path}, skipping", categoriesPath);
            return 0;
        }

        var categoriesUpserted = 0;
        var batch = new List<(string NormalizedKey, string GrocerySection, double Confidence, string Source, DateTimeOffset CreatedAt)>(CategoryBatchSize);
        var isFirstRecord = true;

        await foreach (var (lineNumber, fields, rawRecord) in StreamingCsvCodec.ReadRecordsAsync(categoriesPath, ct))
        {
            if (isFirstRecord)
            {
                isFirstRecord = false;
                continue;
            }
            if (string.IsNullOrWhiteSpace(rawRecord)) continue;

            try
            {
                if (fields.Length < 5)
                {
                    logger.LogError("Malformed row at line {Line} in ingredient-categories.csv (expected 5 fields, got {Count}): {Row}",
                        lineNumber, fields.Length, rawRecord);
                    continue;
                }

                var normalizedKey = fields[0];
                var grocerySection = fields[1];
                var confidenceStr = fields[2];
                var source = fields[3];
                var createdAtStr = fields[4];

                if (string.IsNullOrWhiteSpace(normalizedKey) || string.IsNullOrWhiteSpace(grocerySection))
                {
                    logger.LogError("Malformed row at line {Line} in ingredient-categories.csv (empty required field): {Row}",
                        lineNumber, rawRecord);
                    continue;
                }

                if (!double.TryParse(confidenceStr, NumberStyles.Float, CultureInfo.InvariantCulture, out var confidence))
                {
                    logger.LogError("Malformed row at line {Line} in ingredient-categories.csv (invalid confidence '{Confidence}'): {Row}",
                        lineNumber, confidenceStr, rawRecord);
                    continue;
                }

                if (!DateTimeOffset.TryParse(createdAtStr, null, DateTimeStyles.RoundtripKind, out var createdAt))
                {
                    logger.LogError("Malformed row at line {Line} in ingredient-categories.csv (invalid created_at '{CreatedAt}'): {Row}",
                        lineNumber, createdAtStr, rawRecord);
                    continue;
                }

                batch.Add((normalizedKey, grocerySection, confidence, source, createdAt));
                if (batch.Count >= CategoryBatchSize)
                {
                    categoriesUpserted += await UpsertCategoryBatchAsync(batch, ct);
                    batch.Clear();
                }
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error processing row at line {Line} in ingredient-categories.csv: {Row}", lineNumber, rawRecord);
            }
        }

        if (batch.Count > 0)
            categoriesUpserted += await UpsertCategoryBatchAsync(batch, ct);

        logger.LogInformation("Restored {Count} ingredient categories from {Path}", categoriesUpserted, categoriesPath);
        return categoriesUpserted;
    }

    private async Task<int> UpsertCategoryBatchAsync(
        List<(string NormalizedKey, string GrocerySection, double Confidence, string Source, DateTimeOffset CreatedAt)> batch,
        CancellationToken ct)
    {
        var keys = batch.Select(row => row.NormalizedKey).Distinct(StringComparer.Ordinal).ToArray();
        var existingByKey = await db.IngredientCategories
            .Where(category => keys.Contains(category.NormalizedKey))
            .ToDictionaryAsync(category => category.NormalizedKey, StringComparer.Ordinal, ct);

        var now = clock.UtcNow;
        foreach (var row in batch)
        {
            if (existingByKey.TryGetValue(row.NormalizedKey, out var existing))
            {
                existing.GrocerySection = row.GrocerySection;
                existing.Confidence = row.Confidence;
                existing.Source = row.Source;
                existing.UpdatedAt = now;
            }
            else
            {
                var entity = new IngredientCategory
                {
                    NormalizedKey = row.NormalizedKey,
                    GrocerySection = row.GrocerySection,
                    Confidence = row.Confidence,
                    Source = row.Source,
                    CreatedAt = row.CreatedAt,
                    UpdatedAt = now
                };
                db.IngredientCategories.Add(entity);
                existingByKey[row.NormalizedKey] = entity;
            }
        }

        await db.SaveChangesAsync(ct);
        return batch.Count;
    }

    public async Task<GroceryExtraBackup?> ReadGroceryExtraBackupAsync(CancellationToken ct)
    {
        using var document = await SyncBundlePublisher.TryReadHouseholdStateAsync(DataRoot, ct);
        if (document is null) return null;
        if (!document.Root.TryGetProperty("groceryExtras", out var section) || section.ValueKind == JsonValueKind.Null)
            return null;

        var backup = section.Deserialize<GroceryExtraBackup>(JsonDefaults.CamelCase)
            ?? throw new InvalidDataException("groceryExtras section in household-state.json is invalid.");
        if (backup.Version != 1 || backup.Occurrences is null)
            throw new InvalidDataException("groceryExtras section has an unsupported or incomplete envelope.");

        ValidateGroceryExtraHistory(backup.Occurrences);
        return backup;
    }

    internal static void ValidateGroceryExtraHistory(IReadOnlyList<GroceryExtraOccurrence> rows)
    {
        if (rows.Any(row => row.Id == Guid.Empty || row.LineageId == Guid.Empty || row.Version < 1
            || row.WeekStartDate.DayOfWeek != DayOfWeek.Monday || string.IsNullOrWhiteSpace(row.Name) || row.Name.Length > 200
            || string.IsNullOrWhiteSpace(row.NormalizedKey) || !GrocerySections.IsStandardName(row.GrocerySection))
            || rows.Select(row => row.Id).Distinct().Count() != rows.Count
            || rows.GroupBy(row => (row.LineageId, row.WeekStartDate)).Any(group => group.Count() != 1)
            || rows.Where(row => row.PredecessorId is not null).GroupBy(row => row.PredecessorId).Any(group => group.Count() != 1))
            throw new InvalidDataException("grocery-extras.json contains invalid identities or occurrence values.");

        foreach (var lineage in rows.GroupBy(row => row.LineageId))
        {
            var ordered = lineage.OrderBy(row => row.WeekStartDate).ToArray();
            if (ordered[0].PredecessorId is not null)
                throw new InvalidDataException("grocery-extras.json contains an invalid lineage root.");
            for (var index = 1; index < ordered.Length; index++)
            {
                var predecessor = ordered[index - 1];
                var row = ordered[index];
                if (row.PredecessorId != predecessor.Id
                    || predecessor.WeekStartDate.AddDays(7) != row.WeekStartDate
                    || predecessor.Checked
                    || predecessor.RemovedAt is not null)
                    throw new InvalidDataException("grocery-extras.json contains an invalid lineage.");
            }
        }
    }

    public async Task MergeGroceryExtraBackupAsync(GroceryExtraBackup backup, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE grocery_extra_occurrences IN SHARE ROW EXCLUSIVE MODE", ct);
        var representedIds = backup.Occurrences.Select(row => row.Id).ToHashSet();
        var destination = await db.GroceryExtraOccurrences.AsNoTracking().ToListAsync(ct);
        ValidateGroceryExtraHistory(destination.Where(row => !representedIds.Contains(row.Id))
            .Concat(backup.Occurrences).ToArray());
        foreach (var source in backup.Occurrences)
        {
            var target = await db.GroceryExtraOccurrences.SingleOrDefaultAsync(row => row.Id == source.Id, ct);
            if (target is null)
            {
                db.GroceryExtraOccurrences.Add(new GroceryExtraOccurrence
                {
                    Id = source.Id,
                    LineageId = source.LineageId,
                    PredecessorId = source.PredecessorId,
                    WeekStartDate = source.WeekStartDate,
                    Name = source.Name,
                    CreationName = source.CreationName,
                    NormalizedKey = source.NormalizedKey,
                    GrocerySection = source.GrocerySection,
                    Checked = source.Checked,
                    RemovedAt = source.RemovedAt,
                    Version = source.Version,
                    CreatedAt = source.CreatedAt,
                    UpdatedAt = source.UpdatedAt
                });
            }
            else
            {
                target.LineageId = source.LineageId;
                target.PredecessorId = source.PredecessorId;
                target.WeekStartDate = source.WeekStartDate;
                target.Name = source.Name;
                target.CreationName = source.CreationName ?? target.CreationName;
                target.NormalizedKey = source.NormalizedKey;
                target.GrocerySection = source.GrocerySection;
                target.Checked = source.Checked;
                target.RemovedAt = source.RemovedAt;
                target.Version = source.Version;
                target.CreatedAt = source.CreatedAt;
                target.UpdatedAt = source.UpdatedAt;
            }
        }
        await db.SaveChangesAsync(ct);
        if (transaction is not null) await transaction.CommitAsync(ct);
    }
}
