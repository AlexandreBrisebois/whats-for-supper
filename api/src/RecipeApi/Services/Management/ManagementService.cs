using RecipeApi.Models;
using RecipeApi.Services.ImportReports;
using RecipeApi.Services.Management;

namespace RecipeApi.Services;

public record WorkflowPruneResult(int PrunedInstances, int PrunedTasks);

public record MaintenanceCommandPruneResult(int PrunedCommands, int InitializedCompletionTimestamps, DateTimeOffset Cutoff);

public record MaintenanceCommandBatchResult(int PendingAtStart, int Completed, int Skipped, int Failed, List<MaintenanceCommandReportItem> Items);

public record MaintenanceCommandReportItem(Guid CommandId, string CommandType, string Status, Guid? RecipeId, Guid? WorkflowInstanceId, string? Reason);

public record DreamingReportResult(string Path, int FailedWorkflows, int StuckWorkflows);

public record DemoStateResult(string Message, int FamilyMembers, int Recipes, int SearchDocuments, Guid? BaselineId = null, Guid? Generation = null, IReadOnlyDictionary<string, int>? StateCounts = null);

public sealed record GroceryExtraBackup(int Version, IReadOnlyList<GroceryExtraOccurrence> Occurrences);

public class ManagementService(
    ManagementBackupRestoreCoordinator backupRestore,
    ManagementRecipeLibraryCoordinator recipeLibrary,
    DemoManagementService demo,
    ManagementMaintenanceCoordinator maintenance)
{
    public Task<RecipeLibraryExportResult> ExportRecipesAsync(
        string exportId,
        bool includeEmbeddings = true,
        bool includeNotes = false,
        CancellationToken ct = default) =>
        recipeLibrary.ExportRecipesAsync(exportId, includeEmbeddings, includeNotes, ct);

    public Task<RecipeLibraryImportResult> ImportRecipesAsync(
        string exportId,
        Guid? attributedMemberId = null,
        bool recomputeEmbeddings = false,
        string conflictPolicy = "skip",
        CancellationToken ct = default) =>
        recipeLibrary.ImportRecipesAsync(exportId, attributedMemberId, recomputeEmbeddings, conflictPolicy, ct);

    public Task<object> BackupAsync() =>
        backupRestore.BackupAsync();

    public Task<DemoStateResult> CaptureDemoStateAsync(CancellationToken ct = default) =>
        demo.CaptureDemoStateAsync(ct);

    public Task<DemoStateResult> RestoreDemoStateAsync(CancellationToken ct = default, Guid? workflowInstanceId = null) =>
        demo.RestoreDemoStateAsync(ct, workflowInstanceId);

    public Task<WorkflowPruneResult> PruneWorkflowsAsync(int retentionDays, CancellationToken ct = default) =>
        maintenance.PruneWorkflowsAsync(retentionDays, ct);

    public Task<MaintenanceCommandBatchResult> ProcessMaintenanceCommandsAsync(CancellationToken ct = default) =>
        maintenance.ProcessMaintenanceCommandsAsync(ct);

    public Task<MaintenanceCommandPruneResult> PruneMaintenanceCommandsAsync(
        int retentionDays = 30,
        int batchSize = 500,
        CancellationToken ct = default) =>
        maintenance.PruneMaintenanceCommandsAsync(retentionDays, batchSize, ct);

    public Task<DreamingReportResult> GenerateDreamingReportAsync(
        WorkflowPruneResult? pruneResult = null,
        MaintenanceCommandBatchResult? maintenanceResult = null,
        MaintenanceCommandPruneResult? maintenancePruneResult = null,
        GroceryExtraRolloverResult? groceryExtraRolloverResult = null,
        DuplicateLibrarySweepResult? duplicateSweepResult = null,
        CancellationToken ct = default) =>
        maintenance.GenerateDreamingReportAsync(
            pruneResult,
            maintenanceResult,
            maintenancePruneResult,
            groceryExtraRolloverResult,
            duplicateSweepResult,
            ct);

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
