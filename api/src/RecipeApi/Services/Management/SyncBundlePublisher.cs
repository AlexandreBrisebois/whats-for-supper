using System.Text.Json;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal static class SyncBundlePublisher
{
    public const int HouseholdStateSchemaVersion = 1;
    public const string SyncDirectoryName = "sync";
    public const string HouseholdStateFileName = "household-state.json";
    public const string WeeklyPlansFileName = "weekly-plans.jsonl";
    public const string IngredientCategoriesFileName = "ingredient-categories.csv";
    public const string WeeklyHouseholdInterestFileName = "weekly-household-interest.jsonl";
    public const string SearchEmbeddingsFileName = "search-embeddings.jsonl";

    public static readonly string[] LegacyRootFiles =
    [
        "family-members.json",
        "weekly-plans.json",
        "calendar-events.json",
        "supper-dishes.json",
        "hosting-occasions.json",
        "hosting-guest-tokens.json",
        "ingredient-categories.csv",
        "recipe-import-reports.json",
        "grocery-extras.json",
        "supper-servings.json",
        "weekly-household-interest.json"
    ];

    private static readonly AsyncLocal<string?> ActiveStageRoot = new();

    public static string? CurrentStageDirectory => ActiveStageRoot.Value;

    public static string SyncDir(string dataRoot) => Path.Combine(dataRoot, SyncDirectoryName);
    public static string HouseholdStatePath(string dataRoot) => Path.Combine(SyncDir(dataRoot), HouseholdStateFileName);
    public static string WeeklyPlansPath(string dataRoot) => Path.Combine(SyncDir(dataRoot), WeeklyPlansFileName);
    public static string IngredientCategoriesPath(string dataRoot) => Path.Combine(SyncDir(dataRoot), IngredientCategoriesFileName);
    public static string WeeklyHouseholdInterestPath(string dataRoot) => Path.Combine(SyncDir(dataRoot), WeeklyHouseholdInterestFileName);
    public static string SearchEmbeddingsPath(string dataRoot) => Path.Combine(SyncDir(dataRoot), SearchEmbeddingsFileName);

    public static IDisposable EnterStageScope(string stageDirectory)
    {
        var previous = ActiveStageRoot.Value;
        ActiveStageRoot.Value = stageDirectory;
        return new StageScope(previous);
    }

    public static string BeginStage(string dataRoot)
    {
        Directory.CreateDirectory(dataRoot);
        var pendingDir = Path.Combine(dataRoot, $".sync-pending-{Guid.NewGuid():N}");
        Directory.CreateDirectory(pendingDir);
        return pendingDir;
    }

    public static void DiscardStage(string? pendingDir)
    {
        if (string.IsNullOrEmpty(pendingDir) || !Directory.Exists(pendingDir)) return;
        try { Directory.Delete(pendingDir, recursive: true); }
        catch { }
    }

    public static void Publish(string dataRoot, string pendingDir, CancellationToken ct = default)
    {
        if (OperatingSystem.IsLinux())
            RecoveryDurability.FlushTree(pendingDir, ct);

        var targetDir = SyncDir(dataRoot);
        var previousDir = Path.Combine(dataRoot, $".sync-prev-{Guid.NewGuid():N}");
        var movedPrevious = false;
        if (Directory.Exists(targetDir))
        {
            Directory.Move(targetDir, previousDir);
            movedPrevious = true;
        }

        try
        {
            Directory.Move(pendingDir, targetDir);
        }
        catch
        {
            if (movedPrevious && Directory.Exists(previousDir) && !Directory.Exists(targetDir))
                Directory.Move(previousDir, targetDir);
            throw;
        }

        if (OperatingSystem.IsLinux())
            RecoveryDurability.Flush(dataRoot);

        if (movedPrevious && Directory.Exists(previousDir))
        {
            try { Directory.Delete(previousDir, recursive: true); }
            catch { }
        }

        CleanupStalePreviousDirs(dataRoot);
    }

    public static void EnsurePublishedOrRecover(string dataRoot)
    {
        if (!Directory.Exists(dataRoot)) return;
        var targetDir = SyncDir(dataRoot);
        var previousDirs = Directory.GetDirectories(dataRoot, ".sync-prev-*")
            .OrderByDescending(Directory.GetLastWriteTimeUtc)
            .ToArray();
        if (previousDirs.Length == 0) return;

        if (!Directory.Exists(targetDir))
        {
            Directory.Move(previousDirs[0], targetDir);
            foreach (var extra in previousDirs.Skip(1))
            {
                try { Directory.Delete(extra, recursive: true); }
                catch { }
            }
            return;
        }

        CleanupStalePreviousDirs(dataRoot);
    }

    public static void CleanupLegacyArtifacts(string dataRoot, string? recipesRoot = null, string? workflowsRoot = null)
    {
        foreach (var fileName in LegacyRootFiles)
        {
            var path = Path.Combine(dataRoot, fileName);
            if (File.Exists(path))
            {
                try { File.Delete(path); }
                catch { }
            }
        }

        var exportsRoot = Path.GetFullPath(Path.Combine(dataRoot, "exports"));
        var effectiveRecipesRoot = Path.GetFullPath(recipesRoot ?? Path.Combine(dataRoot, "recipes"));
        if (Directory.Exists(effectiveRecipesRoot) && !IsSameOrChildPath(effectiveRecipesRoot, exportsRoot))
        {
            foreach (var recipeDir in Directory.EnumerateDirectories(effectiveRecipesRoot))
            {
                var sidecarPath = Path.Combine(recipeDir, "search.index.json");
                if (File.Exists(sidecarPath))
                {
                    try { File.Delete(sidecarPath); }
                    catch { }
                }
            }
        }

        var dataWorkflowsDir = Path.GetFullPath(Path.Combine(dataRoot, "workflows"));
        if (Directory.Exists(dataWorkflowsDir))
        {
            var activeWorkflowsRoot = workflowsRoot is not null ? Path.GetFullPath(workflowsRoot) : null;
            if (activeWorkflowsRoot is null || !IsSameOrChildPath(activeWorkflowsRoot, dataWorkflowsDir))
            {
                var entries = Directory.GetFileSystemEntries(dataWorkflowsDir);
                if (entries.All(entry => File.Exists(entry) && entry.EndsWith(".yaml", StringComparison.OrdinalIgnoreCase)))
                {
                    try { Directory.Delete(dataWorkflowsDir, recursive: true); }
                    catch { }
                }
            }
        }
    }

    public static async Task<HouseholdStateDocument?> TryReadHouseholdStateAsync(string dataRoot, CancellationToken ct)
    {
        EnsurePublishedOrRecover(dataRoot);
        var path = HouseholdStatePath(dataRoot);
        if (!File.Exists(path)) return null;
        await using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read, 16384, useAsync: true);
        var document = await JsonDocument.ParseAsync(stream, cancellationToken: ct);
        if (document.RootElement.ValueKind != JsonValueKind.Object)
        {
            document.Dispose();
            throw new InvalidDataException("household-state.json must be a JSON object.");
        }
        return new HouseholdStateDocument(document);
    }

    private static void CleanupStalePreviousDirs(string dataRoot)
    {
        foreach (var prev in Directory.GetDirectories(dataRoot, ".sync-prev-*"))
        {
            try { Directory.Delete(prev, recursive: true); }
            catch { }
        }
    }

    private static bool IsSameOrChildPath(string candidate, string root)
    {
        if (string.Equals(candidate, root, StringComparison.Ordinal)) return true;
        return candidate.StartsWith(root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar, StringComparison.Ordinal);
    }

    private sealed class StageScope(string? previous) : IDisposable
    {
        public void Dispose() => ActiveStageRoot.Value = previous;
    }
}

