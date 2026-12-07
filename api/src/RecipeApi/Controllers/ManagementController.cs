using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Services;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/management")]
[SkipWrapping]
public class ManagementController(
    IClock clock,
    IWorkflowOrchestrator orchestrator,
    RecipeDbContext db,
    DemoModeOptions demoModeOptions,
    RecoverySnapshotService recovery,
    CronScheduleCalculator scheduleCalculator) : ControllerBase
{
    /// <summary>
    /// POST /api/management/sync/to-disk — trigger an asynchronous operational sync to disk.
    /// </summary>
    [HttpPost("sync/to-disk")]
    public async Task<IActionResult> SyncToDisk()
    {
        var instance = await orchestrator.TriggerAsync("sync-to-disk", []);
        return Accepted(new { message = "Sync to disk task enqueued.", taskId = instance.Id });
    }

    /// <summary>
    /// POST /api/management/sync/from-disk — trigger an asynchronous operational sync from disk.
    /// </summary>
    [HttpPost("sync/from-disk")]
    [DemoManagementAction]
    public async Task<IActionResult> SyncFromDisk()
    {
        var instance = await orchestrator.TriggerAsync("sync-from-disk", []);
        return Accepted(new { message = "Sync from disk task enqueued.", taskId = instance.Id });
    }

    /// <summary>
    /// POST /api/management/recipes/export — enqueue a disconnected, scrubbed recipe export.
    /// </summary>
    [HttpPost("recipes/export")]
    public async Task<IActionResult> ExportRecipes()
    {
        var includeEmbeddings = true;
        var includeNotes = false;
        string? exportId = null;

        if (Request.HasJsonContentType())
        {
            using var reader = new StreamReader(Request.Body);
            var raw = await reader.ReadToEndAsync(HttpContext.RequestAborted);
            if (!string.IsNullOrWhiteSpace(raw))
            {
                try
                {
                    var body = JsonSerializer.Deserialize<ExportRecipesRequest>(raw, JsonDefaults.CamelCase);
                    if (body is not null)
                    {
                        includeEmbeddings = body.IncludeEmbeddings ?? true;
                        includeNotes = body.IncludeNotes ?? false;
                        exportId = body.ExportId;
                    }
                }
                catch (JsonException)
                {
                    return BadRequest(new { message = "Invalid JSON payload." });
                }
            }
        }

        exportId = string.IsNullOrWhiteSpace(exportId)
            ? $"recipes-{clock.UtcNow:yyyyMMdd-HHmmss}-{Guid.NewGuid().ToString("N")[..6]}"
            : exportId.Trim();

        if (!Services.Management.RecipeLibraryExportService.IsValidExportId(exportId))
            return BadRequest(new { message = "Invalid exportId. Use only letters, digits, dots, hyphens, or underscores." });

        var parameters = new Dictionary<string, string>
        {
            ["exportId"] = exportId,
            ["includeEmbeddings"] = includeEmbeddings ? "true" : "false",
            ["includeNotes"] = includeNotes ? "true" : "false"
        };

        var instance = await orchestrator.TriggerAsync("recipes-export", parameters);
        return Accepted(new { message = "Recipe export task enqueued.", taskId = instance.Id, exportId });
    }

    /// <summary>
    /// POST /api/management/recipes/import — enqueue an import from a disconnected recipe export.
    /// </summary>
    [HttpPost("recipes/import")]
    [DemoManagementAction]
    public async Task<IActionResult> ImportRecipes()
    {
        ImportRecipesRequest? body;
        using (var reader = new StreamReader(Request.Body))
        {
            var raw = await reader.ReadToEndAsync(HttpContext.RequestAborted);
            if (string.IsNullOrWhiteSpace(raw))
                return BadRequest(new { message = "exportId is required." });

            try
            {
                body = JsonSerializer.Deserialize<ImportRecipesRequest>(raw, JsonDefaults.CamelCase);
            }
            catch (JsonException)
            {
                return BadRequest(new { message = "Invalid JSON payload." });
            }
        }

        if (body is null || !Services.Management.RecipeLibraryExportService.IsValidExportId(body.ExportId))
            return BadRequest(new { message = "Invalid exportId. Use a single folder name with letters, digits, dots, hyphens, or underscores." });

        var conflictPolicy = string.IsNullOrWhiteSpace(body.ConflictPolicy)
            ? "skip"
            : body.ConflictPolicy.Trim().ToLowerInvariant();
        if (conflictPolicy is not ("skip" or "overwrite"))
            return BadRequest(new { message = "Invalid conflictPolicy. Use 'skip' or 'overwrite'." });

        var parameters = new Dictionary<string, string>
        {
            ["exportId"] = body.ExportId!.Trim(),
            ["recomputeEmbeddings"] = body.RecomputeEmbeddings == true ? "true" : "false",
            ["conflictPolicy"] = conflictPolicy
        };
        if (body.AttributedMemberId.HasValue)
            parameters["attributedMemberId"] = body.AttributedMemberId.Value.ToString();

        var instance = await orchestrator.TriggerAsync("recipes-import", parameters);
        return Accepted(new { message = "Recipe import task enqueued.", taskId = instance.Id });
    }

    /// <summary>
    /// POST /api/management/demo-capture — capture the Demo Mode master snapshot.
    /// </summary>
    [HttpPost("demo-capture")]
    [DemoManagementAction]
    public async Task<IActionResult> DemoCapture()
    {
        var instance = await orchestrator.TriggerAsync("demo-capture", []);
        return Accepted(new { message = "Demo capture task enqueued.", taskId = instance.Id });
    }

    /// <summary>
    /// POST /api/management/demo-restore — restore the Demo Mode master snapshot.
    /// </summary>
    [HttpPost("demo-restore")]
    [DemoManagementAction]
    public async Task<IActionResult> DemoRestore()
    {
        var instance = await orchestrator.TriggerAsync("demo-restore", []);
        return Accepted(new { message = "Demo restore task enqueued.", taskId = instance.Id });
    }

    /// <summary>
    /// GET /api/management/search-status — return search index health counts across ready recipes.
    /// </summary>
    [HttpGet("search-status")]
    public async Task<IActionResult> GetSearchStatus(CancellationToken ct)
    {
        var readyRecipes = db.Recipes
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(r => r.IsReady && r.DeletedAt == null);

        var totalReadyRecipes = await readyRecipes.CountAsync(ct);

        var sidecars =
            from recipe in readyRecipes
            join doc in db.RecipeSearchDocuments.AsNoTracking() on recipe.Id equals doc.RecipeId
            select new { doc.IndexStatus, doc.EmbeddingStatus };

        var searchableRecipes = await sidecars.CountAsync(d => d.IndexStatus == "ready", ct);
        var enrichedRecipes = await sidecars.CountAsync(d => d.EmbeddingStatus == "ready", ct);
        var activeIndexingJobs = await db.WorkflowInstances.AsNoTracking()
            .CountAsync(i => i.WorkflowId == "index-recipe-search"
                && (i.Status == WorkflowStatus.Pending || i.Status == WorkflowStatus.Processing), ct);

        return Ok(new
        {
            totalReadyRecipes,
            searchableRecipes,
            enrichedRecipes,
            activeIndexingJobs,
            demoMode = demoModeOptions.Enabled,
        });
    }

    /// <summary>
    /// GET /api/management/discovery-status — return persisted Discovery and cooked cooldown counts across ready recipes.
    /// </summary>
    [HttpGet("discovery-status")]
    public async Task<IActionResult> GetDiscoveryStatus(CancellationToken ct)
    {
        var readyRecipes = db.Recipes
            .IgnoreQueryFilters()
            .AsNoTracking()
            .Where(r => r.IsReady && r.DeletedAt == null);

        var inDiscoveryCount = await readyRecipes.CountAsync(r => r.IsDiscoverable, ct);
        var inCooldownCount = await readyRecipes.CountAsync(r => r.CookedSuppressed, ct);

        return Ok(new
        {
            inDiscoveryCount,
            inCooldownCount,
        });
    }

    /// <summary>
    /// POST /api/management/backfill-search — trigger a search index backfill.
    /// </summary>
    [HttpPost("backfill-search")]
    public async Task<IActionResult> BackfillSearch()
    {
        var force = false;
        if (Request.HasJsonContentType())
        {
            using var reader = new StreamReader(Request.Body);
            var raw = await reader.ReadToEndAsync(HttpContext.RequestAborted);
            if (!string.IsNullOrWhiteSpace(raw))
            {
                try
                {
                    var body = JsonSerializer.Deserialize<BackfillSearchRequest>(raw, JsonDefaults.CamelCase);
                    force = body?.Force == true;
                }
                catch (JsonException)
                {
                    return BadRequest(new { message = "Invalid JSON payload." });
                }
            }
        }

        var parameters = force
            ? new Dictionary<string, string> { ["force"] = "true" }
            : new Dictionary<string, string>();

        // Persist acceptance while the request still owns its mutation lease.
        await orchestrator.TriggerAsync("search-reconciliation", parameters);
        return Accepted(new { message = "Search index backfill triggered in the background." });
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record BackfillSearchRequest(bool Force = false);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record ExportRecipesRequest(string? ExportId = null, bool? IncludeEmbeddings = null, bool? IncludeNotes = null);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record ImportRecipesRequest(string? ExportId = null, Guid? AttributedMemberId = null, bool? RecomputeEmbeddings = null, string? ConflictPolicy = null);

    /// <summary>
    /// GET /api/management/status — get the status of the most recent management workflow.
    /// </summary>
    [HttpGet("status")]
    public async Task<IActionResult> GetStatus()
    {
        var managementWorkflows = new[] { "sync-to-disk", "sync-from-disk", "recipes-export", "recipes-import", "demo-capture", "demo-restore" };
        var lastInstance = await db.WorkflowInstances
            .Where(i => managementWorkflows.Contains(i.WorkflowId))
            .Include(i => i.Tasks)
            .OrderByDescending(i => i.CreatedAt)
            .FirstOrDefaultAsync();

        if (lastInstance == null)
        {
            return NotFound(new { message = "No management tasks have been run yet." });
        }

        var lastTaskResult = lastInstance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Completed && t.Result != null)
            .OrderByDescending(t => t.UpdatedAt)
            .Select(t => JsonSerializer.Deserialize<object>(t.Result!, JsonDefaults.CamelCase))
            .FirstOrDefault();
        var baseline = await recovery.InspectDemoAsync(HttpContext.RequestAborted);
        var cronIsValid = IsCronValid();
        var now = clock.UtcNow;
        var nextRestore = await db.WorkflowTasks.AsNoTracking()
            .Where(t => t.ProcessorName == "RestoreDemoState" && t.Status == Models.TaskStatus.Pending
                && t.ScheduledAt > now && t.Instance.WorkflowId == "demo-restore"
                && (t.Instance.Status == WorkflowStatus.Pending || t.Instance.Status == WorkflowStatus.Processing))
            .OrderBy(t => t.ScheduledAt).Select(t => t.ScheduledAt).FirstOrDefaultAsync();
        var lastReset = await db.WorkflowTasks.AsNoTracking().Where(t => t.ProcessorName == "RestoreDemoState"
                && (t.Status == Models.TaskStatus.Completed || t.Status == Models.TaskStatus.Processing
                    || t.Status == Models.TaskStatus.Failed || t.RetryCount > 0))
            .OrderByDescending(t => t.UpdatedAt).FirstOrDefaultAsync();

        var status = new ManagementStatus
        {
            WorkflowId = lastInstance.Id,
            WorkflowType = lastInstance.WorkflowId,
            Status = lastInstance.Status,
            CreatedAt = lastInstance.CreatedAt,
            UpdatedAt = lastInstance.UpdatedAt,
            Result = lastTaskResult,
            DemoSnapshotReady = baseline.Ready,
            DemoSnapshotMissing = baseline.Missing.ToList(),
            DemoBaselineId = baseline.BaselineId,
            DemoSnapshotErrorCode = baseline.ErrorCode,
            DemoRecoveryState = baseline.RecoveryState,
            DemoRestoreCronValid = cronIsValid,
            DemoNextRestoreAt = nextRestore,
            DemoLastResetTaskId = lastReset?.TaskId,
            DemoLastResetStatus = lastReset?.Status.ToString(),
            DemoRestoreSeederHealthy = demoModeOptions.Enabled && cronIsValid && nextRestore.HasValue,
            DemoRestoreSeederErrorCode = !cronIsValid ? "INVALID_CRON" : !demoModeOptions.Enabled ? "DEMO_DISABLED" : !nextRestore.HasValue ? "NO_CONFIRMED_SUCCESSOR" : null
        };

        return Ok(status);
    }

    private bool IsCronValid()
    {
        try
        {
            _ = scheduleCalculator.GetNextOccurrence(demoModeOptions.RestoreCronUtc, clock.UtcNow);
            return true;
        }
        catch
        {
            return false;
        }
    }

}
