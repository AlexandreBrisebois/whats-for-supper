using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Workflow;

namespace RecipeApi.Services;

[method: ActivatorUtilitiesConstructor]
public class SearchIndexWorkflow(
    IClock clock,
    RecipeDbContext db,
    AiBatchCoordinatorService batches,
    IEmbeddingProvider? embeddingProvider,
    ILogger<SearchIndexWorkflow>? logger,
    ISearchTelemetry? telemetry,
    IRecipeSearchDocumentBuilder? documentBuilder,
    DemoModeOptions? demoMode,
    IScheduleEventPublisher? publisher,
    IOptions<GeminiOptions>? geminiOptions,
    IAiCapabilityService aiCapability) : IWorkflowProcessor
{
    public SearchIndexWorkflow(
        IClock clock,
        RecipeDbContext db,
        AiBatchCoordinatorService batches,
        IEmbeddingProvider? embeddingProvider = null,
        ILogger<SearchIndexWorkflow>? logger = null,
        ISearchTelemetry? telemetry = null,
        IRecipeSearchDocumentBuilder? documentBuilder = null,
        DemoModeOptions? demoMode = null,
        IScheduleEventPublisher? publisher = null,
        IOptions<GeminiOptions>? geminiOptions = null)
        : this(clock, db, batches, embeddingProvider, logger, telemetry, documentBuilder, demoMode, publisher, geminiOptions, ActiveAiCapabilityService.Instance)
    {
    }
    public string ProcessorName => "IndexRecipeSearch";

    private readonly GeminiOptions _geminiOptions =
        geminiOptions?.Value ?? GeminiOptions.FromConfiguration();

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var (recipeId, jobFingerprint, executionTier) = ReadInput(task.Payload);
        await IndexRecipeInternalAsync(recipeId, jobFingerprint, executionTier, ct);
        return new { Message = CompletionMessage(recipeId) };
    }

    private static (Guid RecipeId, string Fingerprint, string? ExecutionTier) ReadInput(string? payload)
    {
        if (string.IsNullOrEmpty(payload))
            throw new ArgumentException("Task payload is empty.");
        using var input = JsonDocument.Parse(payload);
        if (!input.RootElement.TryGetProperty("recipeId", out var id))
            throw new ArgumentException("Task payload does not contain recipeId.");
        return (
            id.GetGuid(),
            input.RootElement.TryGetProperty("fingerprint", out var fingerprint) ? fingerprint.GetString() ?? string.Empty : string.Empty,
            input.RootElement.TryGetProperty(CapturePace.ExecutionTierParameter, out var tier) ? tier.GetString() : null);
    }

    private static string CompletionMessage(Guid recipeId) => $"Indexed recipe {recipeId}";

    internal static Guid ValidateOriginalHistory(string? payload, string? returned, string? parameters)
    {
        WorkflowProcessorHistory.ReadObservation<JsonElement>(payload ?? "null");
        var (recipeId, fingerprint, _) = ReadInput(payload);
        var original = WorkflowProcessorHistory.ReadObservation<Dictionary<string, string?>>(parameters ?? "null");
        var result = WorkflowProcessorHistory.ReadObservation<JsonElement>(returned ?? "null");
        if (recipeId == Guid.Empty || fingerprint != (original.GetValueOrDefault("fingerprint") ?? string.Empty)
            || result.ValueKind != JsonValueKind.Object || !result.TryGetProperty("message", out var message)
            || message.ValueKind != JsonValueKind.String || message.GetString() != CompletionMessage(recipeId))
            throw new InvalidDataException("Original search receipt differs from its invocation.");
        return recipeId;
    }

    private async Task IndexRecipeInternalAsync(Guid recipeId, string jobFingerprint, string? executionTier, CancellationToken ct)
    {
        var recipe = await db.Recipes.AsNoTracking()
            .FirstOrDefaultAsync(r => r.Id == recipeId, ct);

        if (recipe is null || recipe.DeletedAt is not null)
        {
            logger?.LogInformation("Skipping index job for recipe {RecipeId} — deleted", recipeId);
            return;
        }

        var content = (documentBuilder ?? new RecipeSearchDocumentBuilder()).Build(recipe);
        var currentFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        if (!string.IsNullOrEmpty(jobFingerprint) && currentFingerprint != jobFingerprint)
        {
            logger?.LogInformation("Skipping index job for recipe {RecipeId} — fingerprint mismatch (stale job)", recipeId);
            telemetry?.Emit(SearchTelemetryEvents.IndexJobStale, new()
            {
                ["recipeId"] = recipeId.ToString(),
                ["reason"] = "fingerprint_mismatch"
            });
            return;
        }

        if (string.IsNullOrWhiteSpace(content.DocumentText))
        {
            logger?.LogInformation("Skipping index job for recipe {RecipeId} — no recipe text yet", recipeId);
            return;
        }

        var doc = await db.RecipeSearchDocuments.FindAsync([recipeId], ct);
        if (doc is null) return;

        var demo = demoMode?.Enabled == true;
        if (ShouldShortCircuitEmbedding(demo, aiCapability.IsActive, executionTier))
        {
            await SaveLexicalDocumentAsync(doc, content, currentFingerprint, ct);
            await PublishSearchableSafeAsync(recipe, ct);
            if (!demo && aiCapability.IsActive) await QueueEmbeddingAsync(recipeId, content, currentFingerprint, ct);
            return;
        }

        PopulateLexicalDocument(doc, content, currentFingerprint);
        doc.EmbeddingStatus = "indexing";
        await db.SaveChangesAsync(ct);
        await PublishSearchableSafeAsync(recipe, ct);

        var sw = System.Diagnostics.Stopwatch.StartNew();
        telemetry?.Emit(SearchTelemetryEvents.IndexJobStarted, new()
        {
            ["recipeId"] = recipeId.ToString(),
            ["fingerprint"] = currentFingerprint
        });

        try
        {
            await GenerateAndSaveEmbeddingAsync(doc, content, recipeId, currentFingerprint, ct);

            sw.Stop();
            logger?.LogInformation("Indexed recipe {RecipeId} successfully", recipeId);
            telemetry?.Emit(SearchTelemetryEvents.IndexJobCompleted, new()
            {
                ["recipeId"] = recipeId.ToString(),
                ["durationMs"] = sw.ElapsedMilliseconds
            });
        }
        catch (Exception ex)
        {
            await MarkEmbeddingFailedAsync(doc, recipeId, currentFingerprint, ct);
            sw.Stop();
            logger?.LogError(ex, "Failed to index recipe {RecipeId}", recipeId);
            telemetry?.Emit(SearchTelemetryEvents.IndexJobFailed, new()
            {
                ["recipeId"] = recipeId.ToString(),
                ["error"] = ex.Message
            });

            throw;
        }
    }

    internal static bool ShouldShortCircuitEmbedding(bool demo, bool aiActive, string? executionTier) =>
        demo || !aiActive || executionTier == CapturePace.Economy;

    internal async Task SaveLexicalDocumentAsync(
        RecipeSearchDocument doc,
        RecipeSearchContent content,
        string currentFingerprint,
        CancellationToken ct)
    {
        PopulateLexicalDocument(doc, content, currentFingerprint);
        if (demoMode?.Enabled == true) HandleDemoEmbedding(doc, currentFingerprint);
        else doc.EmbeddingStatus = HasReadyVector(doc, currentFingerprint) ? "ready" : "pending";
        await db.SaveChangesAsync(ct);
    }

    internal Task QueueEmbeddingAsync(Guid recipeId, RecipeSearchContent content, string currentFingerprint, CancellationToken ct) =>
        batches.EnqueueAsync(
            new(AiBatchJobKind.Embeddings, _geminiOptions.EmbeddingModelId, AiBatchCoalescingProfile.Bulk, recipeId, content.DocumentText)
            {
                SourceFingerprint = currentFingerprint
            },
            ct);

    internal Task QueueFocusClassificationAsync(Recipe recipe, CancellationToken ct) =>
        batches.EnqueueAsync(
            new(
                AiBatchJobKind.FocusClassification,
                _geminiOptions.LiteModelId,
                AiBatchCoalescingProfile.Bulk,
                recipe.Id,
                FocusClassificationBatchResultHandler.BuildPrompt(recipe)),
            ct);

    internal bool HasReadyVector(RecipeSearchDocument doc, string fingerprint) =>
        doc.EmbeddingStatus == "ready" && HasCurrentVector(doc, fingerprint, _geminiOptions.EmbeddingModelId);

    internal static async Task<RecipeSearchDocument?> LockDocumentAsync(RecipeDbContext db, Guid recipeId, CancellationToken ct) =>
        (await db.RecipeSearchDocuments
            .FromSql($"SELECT * FROM recipe_search_documents WHERE recipe_id = {recipeId} FOR UPDATE")
            .ToListAsync(ct)).SingleOrDefault();

    internal static bool HasCurrentVector(RecipeSearchDocument doc, string? fingerprint, string modelId) =>
        doc.EmbeddingJson is not null && doc.EmbeddingFingerprint == fingerprint && doc.EmbeddingModel == modelId;

    private void PopulateLexicalDocument(
        RecipeSearchDocument doc,
        RecipeSearchContent content,
        string currentFingerprint)
    {
        doc.DocumentText = content.DocumentText;
        doc.SearchMetadata = content.SearchMetadata;
        doc.SchemaVersion = content.SchemaVersion;
        doc.SourceFingerprint = currentFingerprint;
        doc.IndexStatus = "ready";
        doc.LastIndexedAt = clock.UtcNow;
    }

    private static void HandleDemoEmbedding(RecipeSearchDocument doc, string currentFingerprint)
    {
        var currentVector = doc.EmbeddingJson is not null && doc.EmbeddingFingerprint == currentFingerprint;
        if (!currentVector)
        {
            doc.Embedding = null;
            doc.EmbeddingFingerprint = null;
        }
        doc.EmbeddingStatus = currentVector ? "ready" : "pending";
    }

    private async Task GenerateAndSaveEmbeddingAsync(
        RecipeSearchDocument doc,
        RecipeSearchContent content,
        Guid recipeId,
        string currentFingerprint,
        CancellationToken ct)
    {
        if (embeddingProvider is not null)
        {
            var vector = await embeddingProvider.GenerateAsync(content.DocumentText, ct);
            if (vector.Length == 0)
                throw new InvalidOperationException("The embedding provider returned an empty embedding for non-empty recipe text.");
            await db.Entry(doc).ReloadAsync(ct);
            if (doc.SourceFingerprint != currentFingerprint)
            {
                telemetry?.Emit(SearchTelemetryEvents.IndexJobStale, new() { ["recipeId"] = recipeId.ToString(), ["reason"] = "superseded_before_embedding_publish" });
                return;
            }
            doc.Embedding = vector;
            doc.EmbeddingFingerprint = currentFingerprint;
            doc.EmbeddingModel = _geminiOptions.EmbeddingModelId;
            doc.EmbeddingStatus = "ready";
        }
        else
        {
            doc.EmbeddingStatus = "pending";
        }

        await db.SaveChangesAsync(ct);
        if (doc.EmbeddingStatus == "ready")
            await TryPublishSafeAsync(p => p.PublishRecipeEnrichedAsync(recipeId));
    }

    private async Task MarkEmbeddingFailedAsync(
        RecipeSearchDocument doc,
        Guid recipeId,
        string currentFingerprint,
        CancellationToken ct)
    {
        var entry = db.Entry(doc);
        if (entry.State == EntityState.Modified || entry.State == EntityState.Added)
        {
            entry.CurrentValues.SetValues(entry.OriginalValues);
            entry.State = EntityState.Unchanged;
        }

        await db.Entry(doc).ReloadAsync(ct);
        if (doc.SourceFingerprint == currentFingerprint)
        {
            doc.EmbeddingStatus = "failed";
            await db.SaveChangesAsync(ct);
            await TryPublishSafeAsync(p => p.PublishRecipeEnrichmentFailedAsync(recipeId));
        }
    }

    internal async Task PublishSearchableSafeAsync(Recipe recipe, CancellationToken ct)
    {
        if (publisher is null) return;
        var isDuplicate = await db.RecipeImportReports
            .AsNoTracking()
            .Where(r => r.RecipeId == recipe.Id)
            .Select(r => r.Reasons)
            .ToListAsync(ct);
        var hasDuplicate = isDuplicate.Any(reasons => reasons.Contains("duplicate"));
        await TryPublishSafeAsync(p => p.PublishRecipeSearchableAsync(recipe.Id, recipe.Name ?? string.Empty, hasDuplicate));
    }

    private async Task TryPublishSafeAsync(Func<IScheduleEventPublisher, Task> publish)
    {
        if (publisher is null) return;
        try
        {
            await publish(publisher);
        }
        catch (Exception ex)
        {
            logger?.LogWarning(ex, "Failed to broadcast search-stage SSE event");
        }
    }
}
