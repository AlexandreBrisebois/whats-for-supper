using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

public sealed record ManagementOpenBatchJobsResult(
    int Embeddings,
    int FocusClassification,
    int HeroImage);

public sealed record ManagementSearchStatusResult(
    int TotalReadyRecipes,
    int SearchableRecipes,
    int EnrichedRecipes,
    int ActiveIndexingJobs,
    int RecipesMissingFocuses,
    ManagementOpenBatchJobsResult OpenBatchJobs);

public sealed record ManagementDiscoveryStatusResult(
    int InDiscoveryCount,
    int InCooldownCount);

public sealed record ManagementLatestWorkflowStatus(
    Guid WorkflowId,
    string WorkflowType,
    WorkflowStatus Status,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt,
    object? Result,
    DateTimeOffset? NextRestoreAt,
    Guid? LastResetTaskId,
    string? LastResetStatus);

public sealed class ManagementQueryService(RecipeDbContext db)
{
    private static readonly string[] ManagementWorkflowIds =
        ["sync-to-disk", "sync-from-disk", "recipes-export", "recipes-import", "demo-capture", "demo-restore"];

    private IQueryable<Recipe> ReadyRecipes() => db.Recipes
        .IgnoreQueryFilters()
        .AsNoTracking()
        .Where(r => r.IsReady && r.DeletedAt == null);

    public async Task<ManagementSearchStatusResult> GetSearchStatusAsync(CancellationToken ct)
    {
        var readyRecipes = ReadyRecipes();
        var totalReadyRecipes = await readyRecipes.CountAsync(ct);

        var sidecars =
            from recipe in readyRecipes
            join doc in db.RecipeSearchDocuments.AsNoTracking() on recipe.Id equals doc.RecipeId
            select new { doc.IndexStatus, doc.EmbeddingStatus };

        var searchableRecipes = await sidecars.CountAsync(d => d.IndexStatus == "ready", ct);
        var enrichedRecipes = await sidecars.CountAsync(d => d.EmbeddingStatus == "ready", ct);
        var activeWorkflowJobs = await db.WorkflowInstances.AsNoTracking()
            .CountAsync(i => (i.WorkflowId == "index-recipe-search" || i.WorkflowId == "search-reconciliation")
                && (i.Status == WorkflowStatus.Pending || i.Status == WorkflowStatus.Processing), ct);
        var recipesMissingFocuses = await readyRecipes.CountAsync(r => r.Focuses == null, ct);
        var openBatchCounts = await db.AiBatchJobItems.AsNoTracking()
            .Where(x => AiBatchItemStatus.Open.Contains(x.Status))
            .GroupBy(x => x.BatchJob.JobKind)
            .Select(g => new { JobKind = g.Key, Count = g.Count() })
            .ToDictionaryAsync(x => x.JobKind, x => x.Count, ct);
        var openEmbeddingBatchItems = openBatchCounts.GetValueOrDefault(AiBatchJobKind.Embeddings);
        var openFocusBatchItems = openBatchCounts.GetValueOrDefault(AiBatchJobKind.FocusClassification);
        var openHeroBatchItems = openBatchCounts.GetValueOrDefault(AiBatchJobKind.HeroImage);

        return new ManagementSearchStatusResult(
            totalReadyRecipes,
            searchableRecipes,
            enrichedRecipes,
            activeWorkflowJobs + openEmbeddingBatchItems,
            recipesMissingFocuses,
            new ManagementOpenBatchJobsResult(
                openEmbeddingBatchItems,
                openFocusBatchItems,
                openHeroBatchItems));
    }

    public Task<bool> HasActiveSearchReconciliationAsync(CancellationToken ct) =>
        db.WorkflowInstances.AsNoTracking()
            .AnyAsync(i => i.WorkflowId == "search-reconciliation"
                && (i.Status == WorkflowStatus.Pending || i.Status == WorkflowStatus.Processing), ct);

    public async Task<ManagementDiscoveryStatusResult> GetDiscoveryStatusAsync(CancellationToken ct)
    {
        var readyRecipes = ReadyRecipes();
        var inDiscoveryCount = await readyRecipes.CountAsync(r => r.IsDiscoverable, ct);
        var inCooldownCount = await readyRecipes.CountAsync(r => r.CookedSuppressed, ct);

        return new ManagementDiscoveryStatusResult(inDiscoveryCount, inCooldownCount);
    }

    public async Task<ManagementLatestWorkflowStatus?> GetLatestManagementStatusAsync(DateTimeOffset now, CancellationToken ct)
    {
        var lastInstance = await db.WorkflowInstances
            .AsNoTracking()
            .Where(i => ManagementWorkflowIds.Contains(i.WorkflowId))
            .Include(i => i.Tasks)
            .OrderByDescending(i => i.CreatedAt)
            .FirstOrDefaultAsync(ct);

        if (lastInstance is null)
            return null;

        var lastTaskResult = lastInstance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Completed && t.Result != null)
            .OrderByDescending(t => t.UpdatedAt)
            .Select(t => JsonSerializer.Deserialize<object>(t.Result!, JsonDefaults.CamelCase))
            .FirstOrDefault();

        var nextRestore = await db.WorkflowTasks.AsNoTracking()
            .Where(t => t.ProcessorName == "RestoreDemoState" && t.Status == Models.TaskStatus.Pending
                && t.ScheduledAt > now && t.Instance.WorkflowId == "demo-restore"
                && (t.Instance.Status == WorkflowStatus.Pending || t.Instance.Status == WorkflowStatus.Processing))
            .OrderBy(t => t.ScheduledAt)
            .Select(t => t.ScheduledAt)
            .FirstOrDefaultAsync(ct);

        var lastReset = await db.WorkflowTasks.AsNoTracking()
            .Where(t => t.ProcessorName == "RestoreDemoState"
                && (t.Status == Models.TaskStatus.Completed || t.Status == Models.TaskStatus.Processing
                    || t.Status == Models.TaskStatus.Failed || t.RetryCount > 0))
            .OrderByDescending(t => t.UpdatedAt)
            .FirstOrDefaultAsync(ct);

        return new ManagementLatestWorkflowStatus(
            lastInstance.Id,
            lastInstance.WorkflowId,
            lastInstance.Status,
            lastInstance.CreatedAt,
            lastInstance.UpdatedAt,
            lastTaskResult,
            nextRestore,
            lastReset?.TaskId,
            lastReset?.Status.ToString());
    }
}
