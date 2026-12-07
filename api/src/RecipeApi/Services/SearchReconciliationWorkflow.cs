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

/// <summary>Bounded, keyset-paginated repair for derived search sidecars.</summary>
public sealed class SearchReconciliationWorkflow(
    RecipeDbContext db,
    IWorkflowOrchestrator orchestrator,
    IRecipeSearchDocumentBuilder builder,
    ILogger<SearchReconciliationWorkflow> logger,
    DemoModeOptions? demoMode = null,
    IOptions<GeminiOptions>? geminiOptions = null) : IWorkflowProcessor
{
    private const int BatchSize = 50;
    private readonly GeminiOptions _geminiOptions = geminiOptions?.Value ?? GeminiOptions.FromConfiguration();
    public string ProcessorName => "ReconcileRecipeSearch";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var cursor = ReadCursor(task.Payload);
        var force = ReadForce(task.Payload);
        var recipes = await db.Recipes.IgnoreQueryFilters().AsNoTracking()
            .Where(r => r.IsReady && r.DeletedAt == null && (!cursor.HasValue || r.Id.CompareTo(cursor.Value) > 0))
            .OrderBy(r => r.Id).Take(BatchSize).ToListAsync(ct);
        var queued = 0;
        foreach (var recipe in recipes)
        {
            var content = builder.Build(recipe);
            var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
            var sidecar = await db.RecipeSearchDocuments.FindAsync([recipe.Id], ct);
            if (sidecar is null)
            {
                sidecar = new RecipeSearchDocument { RecipeId = recipe.Id, DocumentText = string.Empty, SearchMetadata = "{}", IndexStatus = "pending", EmbeddingStatus = "pending", EmbeddingModel = _geminiOptions.EmbeddingModelId, SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion };
                db.RecipeSearchDocuments.Add(sidecar);
            }
            var needsIndex = force
                || sidecar.IndexStatus != "ready"
                || sidecar.SchemaVersion != content.SchemaVersion
                || sidecar.SourceFingerprint != fingerprint
                || (demoMode?.Enabled != true && sidecar.EmbeddingStatus is "failed" or "pending");
            if (needsIndex && !await HasActiveIndexAsync(db, recipe.Id, fingerprint, ct))
            {
                sidecar.IndexStatus = "pending";
                sidecar.EmbeddingStatus = "pending";
                await db.SaveChangesAsync(ct);
                await orchestrator.TriggerAsync("index-recipe-search", new() { ["recipeId"] = recipe.Id.ToString(), ["fingerprint"] = fingerprint });
                queued++;
            }
        }
        if (recipes.Count == BatchSize)
        {
            var continuation = new Dictionary<string, string> { ["cursor"] = recipes[^1].Id.ToString() };
            if (force)
                continuation["force"] = "true";
            await orchestrator.TriggerAsync("search-reconciliation", continuation);
        }
        logger.LogInformation("Reconciled {Count} recipes (force={Force}); queued {Queued} index jobs.", recipes.Count, force, queued);
        return new { scanned = recipes.Count, queued, force, cursor = recipes.LastOrDefault()?.Id };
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
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = string.Empty,
                SearchMetadata = "{}",
                IndexStatus = "pending",
                EmbeddingStatus = "pending",
                EmbeddingModel = _geminiOptions.EmbeddingModelId,
                SchemaVersion = content.SchemaVersion,
            });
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

    internal static async Task<bool> HasActiveIndexAsync(RecipeDbContext db, Guid recipeId, string fingerprint, CancellationToken ct)
    {
        var recipeToken = recipeId.ToString();
        if (db.Database.IsRelational())
        {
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

        return await db.WorkflowInstances.AsNoTracking().AnyAsync(i =>
            i.WorkflowId == "index-recipe-search"
            && (i.Status == WorkflowStatus.Pending || i.Status == WorkflowStatus.Processing)
            && i.Parameters != null
            && i.Parameters.Contains(recipeToken)
            && i.Parameters.Contains(fingerprint), ct);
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
