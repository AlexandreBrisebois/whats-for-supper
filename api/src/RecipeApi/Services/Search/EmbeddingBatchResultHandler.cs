using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Services;

public sealed class EmbeddingBatchResultHandler(
    RecipeDbContext db,
    IScheduleEventPublisher publisher,
    IOptions<GeminiOptions> geminiOptions,
    ILogger<EmbeddingBatchResultHandler> logger) : IBatchResultHandler
{
    private readonly GeminiOptions _geminiOptions = geminiOptions.Value;

    public string JobKind => AiBatchJobKind.Embeddings;

    public async Task<BatchItemOutcome> HandleAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct)
    {
        var modelId = await db.AiBatchJobs.Where(x => x.Id == item.BatchJobId).Select(x => x.ModelId).SingleAsync(ct);
        var document = await SearchIndexWorkflow.LockDocumentAsync(db, item.RecipeId, ct);
        if (document is null
            || document.SourceFingerprint != item.SourceFingerprint
            || modelId != _geminiOptions.EmbeddingModelId
            || !await db.Recipes.AnyAsync(x => x.Id == item.RecipeId, ct))
        {
            logger.LogInformation("Discarding batch embedding {BatchItemId} for recipe {RecipeId}: its text, model or recipe is no longer current",
                item.Id, item.RecipeId);
            return BatchItemOutcome.Superseded();
        }

        if (FindProblem(result) is { } problem)
        {
            logger.LogWarning("Batch embedding {BatchItemId} for recipe {RecipeId} is unusable: {Problem}", item.Id, item.RecipeId, problem);
            if (SearchIndexWorkflow.HasCurrentVector(document, document.SourceFingerprint, modelId)) return BatchItemOutcome.Failed(problem);

            document.EmbeddingStatus = "failed";
            return BatchItemOutcome.Failed(problem) with { AfterCommit = _ => publisher.PublishRecipeEnrichmentFailedAsync(item.RecipeId) };
        }

        document.Embedding = result.Embedding;
        document.EmbeddingFingerprint = document.SourceFingerprint;
        document.EmbeddingModel = modelId;
        document.EmbeddingStatus = "ready";
        return BatchItemOutcome.Succeeded() with { AfterCommit = _ => publisher.PublishRecipeEnrichedAsync(item.RecipeId) };
    }

    private string? FindProblem(GeminiBatchResult result)
    {
        if (result.Error is not null) return result.Error;
        if (result.Embedding is null) return "Gemini returned no embedding for this item.";
        return result.Embedding.Length == _geminiOptions.EmbeddingDimensions
            ? null
            : $"Gemini returned {result.Embedding.Length} embedding dimensions instead of {_geminiOptions.EmbeddingDimensions}.";
    }
}
