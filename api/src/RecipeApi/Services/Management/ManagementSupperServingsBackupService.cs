using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed record SupperServingsBackup(
    int Version,
    JsonElement DefaultServings,
    Guid? DefaultVersion,
    DateTimeOffset? DefaultUpdatedAt,
    List<SupperServing> Days);

internal sealed class ManagementSupperServingsBackupService(
    RecipeDbContext db,
    DataRootResolver dataRoot,
    IClock clock,
    DeploymentCalendar calendar)
{
    public async Task<SupperServingsBackup> BuildSnapshotAsync(CancellationToken ct)
    {
        var setting = await db.FamilySettings.AsNoTracking().SingleOrDefaultAsync(x => x.Key == SupperServingsService.DefaultKey, ct);
        var usual = setting is null ? null : SupperServingsService.ValidateDefaultSetting(setting.Value);
        Guid? version = setting?.Value.TryGetProperty("version", out var stored) == true ? stored.GetGuid() : null;
        var rows = await db.SupperServings.AsNoTracking().OrderBy(x => x.Date).ToListAsync(ct);
        return new SupperServingsBackup(1, JsonSerializer.SerializeToElement(usual), version, setting?.UpdatedAt, rows);
    }

    public async Task ExportSupperServingsAsync(CancellationToken ct)
    {
        var snapshot = await BuildSnapshotAsync(ct);
        if (SyncBundlePublisher.CurrentStageDirectory is not null)
        {
            var stagePath = Path.Combine(SyncBundlePublisher.CurrentStageDirectory, ".supper-servings.stage.json");
            await ManagementSharedHelpers.WriteJsonAsync(stagePath, snapshot, ct);
            return;
        }

        var statePath = SyncBundlePublisher.HouseholdStatePath(dataRoot.Root);
        if (File.Exists(statePath))
        {
            using var doc = await SyncBundlePublisher.TryReadHouseholdStateAsync(dataRoot.Root, ct);
            if (doc is not null)
            {
                var updated = JsonSerializer.Deserialize<HouseholdStateEnvelope>(doc.Root.GetRawText(), JsonDefaults.CamelCase);
                if (updated is not null)
                {
                    await ManagementSharedHelpers.WriteJsonAsync(statePath, updated with { SupperServings = snapshot }, ct);
                    return;
                }
            }
        }
    }

    public async Task<SupperServingsBackup?> ReadSupperServingsAsync(CancellationToken ct)
    {
        using var document = await SyncBundlePublisher.TryReadHouseholdStateAsync(dataRoot.Root, ct);
        if (document is null) return null;
        if (!document.Root.TryGetProperty("supperServings", out var section) || section.ValueKind == JsonValueKind.Null)
            return null;

        return ParseSupperServingsElement(section);
    }

    internal static SupperServingsBackup ParseSupperServingsElement(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("defaultServings", out var usual)
            || (usual.ValueKind != JsonValueKind.Null && (usual.ValueKind != JsonValueKind.Number || !usual.TryGetInt32(out var count) || count < 1)))
            throw new InvalidDataException("Serving artifact requires an explicit valid default or null.");
        var snapshot = root.Deserialize<SupperServingsBackup>(JsonDefaults.CamelCase);
        if (snapshot is null || snapshot.Version != 1 || snapshot.Days is null
            || snapshot.DefaultVersion == Guid.Empty
            || snapshot.Days.Any(x => x is null || x.Date == default || x.OverrideServings <= 0 || x.InheritedServings <= 0 || x.Version == Guid.Empty
                || x.CreatedAt == default || x.UpdatedAt == default || x.UpdatedAt < x.CreatedAt)
            || snapshot.Days.Select(x => x.Date).Distinct().Count() != snapshot.Days.Count)
            throw new InvalidDataException("Unsupported or malformed serving artifact; portions were not merged.");
        foreach (var row in root.GetProperty("days").EnumerateArray())
            foreach (var property in new[] { "date", "overrideServings", "inheritedServings", "version", "createdAt", "updatedAt" })
                if (!row.TryGetProperty(property, out _)) throw new InvalidDataException("Serving row is incomplete.");
        return snapshot;
    }

    public async Task RestoreSupperServingsAsync(SupperServingsBackup? snapshot, CancellationToken ct)
    {
        await using var transaction = await SupperServingsService.BeginAsync(db, ct);
        if (snapshot is not null)
        {
            foreach (var row in snapshot.Days)
            {
                var destination = await db.SupperServings.SingleOrDefaultAsync(x => x.Date == row.Date, ct);
                if (destination is null) db.SupperServings.Add(row);
                else { destination.OverrideServings = row.OverrideServings; destination.InheritedServings = row.InheritedServings; destination.Version = row.Version; destination.CreatedAt = row.CreatedAt; destination.UpdatedAt = row.UpdatedAt; }
            }
            var setting = await db.FamilySettings.SingleOrDefaultAsync(x => x.Key == SupperServingsService.DefaultKey, ct);
            if (setting is null) { setting = new FamilySetting { Key = SupperServingsService.DefaultKey }; db.FamilySettings.Add(setting); }
            setting.Value = JsonSerializer.SerializeToElement(new { servings = snapshot.DefaultServings, version = snapshot.DefaultVersion ?? Guid.NewGuid() });
            setting.UpdatedAt = snapshot.DefaultUpdatedAt ?? clock.UtcNow;
            await db.SaveChangesAsync(ct);
        }
        var plans = await db.WeeklyPlans.ToListAsync(ct);
        var usual = await SupperServingsService.ReadUsualAsync(db, ct);
        await SupperServingsService.MaterializeInheritedAsync(db, clock, calendar, usual.Count, ct);
        var today = calendar.Capture(clock.UtcNow).Today;
        foreach (var plan in plans)
        {
            var version = SupperProjectionInputs.WeekVersion(await SupperProjectionInputs.ReadWeekAsync(db, plan.WeekStartDate, today, ct));
            plan.ServingAppliedVersion = null;
            SupperServingsService.Enqueue(db, plan, version, clock.UtcNow);
        }
        await db.SaveChangesAsync(ct);
        if (transaction is not null) await transaction.CommitAsync(ct);
    }
}
