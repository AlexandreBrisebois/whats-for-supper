using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services.ImportReports;

namespace RecipeApi.Services.Management;

public sealed class ManagementMaintenanceCoordinator(
    RecipeDbContext db,
    RecipesRootResolver recipesRoot,
    DataRootResolver dataRoot,
    IClock clock,
    ILogger<ManagementService> logger)
{
    private readonly ManagementMaintenanceService _maintenance = new(db, recipesRoot, clock, logger);
    private readonly ManagementDreamingReportService _dreamingReport = new(db, dataRoot, clock, logger);

    public Task<WorkflowPruneResult> PruneWorkflowsAsync(int retentionDays, CancellationToken ct = default) =>
        _maintenance.PruneWorkflowsAsync(retentionDays, ct);

    public Task<MaintenanceCommandBatchResult> ProcessMaintenanceCommandsAsync(CancellationToken ct = default) =>
        _maintenance.ProcessMaintenanceCommandsAsync(ct);

    public Task<MaintenanceCommandPruneResult> PruneMaintenanceCommandsAsync(
        int retentionDays = 30,
        int batchSize = 500,
        CancellationToken ct = default) =>
        _maintenance.PruneMaintenanceCommandsAsync(retentionDays, batchSize, ct);

    public Task<DreamingReportResult> GenerateDreamingReportAsync(
        WorkflowPruneResult? pruneResult = null,
        MaintenanceCommandBatchResult? maintenanceResult = null,
        MaintenanceCommandPruneResult? maintenancePruneResult = null,
        GroceryExtraRolloverResult? groceryExtraRolloverResult = null,
        DuplicateLibrarySweepResult? duplicateSweepResult = null,
        CancellationToken ct = default) =>
        _dreamingReport.GenerateDreamingReportAsync(
            pruneResult,
            maintenanceResult,
            maintenancePruneResult,
            groceryExtraRolloverResult,
            duplicateSweepResult,
            ct);
}
