using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Workflow;

namespace RecipeApi.Services;

public enum RecipeReindexStatus
{
    NotFound,
    NotReady,
    AlreadyQueued,
    Queued,
}

[method: ActivatorUtilitiesConstructor]
public sealed class SearchReconciliationWorkflow(
    RecipeDbContext db,
    IWorkflowOrchestrator orchestrator,
    IRecipeSearchDocumentBuilder builder,
    SearchIndexWorkflow indexing,
    DemoModeOptions demoMode,
    ILogger<SearchReconciliationWorkflow> logger,
    IOptions<GeminiOptions>? geminiOptions,
    IAiCapabilityService aiCapability) : IWorkflowProcessor
{
    public SearchReconciliationWorkflow(
        RecipeDbContext db,
        IWorkflowOrchestrator orchestrator,
        IRecipeSearchDocumentBuilder builder,
        SearchIndexWorkflow indexing,
        DemoModeOptions demoMode,
        ILogger<SearchReconciliationWorkflow> logger,
        IOptions<GeminiOptions>? geminiOptions = null)
        : this(db, orchestrator, builder, indexing, demoMode, logger, geminiOptions, ActiveAiCapabilityService.Instance)
    {
    }
    private const int BatchSize = 50;
    private readonly GeminiOptions _geminiOptions = geminiOptions?.Value ?? GeminiOptions.FromConfiguration();
    public string ProcessorName => "ReconcileRecipeSearch";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var cursor = ReadCursor(task.Payload);
        var force = ReadForce(task.Payload);
        var recipeIds = await ReadyRecipes()
            .Where(r => !cursor.HasValue || r.Id.CompareTo(cursor.Value) > 0)
            .OrderBy(r => r.Id).Take(BatchSize).Select(r => r.Id).ToListAsync(ct);
        var queued = 0;
        foreach (var recipeId in recipeIds)
            if (await RefreshAsync(recipeId, force, ct)) queued++;

        if (recipeIds.Count == BatchSize)
        {
            var continuation = new Dictionary<string, string> { ["cursor"] = recipeIds[^1].ToString() };
            if (force)
                continuation["force"] = "true";
            await orchestrator.TriggerAsync("search-reconciliation", continuation);
        }
        logger.LogInformation("Reconciled {Count} recipes (force={Force}); queued {Queued} batch embeddings.", recipeIds.Count, force, queued);
        return new { scanned = recipeIds.Count, queued, force, cursor = recipeIds.Count == 0 ? (Guid?)null : recipeIds[^1] };
    }

    private async Task<bool> RefreshAsync(Guid recipeId, bool force, CancellationToken ct)
    {
        db.ChangeTracker.Clear();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var sidecar = await SearchIndexWorkflow.LockDocumentAsync(db, recipeId, ct);
        var recipe = await ReadyRecipes().SingleOrDefaultAsync(r => r.Id == recipeId, ct);
        if (recipe is null) return false;

        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        if (string.IsNullOrWhiteSpace(content.DocumentText) || await HasActiveIndexAsync(db, recipeId, fingerprint, ct)) return false;

        var wasSearchable = sidecar?.IndexStatus == "ready"
            && sidecar.SchemaVersion == content.SchemaVersion
            && sidecar.SourceFingerprint == fingerprint;
        var isSearchable = wasSearchable
            && string.Equals(sidecar!.SearchMetadata, content.SearchMetadata, StringComparison.Ordinal);
        var needsEmbedding = !demoMode.Enabled
            && aiCapability.IsActive
            && (force || sidecar is null || !indexing.HasReadyVector(sidecar, fingerprint))
            && !await HasOpenBatchItemAsync(recipeId, fingerprint, ct);
        var needsFocusClassification = !demoMode.Enabled
            && aiCapability.IsActive
            && recipe.Focuses is null
            && !await HasOpenFocusBatchItemAsync(recipeId, ct);
        if (isSearchable && !force && !needsEmbedding && !needsFocusClassification) return false;

        if (!isSearchable || force || needsEmbedding)
        {
            if (sidecar is null)
            {
                sidecar = NewDocument(recipeId);
                db.RecipeSearchDocuments.Add(sidecar);
            }
            await indexing.SaveLexicalDocumentAsync(sidecar, content, fingerprint, ct);
            await transaction.CommitAsync(ct);

            if (!wasSearchable) await indexing.PublishSearchableSafeAsync(recipe, ct);
            if (needsEmbedding) await indexing.QueueEmbeddingAsync(recipeId, content, fingerprint, ct);
        }
        else
        {
            await transaction.CommitAsync(ct);
        }

        if (needsFocusClassification) await indexing.QueueFocusClassificationAsync(recipe, ct);
        return needsEmbedding || needsFocusClassification;
    }

    public async Task<RecipeReindexStatus> ReindexRecipeAsync(Guid id, CancellationToken ct = default)
    {
        var recipe = await db.Recipes
            .IgnoreQueryFilters()
            .AsNoTracking()
            .SingleOrDefaultAsync(r => r.Id == id && r.DeletedAt == null, ct);

        if (recipe is null)
            return RecipeReindexStatus.NotFound;

        if (!recipe.IsReady)
            return RecipeReindexStatus.NotReady;

        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        if (await HasActiveIndexAsync(db, recipe.Id, fingerprint, ct))
            return RecipeReindexStatus.AlreadyQueued;

        var sidecar = await db.RecipeSearchDocuments.FindAsync([recipe.Id], ct);
        if (sidecar is null)
        {
            db.RecipeSearchDocuments.Add(NewDocument(recipe.Id));
        }
        else
        {
            sidecar.IndexStatus = "pending";
            sidecar.EmbeddingStatus = "pending";
        }

        await db.SaveChangesAsync(ct);
        await orchestrator.TriggerAsync("index-recipe-search", new Dictionary<string, string>
        {
            ["recipeId"] = recipe.Id.ToString(),
            ["fingerprint"] = fingerprint,
        });

        return RecipeReindexStatus.Queued;
    }

    public async Task<int> QueueUnfinishedGapFillAsync(CancellationToken ct = default)
    {
        if (demoMode.Enabled || !aiCapability.IsActive)
            return 0;

        var unfinished = await ReadyRecipes()
            .Where(r => r.HeroSource == "none"
                || r.CuisineType == null
                || r.MealTypes == null
                || r.MealTypes.Length == 0
                || r.IsVegetarian == null)
            .Select(r => new
            {
                r.Id,
                NeedsHero = r.HeroSource == "none",
                NeedsCategorize = r.CuisineType == null || r.MealTypes == null || r.MealTypes.Length == 0,
                NeedsVegetarian = r.IsVegetarian == null
            })
            .ToListAsync(ct);

        var queuedCount = 0;
        foreach (var recipe in unfinished)
        {
            var recipeKey = recipe.Id.ToString();
            if (recipe.NeedsHero)
            {
                await orchestrator.TriggerAsync("recipe-hero-regeneration", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeKey,
                    [CapturePace.ExecutionTierParameter] = CapturePace.Economy
                });
            }

            if (recipe.NeedsCategorize)
            {
                await orchestrator.TriggerAsync("categorize-recipe", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeKey,
                    [CapturePace.ExecutionTierParameter] = CapturePace.Economy
                });
            }

            if (recipe.NeedsVegetarian)
            {
                await orchestrator.TriggerAsync("classify-recipe-vegetarian", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeKey,
                    [CapturePace.ExecutionTierParameter] = CapturePace.Economy
                });
            }

            queuedCount++;
        }

        await orchestrator.TriggerAsync("search-reconciliation", new Dictionary<string, string>());
        return queuedCount;
    }

    private IQueryable<Recipe> ReadyRecipes() =>
        db.Recipes.IgnoreQueryFilters().AsNoTracking().Where(r => r.IsReady && r.DeletedAt == null);

    private RecipeSearchDocument NewDocument(Guid recipeId) => new()
    {
        RecipeId = recipeId,
        EmbeddingModel = _geminiOptions.EmbeddingModelId,
        SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
    };

    private Task<bool> HasOpenBatchItemAsync(Guid recipeId, string fingerprint, CancellationToken ct) =>
        db.AiBatchJobItems.AnyAsync(x => x.RecipeId == recipeId && x.SourceFingerprint == fingerprint
            && x.BatchJob.JobKind == AiBatchJobKind.Embeddings && AiBatchItemStatus.Open.Contains(x.Status), ct);

    private Task<bool> HasOpenFocusBatchItemAsync(Guid recipeId, CancellationToken ct) =>
        db.AiBatchJobItems.AnyAsync(x => x.RecipeId == recipeId
            && x.BatchJob.JobKind == AiBatchJobKind.FocusClassification && AiBatchItemStatus.Open.Contains(x.Status), ct);

    internal static async Task<bool> HasActiveIndexAsync(RecipeDbContext db, Guid recipeId, string fingerprint, CancellationToken ct)
    {
        var recipeToken = recipeId.ToString();
        var parameters = JsonSerializer.Serialize(new Dictionary<string, string>
        {
            ["recipeId"] = recipeToken,
            ["fingerprint"] = fingerprint
        });

        return await db.WorkflowInstances.FromSql($"""
            SELECT * FROM workflow_instances
            WHERE workflow_id = 'index-recipe-search'
              AND status IN ({(int)WorkflowStatus.Pending}, {(int)WorkflowStatus.Processing})
              AND parameters @> {parameters}::jsonb
            """).AsNoTracking().AnyAsync(ct);
    }

    private static Guid? ReadCursor(string? payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return null;
        using var json = JsonDocument.Parse(payload);
        return json.RootElement.TryGetProperty("cursor", out var value) && Guid.TryParse(value.GetString(), out var cursor) ? cursor : null;
    }

    private static bool ReadForce(string? payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return false;
        using var json = JsonDocument.Parse(payload);
        if (!json.RootElement.TryGetProperty("force", out var value)) return false;
        return value.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.String => bool.TryParse(value.GetString(), out var parsed) && parsed,
            _ => false
        };
    }
}
