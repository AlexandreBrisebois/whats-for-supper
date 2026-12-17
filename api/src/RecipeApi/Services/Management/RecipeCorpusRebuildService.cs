using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Management;

public sealed record CorpusRebuildBatchOptions(
    string Mode = "upgrade",
    bool Force = false,
    bool RegenerateHero = false,
    bool IncludeSynthesized = true,
    bool SyncToDisk = false,
    Guid? Cursor = null,
    int BatchSize = 15,
    string ExecutionTier = CapturePace.Economy);

public sealed record CorpusRebuildBatchResult(
    string Mode,
    int TotalDiscovered,
    int AlreadyCurrent,
    int Queued,
    Guid? NextCursor,
    bool SyncToDiskTriggered);

public sealed record CorpusRebuildFailureItem(Guid RecipeId, string? Error);

public sealed record CorpusRebuildStatusDto(
    int Total,
    int V3Count,
    int V2Remaining,
    int InProgress,
    int Failed,
    IReadOnlyList<CorpusRebuildFailureItem> FailedRecipeIds);

public sealed class RecipeCorpusRebuildService(
    RecipeDbContext db,
    IRecipeStore recipeStore,
    RecipesRootResolver recipesRoot,
    FoodVocabularyStore vocabulary,
    IClock clock,
    ILogger<RecipeCorpusRebuildService> logger)
{
    public const string LiveTier = "live";

    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    public static string ResolveExecutionTier(string? requested) =>
        requested is LiveTier or CapturePace.Fast ? CapturePace.Fast : CapturePace.Economy;

    public async Task<CorpusRebuildBatchResult> ExecuteBatchAsync(
        CorpusRebuildBatchOptions options,
        IWorkflowOrchestrator orchestrator,
        CancellationToken ct)
    {
        var batchSize = Math.Clamp(options.BatchSize, 1, 100);
        var mode = string.Equals(options.Mode, "rebuild", StringComparison.OrdinalIgnoreCase) ? "rebuild" : "upgrade";

        return mode == "rebuild"
            ? await ExecuteRebuildBatchAsync(options with { Mode = "rebuild", BatchSize = batchSize }, orchestrator, ct)
            : await ExecuteUpgradeBatchAsync(options with { Mode = "upgrade", BatchSize = batchSize }, orchestrator, ct);
    }

    public async Task<CorpusRebuildStatusDto> GetStatusAsync(CancellationToken ct)
    {
        var recipes = await db.Recipes.IgnoreQueryFilters().AsNoTracking()
            .Where(r => r.DeletedAt == null)
            .Select(r => new { r.Id, r.ContentSchemaVersion })
            .ToListAsync(ct);

        var total = recipes.Count;
        var v3Count = recipes.Count(r => r.ContentSchemaVersion >= 3);
        var v2Remaining = total - v3Count;

        var rebuildInstances = await db.WorkflowInstances.AsNoTracking()
            .Where(w => w.WorkflowId == "recipe-rebuild")
            .OrderByDescending(w => w.UpdatedAt)
            .Select(w => new { w.Id, w.Parameters, w.Status, w.UpdatedAt })
            .ToListAsync(ct);

        var inProgress = rebuildInstances.Count(w => w.Status is WorkflowStatus.Pending or WorkflowStatus.Processing);

        var failedInstances = new Dictionary<Guid, Guid>();
        foreach (var instance in rebuildInstances)
        {
            if (TryExtractRecipeId(instance.Parameters, out var recipeId)
                && !failedInstances.ContainsKey(recipeId)
                && instance.Status == WorkflowStatus.Failed)
            {
                failedInstances[recipeId] = instance.Id;
            }
            else if (TryExtractRecipeId(instance.Parameters, out var latestId) && !failedInstances.ContainsKey(latestId))
            {
                failedInstances[latestId] = Guid.Empty;
            }
        }

        var failedInstanceIds = failedInstances.Values.Where(id => id != Guid.Empty).Distinct().ToArray();
        var taskErrors = failedInstanceIds.Length == 0
            ? new Dictionary<Guid, string?>()
            : await db.WorkflowTasks.AsNoTracking()
                .Where(t => failedInstanceIds.Contains(t.InstanceId) && t.Status == Models.TaskStatus.Failed)
                .GroupBy(t => t.InstanceId)
                .Select(g => new { InstanceId = g.Key, Error = g.Select(x => x.ErrorMessage).FirstOrDefault(e => !string.IsNullOrWhiteSpace(e)) })
                .ToDictionaryAsync(x => x.InstanceId, x => x.Error, ct);

        var failures = failedInstances
            .Where(kv => kv.Value != Guid.Empty)
            .OrderBy(kv => kv.Key)
            .Select(kv => new CorpusRebuildFailureItem(kv.Key, taskErrors.GetValueOrDefault(kv.Value)))
            .ToArray();

        return new CorpusRebuildStatusDto(
            total,
            v3Count,
            v2Remaining,
            inProgress,
            failures.Length,
            failures);
    }

    private async Task<CorpusRebuildBatchResult> ExecuteUpgradeBatchAsync(
        CorpusRebuildBatchOptions options,
        IWorkflowOrchestrator orchestrator,
        CancellationToken ct)
    {
        var query = db.Recipes.IgnoreQueryFilters().AsNoTracking()
            .Where(r => r.DeletedAt == null);

        if (options.Cursor.HasValue)
        {
            query = query.Where(r => r.Id.CompareTo(options.Cursor.Value) > 0);
        }
        if (!options.Force)
        {
            query = query.Where(r => r.ContentSchemaVersion < 3 || !r.IsReady);
        }
        if (!options.IncludeSynthesized)
        {
            query = query.Where(r => !r.IsSynthesized);
        }

        var batchIds = await query
            .OrderBy(r => r.Id)
            .Take(options.BatchSize)
            .Select(r => r.Id)
            .ToListAsync(ct);

        foreach (var recipeId in batchIds)
        {
            ct.ThrowIfCancellationRequested();
            await orchestrator.TriggerAsync("recipe-rebuild", new Dictionary<string, string>
            {
                ["recipeId"] = recipeId.ToString(),
                ["rebuildMode"] = "upgrade-v3",
                ["regenerateHero"] = options.RegenerateHero ? "true" : "false",
                [CapturePace.ExecutionTierParameter] = options.ExecutionTier
            });
        }

        Guid? nextCursor = batchIds.Count == options.BatchSize ? batchIds[^1] : null;
        var syncTriggered = await ChainNextOrSyncAsync(options, nextCursor, orchestrator);

        return new CorpusRebuildBatchResult(
            "upgrade",
            batchIds.Count,
            0,
            batchIds.Count,
            nextCursor,
            syncTriggered);
    }

    private async Task<CorpusRebuildBatchResult> ExecuteRebuildBatchAsync(
        CorpusRebuildBatchOptions options,
        IWorkflowOrchestrator orchestrator,
        CancellationToken ct)
    {
        var allDiskIds = DiscoverGuidDirectories(recipesRoot.Root);
        var batchIds = allDiskIds
            .Where(id => !options.Cursor.HasValue || id.CompareTo(options.Cursor.Value) > 0)
            .Take(options.BatchSize)
            .ToList();

        var authority = await vocabulary.CaptureAuthorityAsync(null, ct);
        var alreadyCurrent = 0;
        var queued = 0;

        foreach (var recipeId in batchIds)
        {
            ct.ThrowIfCancellationRequested();

            var hasInfo = await recipeStore.InfoExistsAsync(recipeId, ct);
            var hasJson = await recipeStore.RecipeJsonExistsAsync(recipeId, ct);
            var originalStats = InspectOriginalDirectory(recipeId);

            if (!hasInfo && !hasJson && !originalStats.HasAnyOriginal)
            {
                continue;
            }

            RecipeInfo? info = null;
            if (hasInfo)
            {
                info = await recipeStore.ReadInfoAsync(recipeId, ct);
            }
            else if (originalStats.HasAnyOriginal)
            {
                info = new RecipeInfo
                {
                    Id = recipeId,
                    Name = null,
                    IsSynthesized = false,
                    IsDiscoverable = true,
                    ImageCount = originalStats.ImageCount,
                    CreatedAt = clock.UtcNow
                };
                await recipeStore.WriteInfoAsync(info, ct);
            }

            if (!options.IncludeSynthesized && info?.IsSynthesized == true)
            {
                continue;
            }

            var fastPathed = false;
            if (!options.Force && hasJson)
            {
                var rawJson = await recipeStore.ReadRecipeJsonAsync(recipeId, ct);
                if (!string.IsNullOrWhiteSpace(rawJson))
                {
                    fastPathed = await TryFastPathV3Async(recipeId, info, rawJson, authority, ct);
                }
            }

            if (fastPathed)
            {
                alreadyCurrent++;
                continue;
            }

            await UpsertStubAsync(recipeId, info, originalStats.ImageCount, ct);
            await orchestrator.TriggerAsync("recipe-rebuild", new Dictionary<string, string>
            {
                ["recipeId"] = recipeId.ToString(),
                ["rebuildMode"] = "force-rebuild",
                ["regenerateHero"] = options.RegenerateHero ? "true" : "false",
                [CapturePace.ExecutionTierParameter] = options.ExecutionTier
            });
            queued++;
        }

        Guid? nextCursor = batchIds.Count == options.BatchSize ? batchIds[^1] : null;
        var syncTriggered = await ChainNextOrSyncAsync(options, nextCursor, orchestrator);

        return new CorpusRebuildBatchResult(
            "rebuild",
            batchIds.Count,
            alreadyCurrent,
            queued,
            nextCursor,
            syncTriggered);
    }

    private async Task<bool> ChainNextOrSyncAsync(
        CorpusRebuildBatchOptions options,
        Guid? nextCursor,
        IWorkflowOrchestrator orchestrator)
    {
        if (nextCursor.HasValue)
        {
            await orchestrator.TriggerAsync("recipe-corpus-rebuild", new Dictionary<string, string>
            {
                ["mode"] = options.Mode,
                ["force"] = options.Force ? "true" : "false",
                ["regenerateHero"] = options.RegenerateHero ? "true" : "false",
                ["includeSynthesized"] = options.IncludeSynthesized ? "true" : "false",
                ["syncToDisk"] = options.SyncToDisk ? "true" : "false",
                ["cursor"] = nextCursor.Value.ToString(),
                ["batchSize"] = options.BatchSize.ToString(System.Globalization.CultureInfo.InvariantCulture),
                [CapturePace.ExecutionTierParameter] = options.ExecutionTier
            });
            return false;
        }

        if (options.SyncToDisk)
        {
            await orchestrator.TriggerAsync("sync-to-disk", []);
            return true;
        }

        return false;
    }

    private async Task<bool> TryFastPathV3Async(
        Guid recipeId,
        RecipeInfo? info,
        string rawJson,
        FoodVocabularyAuthority? authority,
        CancellationToken ct)
    {
        try
        {
            using var doc = JsonDocument.Parse(rawJson);
            if (!SchemaOrgRecipeDocumentReader.IsV3Document(doc.RootElement))
            {
                return false;
            }

            var operationId = RecipeDeterministicIdentity.DeriveId(
                recipeId,
                $"rebuild-v3:{StructuredRecipeContentStore.NormalizeJson(rawJson)}");
            var (content, evidence) = SchemaOrgRecipeDocumentReader.ReadV3(
                recipeId,
                rawJson,
                info?.SourceUrl,
                authority,
                operationId,
                "source",
                explicitServings: null,
                overrideIngredientTexts: null);
            var schemaOrgJson = StructuredRecipeContentStore.ToSchemaOrgJson(
                content,
                rawJson,
                info?.Name,
                info?.Description,
                recipeId: recipeId);

            await using var tx = await RecipeRotation.LockAsync(db, recipeId, ct, lockSupperInputs: true);
            var entity = await db.Recipes.IgnoreQueryFilters().SingleOrDefaultAsync(r => r.Id == recipeId, ct);
            if (entity is null)
            {
                entity = new Recipe
                {
                    Id = recipeId,
                    CreatedAt = info?.CreatedAt ?? clock.UtcNow
                };
                db.Recipes.Add(entity);
            }
            else if (entity.StructuredContent is not null)
            {
                var currentRevision = StructuredRecipeContentStore.Read(entity)?.ContentRevision;
                if (string.Equals(currentRevision, content.ContentRevision, StringComparison.Ordinal))
                {
                    content = content with { ContentRevision = StructuredRecipeContentStore.NewRevision() };
                }
            }

            ApplyInfoMetadata(entity, info);
            entity.Name = !string.IsNullOrWhiteSpace(info?.Name) ? info!.Name! : ExtractName(doc.RootElement, entity.Name ?? string.Empty);
            entity.ContentSchemaVersion = content.ContentSchemaVersion;
            entity.InLanguage = GetOptionalString(doc.RootElement, "inLanguage")?.ToLowerInvariant();
            entity.PrepTime = GetOptionalString(doc.RootElement, "prepTime");
            entity.CookTime = GetOptionalString(doc.RootElement, "cookTime");
            entity.TotalTime ??= GetOptionalString(doc.RootElement, "totalTime");
            entity.RawMetadata = schemaOrgJson;
            entity.StructuredContent = JsonSerializer.Serialize(content, WebJson);
            entity.FoodMappingEvidence = evidence;
            entity.Servings = content.Servings;
            entity.IsReady = info?.IsReady ?? true;
            entity.UpdatedAt = clock.UtcNow;

            await db.SaveChangesAsync(ct);
            if (tx is not null) await tx.CommitAsync(ct);
            return true;
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            logger.LogWarning(ex, "Zero-AI v3 fast path declined for {RecipeId}; falling back to full rebuild.", recipeId);
            return false;
        }
    }

    private async Task UpsertStubAsync(Guid recipeId, RecipeInfo? info, int discoveredImageCount, CancellationToken ct)
    {
        await using var tx = await RecipeRotation.LockAsync(db, recipeId, ct, lockSupperInputs: true);
        var entity = await db.Recipes.IgnoreQueryFilters().SingleOrDefaultAsync(r => r.Id == recipeId, ct);
        if (entity is null)
        {
            entity = new Recipe
            {
                Id = recipeId,
                Name = info?.Name ?? "Rebuilding Recipe",
                IsDiscoverable = info?.IsDiscoverable ?? true,
                IsSynthesized = info?.IsSynthesized ?? false,
                ImageCount = info?.ImageCount > 0 ? info.ImageCount : discoveredImageCount,
                CreatedAt = info?.CreatedAt ?? clock.UtcNow,
                UpdatedAt = clock.UtcNow
            };
            ApplyInfoMetadata(entity, info);
            db.Recipes.Add(entity);
        }
        else
        {
            ApplyInfoMetadata(entity, info);
            if (entity.ImageCount == 0 && discoveredImageCount > 0)
            {
                entity.ImageCount = discoveredImageCount;
            }
            entity.UpdatedAt = clock.UtcNow;
        }

        await db.SaveChangesAsync(ct);
        if (tx is not null) await tx.CommitAsync(ct);
    }

    private static void ApplyInfoMetadata(Recipe entity, RecipeInfo? info)
    {
        if (info is null) return;
        if (!string.IsNullOrWhiteSpace(info.Name)) entity.Name = info.Name;
        if (!string.IsNullOrWhiteSpace(info.Description)) entity.Description = info.Description;
        if (!string.IsNullOrWhiteSpace(info.Notes)) entity.Notes = info.Notes;
        if (!string.IsNullOrWhiteSpace(info.SourceUrl)) entity.SourceUrl = info.SourceUrl;
        if (!string.IsNullOrWhiteSpace(info.TotalTime)) entity.TotalTime = info.TotalTime;
        if (info.AddedBy.HasValue) entity.AddedBy = info.AddedBy;
        if (info.Rating != default) entity.Rating = info.Rating;
        if (info.LastCookedDate.HasValue) entity.LastCookedDate = info.LastCookedDate;
        if (info.FinishedDishImageIndex >= 0) entity.FinishedDishIndex = info.FinishedDishImageIndex;
        if (info.ImageCount > 0) entity.ImageCount = info.ImageCount;
        entity.IsDiscoverable = info.IsDiscoverable;
        entity.IsSynthesized = info.IsSynthesized;
        entity.RotationHumanOff = info.RotationHumanOff;
        entity.RotationSource = info.RotationSource;
    }

    private (bool HasAnyOriginal, int ImageCount) InspectOriginalDirectory(Guid recipeId)
    {
        var originalDir = Path.Combine(recipesRoot.Root, recipeId.ToString(), "original");
        if (!Directory.Exists(originalDir))
        {
            return (false, 0);
        }

        var imageCount = Directory.EnumerateFiles(originalDir, "*.jpg", SearchOption.TopDirectoryOnly).Count();
        var hasPdf = File.Exists(Path.Combine(originalDir, "source.pdf"));
        var hasHtml = File.Exists(Path.Combine(originalDir, "content.html"));
        return (imageCount > 0 || hasPdf || hasHtml, imageCount);
    }

    private static List<Guid> DiscoverGuidDirectories(string root)
    {
        if (!Directory.Exists(root))
        {
            return [];
        }

        var result = new List<Guid>();
        foreach (var dir in Directory.EnumerateDirectories(root))
        {
            var name = Path.GetFileName(dir);
            if (Guid.TryParseExact(name, "D", out var guid))
            {
                result.Add(guid);
            }
        }
        result.Sort();
        return result;
    }

    private static bool TryExtractRecipeId(string? parametersJson, out Guid recipeId)
    {
        recipeId = Guid.Empty;
        if (string.IsNullOrWhiteSpace(parametersJson)) return false;
        try
        {
            using var doc = JsonDocument.Parse(parametersJson);
            return (doc.RootElement.TryGetProperty("recipeId", out var prop) || doc.RootElement.TryGetProperty("RecipeId", out prop))
                && prop.ValueKind == JsonValueKind.String
                && Guid.TryParse(prop.GetString(), out recipeId);
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private static string ExtractName(JsonElement root, string fallback) =>
        GetOptionalString(root, "name") ?? (string.IsNullOrWhiteSpace(fallback) ? "Untitled Recipe" : fallback);

    private static string? GetOptionalString(JsonElement root, string propertyName) =>
        root.TryGetProperty(propertyName, out var prop) && prop.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(prop.GetString())
            ? prop.GetString()!.Trim()
            : null;
}