internal sealed class HouseholdStateDocument(JsonDocument document) : IDisposable
{
    public JsonDocument Document { get; } = document;
    public JsonElement Root => Document.RootElement;
    public void Dispose() => Document.Dispose();
}

internal sealed record HouseholdStateEnvelope(
    int SchemaVersion,
    DateTimeOffset ExportedAtUtc,
    List<FamilyMember> Members,
    SupperServingsBackup? SupperServings,
    List<CalendarEventWithDishesBackupDto> CalendarEvents,
    List<HostingOccasionWithTokensBackupDto> HostingOccasions,
    GroceryExtraBackup? GroceryExtras,
    List<RecipeImportReportBackup> RecipeImportReports);

internal sealed record CalendarEventWithDishesBackupDto(
    Guid Id,
    DateOnly Date,
    CalendarEventStatus Status,
    short MealSlot,
    string? NonCookingKind,
    string? NonCookingLabel,
    DateOnly? PreparedOn,
    DateTimeOffset? PreparedAtUtc,
    int? PreparedServings,
    int? PreparedOriginalServings,
    string? PreparationPlanToken,
    string? PreparationServingVersion,
    int? VoteCount,
    Guid[]? CandidateIds,
    List<SupperDishBackupDto> Dishes)
{
    public static CalendarEventWithDishesBackupDto FromEntity(CalendarEvent entity, List<SupperDishBackupDto> dishes) => new(
        entity.Id,
        entity.Date,
        entity.Status,
        entity.MealSlot,
        entity.NonCookingKind,
        entity.NonCookingLabel,
        entity.PreparedOn,
        entity.PreparedAtUtc,
        entity.PreparedServings,
        entity.PreparedOriginalServings,
        entity.PreparationPlanToken,
        entity.PreparationServingVersion,
        entity.VoteCount,
        entity.CandidateIds,
        dishes);
}

internal sealed record HostingOccasionWithTokensBackupDto(
    Guid Id,
    Guid? ScheduleEntryId,
    DateOnly SupperDate,
    string Status,
    int Version,
    string Document,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    List<HostingGuestTokenBackupDto> GuestTokens)
{
    public static HostingOccasionWithTokensBackupDto FromEntity(HostingOccasion occasion, List<HostingGuestTokenBackupDto> guestTokens) => new(
        occasion.Id,
        occasion.ScheduleEntryId,
        occasion.SupperDate,
        occasion.Status,
        occasion.Version,
        occasion.Document,
        occasion.CreatedAt,
        occasion.UpdatedAt,
        guestTokens);
}
