using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementSearchService(
    RecipeDbContext db,
    RecipesRootResolver recipesRoot,
    IClock clock,
    ILogger logger)
{
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    private string DefaultEmbeddingsPath =>
        SyncBundlePublisher.SearchEmbeddingsPath(Path.GetDirectoryName(Path.GetFullPath(recipesRoot.BaseRoot)) ?? recipesRoot.BaseRoot);

    private sealed record SearchEmbeddingRecord(
        int SchemaVersion,
        Guid RecipeId,
        string? EmbeddingModel,
        string? EmbeddingVersion,
        string EmbeddingStatus,
        string? EmbeddingFingerprint,
        string SourceFingerprint,
        float[]? Embedding);

    public async Task ExportReadySidecarsAsync(string? targetPath = null, CancellationToken ct = default)
    {
        var outputPath = targetPath ?? DefaultEmbeddingsPath;
        Directory.CreateDirectory(Path.GetDirectoryName(outputPath)!);

        var readyDocs = await (
            from document in db.RecipeSearchDocuments.AsNoTracking()
            join recipe in db.Recipes.AsNoTracking() on document.RecipeId equals recipe.Id
            where document.IndexStatus == "ready"
            orderby document.RecipeId
            select new { Document = document, Recipe = recipe })
            .ToListAsync(ct);

        int recordCount = 0;
        var builder = new RecipeSearchDocumentBuilder();
        await using var stream = new FileStream(outputPath, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true);
        await using var writer = new StreamWriter(stream, Utf8NoBom, StreamBufferSize);

        foreach (var readyDocument in readyDocs)
        {
            ct.ThrowIfCancellationRequested();
            try
            {
                var doc = readyDocument.Document;
                var content = builder.Build(readyDocument.Recipe);
                var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(readyDocument.Recipe, content);
                var canReuseEmbedding = doc.EmbeddingStatus == "ready"
                    && doc.SourceFingerprint == sourceFingerprint
                    && doc.EmbeddingFingerprint == sourceFingerprint;
                float[]? embedding = doc.EmbeddingJson is not null
                    ? JsonSerializer.Deserialize<float[]>(doc.EmbeddingJson)
                    : null;

                var record = new SearchEmbeddingRecord(
                    doc.SchemaVersion,
                    doc.RecipeId,
                    doc.EmbeddingModel,
                    doc.EmbeddingVersion,
                    canReuseEmbedding ? "ready" : "pending",
                    canReuseEmbedding ? sourceFingerprint : null,
                    sourceFingerprint,
                    embedding);

                var line = JsonSerializer.Serialize(record, ManagementSharedHelpers.CompactCamelCase);
                await writer.WriteLineAsync(line.AsMemory(), ct);
                recordCount++;
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to write search embedding record for recipe {RecipeId}", readyDocument.Document.RecipeId);
            }
        }

        await writer.FlushAsync(ct);
        logger.LogInformation("Backed up {Count} search embedding records to {Path}", recordCount, outputPath);
    }

    public async Task RestoreSidecarsAsync(IEnumerable<Recipe> recipesToRestore, CancellationToken ct, string? sourcePath = null)
    {
        var embeddingsPath = sourcePath ?? DefaultEmbeddingsPath;
        var recipeMap = recipesToRestore.ToDictionary(r => r.Id);
        if (recipeMap.Count == 0) return;

        var configuredModel = GeminiEmbeddingProvider.ResolveModelId();
        var builder = new RecipeSearchDocumentBuilder();
        var matchedIds = new HashSet<Guid>();

        if (File.Exists(embeddingsPath))
        {
            await using var stream = new FileStream(embeddingsPath, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
            using var reader = new StreamReader(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: true, StreamBufferSize);

            string? line;
            while ((line = await reader.ReadLineAsync(ct)) is not null)
            {
                if (string.IsNullOrWhiteSpace(line)) continue;
                Guid recipeId = Guid.Empty;
                try
                {
                    using var recordDoc = JsonDocument.Parse(line);
                    var root = recordDoc.RootElement;
                    if (!root.TryGetProperty("recipeId", out var idProp) || !Guid.TryParse(idProp.GetString(), out recipeId))
                        continue;
                    if (!recipeMap.TryGetValue(recipeId, out var recipe))
                        continue;

                    matchedIds.Add(recipeId);
                    var schemaVersion = root.TryGetProperty("schemaVersion", out var sv) ? sv.GetInt32() : 0;
                    if (schemaVersion != RecipeSearchDocumentBuilder.CurrentSchemaVersion)
                    {
                        await UpsertSearchDocumentPendingAsync(recipe.Id, ct);
                        logger.LogInformation("recipe_index_restore_marked_pending recipeId={RecipeId} reason=stale schemaVersion={SchemaVersion}", recipe.Id, schemaVersion);
                        continue;
                    }

                    var embeddingModel = root.TryGetProperty("embeddingModel", out var em) ? em.GetString() : null;
                    var content = builder.Build(recipe);
                    var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
                    var embeddingVersion = root.TryGetProperty("embeddingVersion", out var ev) ? ev.GetString() : null;
                    var embeddingFingerprint = root.TryGetProperty("embeddingFingerprint", out var ef) ? ef.GetString() : null;
                    var embeddingStatus = root.TryGetProperty("embeddingStatus", out var es) ? es.GetString() : "pending";
                    string? embeddingJson = null;
                    if (root.TryGetProperty("embedding", out var embProp) && embProp.ValueKind == JsonValueKind.Array)
                        embeddingJson = embProp.GetRawText();

                    var reuseEmbedding = embeddingModel == configuredModel
                        && embeddingFingerprint == sourceFingerprint
                        && embeddingStatus == "ready";

                    var existing = await db.RecipeSearchDocuments.FindAsync([recipe.Id], ct);
                    if (existing is null)
                    {
                        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
                        {
                            RecipeId = recipe.Id,
                            DocumentText = content.DocumentText,
                            SearchMetadata = content.SearchMetadata,
                            IndexStatus = "ready",
                            EmbeddingJson = embeddingJson,
                            EmbeddingModel = embeddingModel ?? configuredModel,
                            EmbeddingVersion = embeddingVersion,
                            EmbeddingStatus = reuseEmbedding ? "ready" : "pending",
                            EmbeddingFingerprint = embeddingModel == configuredModel && embeddingFingerprint == sourceFingerprint ? embeddingFingerprint : null,
                            SourceFingerprint = sourceFingerprint,
                            LastIndexedAt = clock.UtcNow,
                            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
                        });
                    }
                    else
                    {
                        existing.DocumentText = content.DocumentText;
                        existing.SearchMetadata = content.SearchMetadata;
                        existing.IndexStatus = "ready";
                        existing.EmbeddingJson = embeddingJson;
                        existing.EmbeddingModel = embeddingModel ?? configuredModel;
                        existing.EmbeddingVersion = embeddingVersion;
                        existing.EmbeddingStatus = reuseEmbedding ? "ready" : "pending";
                        existing.EmbeddingFingerprint = embeddingModel == configuredModel && embeddingFingerprint == sourceFingerprint ? embeddingFingerprint : null;
                        existing.SourceFingerprint = sourceFingerprint;
                        existing.LastIndexedAt = clock.UtcNow;
                        existing.SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion;
                    }

                    await db.SaveChangesAsync(ct);
                    logger.LogInformation("recipe_index_restore_rehydrated recipeId={RecipeId}", recipe.Id);
                }
                catch (Exception ex)
                {
                    logger.LogError(ex, "Failed to restore search index for recipe {RecipeId}", recipeId);
                }
            }
        }

        foreach (var recipe in recipeMap.Values)
        {
            if (ct.IsCancellationRequested) break;
            if (matchedIds.Contains(recipe.Id)) continue;
            try
            {
                await UpsertSearchDocumentPendingAsync(recipe.Id, ct);
                logger.LogInformation("recipe_index_restore_marked_pending recipeId={RecipeId} reason=missing", recipe.Id);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Failed to mark search index pending for recipe {RecipeId}", recipe.Id);
            }
        }
    }

    private async Task UpsertSearchDocumentPendingAsync(Guid recipeId, CancellationToken ct)
    {
        var existing = await db.RecipeSearchDocuments.FindAsync([recipeId], ct);
        if (existing is null)
        {
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipeId,
                DocumentText = string.Empty,
                SearchMetadata = "{}",
                IndexStatus = "pending",
                EmbeddingStatus = "pending",
                EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
            });
        }
        else
        {
            existing.IndexStatus = "pending";
            existing.EmbeddingStatus = "pending";
            existing.EmbeddingFingerprint = null;
        }
        await db.SaveChangesAsync(ct);
    }
}
