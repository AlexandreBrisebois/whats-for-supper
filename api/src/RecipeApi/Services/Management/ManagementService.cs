using RecipeApi.Models;
using RecipeApi.Services.Management;

namespace RecipeApi.Services;

public record WorkflowPruneResult(int PrunedInstances, int PrunedTasks);

public record MaintenanceCommandPruneResult(int PrunedCommands, int InitializedCompletionTimestamps, DateTimeOffset Cutoff);

public record MaintenanceCommandBatchResult(int PendingAtStart, int Completed, int Skipped, int Failed, List<MaintenanceCommandReportItem> Items);

public record MaintenanceCommandReportItem(Guid CommandId, string CommandType, string Status, Guid? RecipeId, Guid? WorkflowInstanceId, string? Reason);

public record DreamingReportResult(string Path, int FailedWorkflows, int StuckWorkflows);

public record DemoStateResult(string Message, int FamilyMembers, int Recipes, int SearchDocuments, Guid? BaselineId = null, Guid? Generation = null, IReadOnlyDictionary<string, int>? StateCounts = null);

public sealed record GroceryExtraBackup(int Version, IReadOnlyList<GroceryExtraOccurrence> Occurrences);

/// <summary>
/// Coordinates database/store backup, restore, disaster recovery, demo state snapshots,
/// workflow/maintenance pruning, and nightly dreaming reports across focused domain collaborators.
/// </summary>
public class ManagementService(
    ManagementBackupRestoreCoordinator backupRestore,
    ManagementRecipeLibraryCoordinator recipeLibrary,
    DemoManagementService demo,
    ManagementMaintenanceCoordinator maintenance)
{
    /// <summary>
    /// Exports a clean, scrubbed disconnected copy of ready recipes into DATA_ROOT/exports/{exportId}/.
    /// </summary>
    public Task<RecipeLibraryExportResult> ExportRecipesAsync(
        string exportId,
        bool includeEmbeddings = true,
        bool includeNotes = false,
        CancellationToken ct = default) =>
        recipeLibrary.ExportRecipesAsync(exportId, includeEmbeddings, includeNotes, ct);

    /// <summary>
    /// Imports a disconnected recipe export from DATA_ROOT/exports/{exportId}/ into the live household.
    /// </summary>
    public Task<RecipeLibraryImportResult> ImportRecipesAsync(
        string exportId,
        Guid? attributedMemberId = null,
        bool recomputeEmbeddings = false,
        string conflictPolicy = "skip",
        CancellationToken ct = default) =>
        recipeLibrary.ImportRecipesAsync(exportId, attributedMemberId, recomputeEmbeddings, conflictPolicy, ct);

    /// <summary>
    /// Exports live database tables, recipe metadata/JSON files, and search index sidecars.
    /// </summary>
    public Task<object> BackupAsync() =>
        backupRestore.BackupAsync();

    /// <summary>
    /// Captures the Demo Mode master baseline snapshot.
    /// </summary>
    public Task<DemoStateResult> CaptureDemoStateAsync(CancellationToken ct = default) =>
        demo.CaptureDemoStateAsync(ct);

    /// <summary>
    /// Restores the Demo Mode master baseline snapshot and publishes reset notifications.
    /// </summary>
    public Task<DemoStateResult> RestoreDemoStateAsync(CancellationToken ct = default, Guid? workflowInstanceId = null) =>
        demo.RestoreDemoStateAsync(ct, workflowInstanceId);

    /// <summary>
    /// Retains and prunes terminal workflow instances older than the retention window.
    /// </summary>
    public Task<WorkflowPruneResult> PruneWorkflowsAsync(int retentionDays, CancellationToken ct = default) =>
        maintenance.PruneWorkflowsAsync(retentionDays, ct);

    /// <summary>
    /// Executes up to 50 pending maintenance commands that are due for processing.
    /// </summary>
    public Task<MaintenanceCommandBatchResult> ProcessMaintenanceCommandsAsync(CancellationToken ct = default) =>
        maintenance.ProcessMaintenanceCommandsAsync(ct);

    /// <summary>
    /// Initializes missing completion timestamps and prunes expired terminal maintenance commands.
    /// </summary>
    public Task<MaintenanceCommandPruneResult> PruneMaintenanceCommandsAsync(
        int retentionDays = 30,
        int batchSize = 500,
        CancellationToken ct = default) =>
        maintenance.PruneMaintenanceCommandsAsync(retentionDays, batchSize, ct);

    /// <summary>
    /// Generates the nightly markdown dreaming report summarizing maintenance, backup, and workflow health.
    /// </summary>
    public Task<DreamingReportResult> GenerateDreamingReportAsync(
        WorkflowPruneResult? pruneResult = null,
        MaintenanceCommandBatchResult? maintenanceResult = null,
        MaintenanceCommandPruneResult? maintenancePruneResult = null,
        GroceryExtraRolloverResult? groceryExtraRolloverResult = null,
        CancellationToken ct = default) =>
        maintenance.GenerateDreamingReportAsync(
            pruneResult,
            maintenanceResult,
            maintenancePruneResult,
            groceryExtraRolloverResult,
            ct);

    /// <summary>
    /// Restores household members, recipes, search sidecars, plans, calendar events, and recovery artifacts.
    /// </summary>
    public Task<SeedResult> RestoreAsync(CancellationToken ct = default) =>
        backupRestore.RestoreAsync(ct);

    internal static void ValidateGroceryExtraHistory(IReadOnlyList<GroceryExtraOccurrence> rows) =>
        ManagementArtifactRestoreService.ValidateGroceryExtraHistory(rows);

    internal static (Guid? RecipeId, Guid? WorkflowInstanceId) ReadMaintenanceCommandAuthority(MaintenanceCommandObservation command) =>
        ManagementMaintenanceHistoryReader.ReadMaintenanceCommandAuthority(command);

    internal sealed class DeleteFailedCaptureResiduePayload
    {
        public Guid? RecipeId { get; set; }
        public Guid? WorkflowInstanceId { get; set; }
        public string? SourceWorkflowId { get; set; }
        public string? Reason { get; set; }
    }
}
