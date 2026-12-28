using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Services;
using RecipeApi.Services.Management;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/management")]
[SkipWrapping]
public class ManagementController(
    IClock clock,
    IWorkflowOrchestrator orchestrator,
    ManagementQueryService queries,
    DemoModeOptions demoModeOptions,
    RecoverySnapshotService recovery,
    CronScheduleCalculator scheduleCalculator,
    RecipeCorpusRebuildService corpusRebuild,
    RecipeEnrichmentService enrichment) : ControllerBase
{
    [HttpPost("sync/to-disk")]
    public async Task<IActionResult> SyncToDisk()
    {
        var instance = await orchestrator.TriggerAsync("sync-to-disk", []);
        return Accepted(new { message = "Sync to disk task enqueued.", taskId = instance.Id });
    }

    [HttpPost("sync/from-disk")]
    [DemoManagementAction]
    public async Task<IActionResult> SyncFromDisk()
    {
        var instance = await orchestrator.TriggerAsync("sync-from-disk", []);
        return Accepted(new { message = "Sync from disk task enqueued.", taskId = instance.Id });
    }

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

    [HttpPost("demo-capture")]
    [DemoManagementAction]
    public async Task<IActionResult> DemoCapture()
    {
        var instance = await orchestrator.TriggerAsync("demo-capture", []);
        return Accepted(new { message = "Demo capture task enqueued.", taskId = instance.Id });
    }

    [HttpPost("demo-restore")]
    [DemoManagementAction]
    public async Task<IActionResult> DemoRestore()
    {
        var instance = await orchestrator.TriggerAsync("demo-restore", []);
        return Accepted(new { message = "Demo restore task enqueued.", taskId = instance.Id });
    }

    [HttpGet("search-status")]
    public async Task<IActionResult> GetSearchStatus(CancellationToken ct)
    {
        var result = await queries.GetSearchStatusAsync(ct);

        return Ok(new
        {
            totalReadyRecipes = result.TotalReadyRecipes,
            searchableRecipes = result.SearchableRecipes,
            enrichedRecipes = result.EnrichedRecipes,
            activeIndexingJobs = result.ActiveIndexingJobs,
            recipesMissingFocuses = result.RecipesMissingFocuses,
            openBatchJobs = new
            {
                embeddings = result.OpenBatchJobs.Embeddings,
                focusClassification = result.OpenBatchJobs.FocusClassification,
                heroImage = result.OpenBatchJobs.HeroImage,
            },
            demoMode = demoModeOptions.Enabled,
        });
    }

    [HttpGet("discovery-status")]
    public async Task<IActionResult> GetDiscoveryStatus(CancellationToken ct)
    {
        var result = await queries.GetDiscoveryStatusAsync(ct);

        return Ok(new
        {
            inDiscoveryCount = result.InDiscoveryCount,
            inCooldownCount = result.InCooldownCount,
        });
    }

    [HttpPost("search/reindex")]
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

        if (await queries.HasActiveSearchReconciliationAsync(HttpContext.RequestAborted))
        {
            return Accepted(new { message = "Search index backfill is already running in the background.", queued = false });
        }

        var parameters = force
            ? new Dictionary<string, string> { ["force"] = "true" }
            : new Dictionary<string, string>();

        await orchestrator.TriggerAsync("search-reconciliation", parameters);
        return Accepted(new { message = "Search index backfill triggered in the background.", queued = true });
    }

    [HttpPost("recipes/enrich")]
    public async Task<IActionResult> EnrichRecipes(CancellationToken ct)
    {
        EnrichRecipesRequest? body = null;
        if (Request.HasJsonContentType())
        {
            using var reader = new StreamReader(Request.Body);
            var raw = await reader.ReadToEndAsync(ct);
            if (!string.IsNullOrWhiteSpace(raw))
            {
                try
                {
                    body = JsonSerializer.Deserialize<EnrichRecipesRequest>(raw, JsonDefaults.CamelCase);
                }
                catch (JsonException)
                {
                    return BadRequest(new { message = "Invalid JSON payload." });
                }
            }
        }

        var outcome = await enrichment.EnrichAsync(
            new RecipeEnrichmentRequest(body?.RecipeId, body?.Scopes, body?.Force == true),
            ct);

        return outcome.Status switch
        {
            RecipeEnrichmentStatus.InvalidScope => BadRequest(new { message = outcome.ErrorMessage }),
            RecipeEnrichmentStatus.NotFound => NotFound(new { message = outcome.ErrorMessage }),
            _ => Accepted(new
            {
                message = "Recipe enrichment queued.",
                queuedCount = outcome.QueuedCount,
                categorizeQueued = outcome.CategorizeQueued,
                focusesQueued = outcome.FocusesQueued,
                heroQueued = outcome.HeroQueued
            })
        };
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record EnrichRecipesRequest(Guid? RecipeId = null, string[]? Scopes = null, bool Force = false);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record BackfillSearchRequest(bool Force = false);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record ExportRecipesRequest(string? ExportId = null, bool? IncludeEmbeddings = null, bool? IncludeNotes = null);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record ImportRecipesRequest(string? ExportId = null, Guid? AttributedMemberId = null, bool? RecomputeEmbeddings = null, string? ConflictPolicy = null);

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed record CorpusRebuildRequestDto(
        string? Mode = null,
        bool? Force = null,
        bool? RegenerateHero = null,
        bool? IncludeSynthesized = null,
        bool? SyncToDisk = null,
        int? BatchSize = null,
        string? ExecutionTier = null);

    [HttpPost("recipes/rebuild")]
    [DemoManagementAction]
    [DemoAiAction]
    public async Task<IActionResult> RebuildRecipes()
    {
        CorpusRebuildRequestDto? body = null;
        if (Request.HasJsonContentType())
        {
            using var reader = new StreamReader(Request.Body);
            var raw = await reader.ReadToEndAsync(HttpContext.RequestAborted);
            if (!string.IsNullOrWhiteSpace(raw))
            {
                try
                {
                    body = JsonSerializer.Deserialize<CorpusRebuildRequestDto>(raw, JsonDefaults.CamelCase);
                }
                catch (JsonException)
                {
                    return BadRequest(new { message = "Invalid JSON payload." });
                }
            }
        }

        var mode = body?.Mode ?? "upgrade";
        if (mode is not ("upgrade" or "rebuild"))
        {
            return BadRequest(new { message = "mode must be 'upgrade' or 'rebuild'." });
        }

        var batchSize = body?.BatchSize ?? 15;
        if (batchSize < 1 || batchSize > 100)
        {
            return BadRequest(new { message = "batchSize must be between 1 and 100." });
        }

        if (body?.ExecutionTier is not (null or CapturePace.Economy or RecipeCorpusRebuildService.LiveTier))
        {
            return BadRequest(new { message = "executionTier must be 'economy' or 'live'." });
        }

        var parameters = new Dictionary<string, string>
        {
            ["mode"] = mode,
            ["force"] = (body?.Force == true) ? "true" : "false",
            ["regenerateHero"] = (body?.RegenerateHero == true) ? "true" : "false",
            ["includeSynthesized"] = (body?.IncludeSynthesized ?? true) ? "true" : "false",
            ["syncToDisk"] = (body?.SyncToDisk == true) ? "true" : "false",
            ["batchSize"] = batchSize.ToString(System.Globalization.CultureInfo.InvariantCulture),
            [CapturePace.ExecutionTierParameter] = RecipeCorpusRebuildService.ResolveExecutionTier(body?.ExecutionTier)
        };

        var instance = await orchestrator.TriggerAsync("recipe-corpus-rebuild", parameters);
        return Accepted(new { message = $"Recipe corpus {mode} enqueued.", taskId = instance.Id });
    }

    [HttpGet("recipes/rebuild/status")]
    public async Task<IActionResult> GetCorpusRebuildStatus(CancellationToken ct)
    {
        var status = await corpusRebuild.GetStatusAsync(ct);
        return Ok(status);
    }

    [HttpGet("status")]
    public async Task<IActionResult> GetStatus()
    {
        var ct = HttpContext.RequestAborted;
        var now = clock.UtcNow;
        var latest = await queries.GetLatestManagementStatusAsync(now, ct);
        if (latest is null)
        {
            return NotFound(new { message = "No management tasks have been run yet." });
        }

        var baseline = await recovery.InspectDemoAsync(ct);
        var cronIsValid = IsCronValid();

        var status = new ManagementStatus
        {
            WorkflowId = latest.WorkflowId,
            WorkflowType = latest.WorkflowType,
            Status = latest.Status,
            CreatedAt = latest.CreatedAt,
            UpdatedAt = latest.UpdatedAt,
            Result = latest.Result,
            DemoSnapshotReady = baseline.Ready,
            DemoSnapshotMissing = baseline.Missing.ToList(),
            DemoBaselineId = baseline.BaselineId,
            DemoSnapshotErrorCode = baseline.ErrorCode,
            DemoRecoveryState = baseline.RecoveryState,
            DemoRestoreCronValid = cronIsValid,
            DemoNextRestoreAt = latest.NextRestoreAt,
            DemoLastResetTaskId = latest.LastResetTaskId,
            DemoLastResetStatus = latest.LastResetStatus,
            DemoRestoreSeederHealthy = demoModeOptions.Enabled && cronIsValid && latest.NextRestoreAt.HasValue,
            DemoRestoreSeederErrorCode = !cronIsValid ? "INVALID_CRON" : !demoModeOptions.Enabled ? "DEMO_DISABLED" : !latest.NextRestoreAt.HasValue ? "NO_CONFIRMED_SUCCESSOR" : null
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
