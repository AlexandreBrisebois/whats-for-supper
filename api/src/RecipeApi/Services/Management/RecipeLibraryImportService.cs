using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

public sealed record RecipeLibraryImportResult(
    string ExportId,
    int RecipesImported,
    int RecipesSkipped,
    int RecipesOverwritten,
    int CategoriesMerged,
    int EmbeddingsReused,
    int EmbeddingsPending,
    bool SearchReconciliationQueued,
    int Errors);

internal sealed class RecipeLibraryImportService(
    RecipeDbContext db,
    DataRootResolver dataRoot,
    RecipesRootResolver recipesRoot,
    IClock clock,
    DemoModeOptions demoMode,
    FoodVocabularyStore? vocabulary,
    ManagementArtifactRestoreService artifactRestoreService,
    IWorkflowOrchestrator? orchestrator,
    ILogger logger)
{
    public async Task<RecipeLibraryImportResult> ImportAsync(
        string exportId,
        Guid? attributedMemberId = null,
        bool recomputeEmbeddings = false,
        string conflictPolicy = "skip",
        CancellationToken ct = default)
    {
        demoMode.EnsureManagementAvailable();

        var (exportDir, exportRecipesDir, normalizedPolicy) = await ValidateImportContextAsync(
            exportId, attributedMemberId, conflictPolicy, ct);

        FoodVocabularyAuthority? vocabularyAuthority = null;
        if (vocabulary is not null)
        {
            try { vocabularyAuthority = await vocabulary.CaptureAuthorityAsync(null, ct); }
            catch (Exception ex) { logger.LogWarning(ex, "Food vocabulary unavailable during recipe import; importing without food IDs."); }
        }

        var recipesImported = 0;
        var recipesSkipped = 0;
        var recipesOverwritten = 0;
        var embeddingsReused = 0;
        var embeddingsPending = 0;
        var errors = 0;
        var configuredModel = GeminiEmbeddingProvider.ResolveModelId();
        var searchBuilder = new RecipeSearchDocumentBuilder();
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);

        Directory.CreateDirectory(recipesRoot.Root);

        foreach (var sourceRecipeDir in Directory.GetDirectories(exportRecipesDir).OrderBy(p => p, StringComparer.Ordinal))
        {
            ct.ThrowIfCancellationRequested();

            var dirName = Path.GetFileName(sourceRecipeDir);
            if (!Guid.TryParse(dirName, out var recipeId))
                continue;

            var infoPath = Path.Combine(sourceRecipeDir, "recipe.info");
            var jsonPath = Path.Combine(sourceRecipeDir, "recipe.json");
            if (!File.Exists(infoPath) && !File.Exists(jsonPath))
                continue;

            try
            {
                var existing = await db.Recipes.IgnoreQueryFilters().FirstOrDefaultAsync(r => r.Id == recipeId, ct);
                if (existing is not null && normalizedPolicy == "skip")
                {
                    recipesSkipped++;
                    continue;
                }

                var now = clock.UtcNow;
                var (recipe, info) = await BuildImportedRecipeAsync(
                    recipeId, infoPath, jsonPath, attributedMemberId, now, vocabularyAuthority, webJson, ct);

                // Copy recipe directory (media + recipe.info + recipe.json) into live recipesRoot
                var destRecipeDir = Path.Combine(recipesRoot.Root, recipeId.ToString());
                CopyRecipeDirectory(sourceRecipeDir, destRecipeDir, omitSearchSidecar: recomputeEmbeddings);

                // Ensure written live recipe.info reflects attributedMemberId
                if (info is not null)
                {
                    info.AddedBy = attributedMemberId;
                    info.DeletedAt = null;
                    info.LastCookedDate = null;
                    await File.WriteAllTextAsync(
                        Path.Combine(destRecipeDir, "recipe.info"),
                        JsonSerializer.Serialize(info, JsonDefaults.CamelCase),
                        ct);
                }

                if (existing is null)
                {
                    db.Recipes.Add(recipe);
                    recipesImported++;
                }
                else
                {
                    ApplyImportedRecipeToExisting(existing, recipe, now);
                    recipesOverwritten++;
                }

                await db.SaveChangesAsync(ct);

                // Search document hydration or pending mark
                var sidecarPath = Path.Combine(sourceRecipeDir, "search.index.json");
                var reused = await HydrateOrMarkPendingSearchAsync(
                    recipe,
                    sidecarPath,
                    recomputeEmbeddings,
                    configuredModel,
                    searchBuilder,
                    ct);
                if (reused) embeddingsReused++;
                else embeddingsPending++;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                errors++;
                DetachFailedEntries(recipeId);
                logger.LogError(ex, "Failed to import recipe {RecipeId} from export {ExportId}", recipeId, exportId);
            }
        }

        var categoriesPath = Path.Combine(exportDir, "ingredient-categories.csv");
        var categoriesMerged = await artifactRestoreService.RestoreIngredientCategoriesFromPathAsync(categoriesPath, ct);

        var reconciliationQueued = false;
        if (embeddingsPending > 0 && orchestrator is not null)
        {
            await orchestrator.TriggerAsync("search-reconciliation", []);
            reconciliationQueued = true;
        }

        logger.LogInformation(
            "Imported recipe library {ExportId}: imported={Imported}, overwritten={Overwritten}, skipped={Skipped}, categories={Categories}, embeddingsReused={Reused}, embeddingsPending={Pending}, reconciliationQueued={Queued}, errors={Errors}",
            exportId, recipesImported, recipesOverwritten, recipesSkipped, categoriesMerged, embeddingsReused, embeddingsPending, reconciliationQueued, errors);

        return new RecipeLibraryImportResult(
            exportId,
            recipesImported,
            recipesSkipped,
            recipesOverwritten,
            categoriesMerged,
            embeddingsReused,
            embeddingsPending,
            reconciliationQueued,
            errors);
    }

    private async Task<(string ExportDir, string ExportRecipesDir, string NormalizedPolicy)> ValidateImportContextAsync(
        string exportId,
        Guid? attributedMemberId,
        string conflictPolicy,
        CancellationToken ct)
    {
        var normalizedPolicy = string.IsNullOrWhiteSpace(conflictPolicy)
            ? "skip"
            : conflictPolicy.Trim().ToLowerInvariant();
        if (normalizedPolicy is not ("skip" or "overwrite"))
            throw new InvalidDataException($"Unsupported conflictPolicy '{conflictPolicy}'. Use 'skip' or 'overwrite'.");

        string exportDir;
        try
        {
            exportDir = RecipeLibraryExportService.ResolveExportDirectory(dataRoot.Root, exportId);
        }
        catch (ArgumentException ex)
        {
            throw new InvalidDataException(ex.Message, ex);
        }

        var manifestPath = Path.Combine(exportDir, "manifest.json");
        if (!File.Exists(manifestPath))
            throw new InvalidDataException($"Export manifest not found at {manifestPath}.");

        RecipeLibraryExportManifest? manifest;
        try
        {
            manifest = await ManagementSharedHelpers.ReadJsonAsync<RecipeLibraryExportManifest>(manifestPath, ct);
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException($"Malformed export manifest at {manifestPath}: {ex.Message}", ex);
        }

        if (manifest is null || manifest.SchemaVersion != RecipeLibraryExportService.CurrentManifestSchemaVersion)
            throw new InvalidDataException($"Unsupported export manifest schema version '{manifest?.SchemaVersion}'.");

        var exportRecipesDir = Path.Combine(exportDir, "recipes");
        if (!Directory.Exists(exportRecipesDir))
            throw new InvalidDataException($"Export recipes directory not found at {exportRecipesDir}.");

        if (attributedMemberId.HasValue)
        {
            var memberExists = await db.FamilyMembers.AnyAsync(m => m.Id == attributedMemberId.Value, ct);
            if (!memberExists)
                throw new InvalidDataException($"Attributed family member '{attributedMemberId.Value}' does not exist.");
        }

        return (exportDir, exportRecipesDir, normalizedPolicy);
    }

    private static async Task<(Recipe Recipe, RecipeInfo? Info)> BuildImportedRecipeAsync(
        Guid recipeId,
        string infoPath,
        string jsonPath,
        Guid? attributedMemberId,
        DateTimeOffset now,
        FoodVocabularyAuthority? vocabularyAuthority,
        JsonSerializerOptions webJson,
        CancellationToken ct)
    {
        RecipeInfo? info = null;
        if (File.Exists(infoPath))
        {
            info = JsonSerializer.Deserialize<RecipeInfo>(
                await File.ReadAllTextAsync(infoPath, ct),
                JsonDefaults.CamelCase);
        }

        if (info is not null && info.Id != recipeId)
            throw new InvalidDataException($"Recipe info ID mismatch for {recipeId}.");

        var recipe = new Recipe
        {
            Id = recipeId,
            AddedBy = attributedMemberId,
            Notes = info?.Notes,
            Rating = info is not null && Enum.IsDefined(typeof(RecipeRating), info.Rating) ? info.Rating : RecipeRating.Unknown,
            Description = info?.Description,
            Name = info?.Name,
            ImageCount = info?.ImageCount ?? 0,
            FinishedDishIndex = info?.FinishedDishImageIndex ?? -1,
            IsSynthesized = info?.IsSynthesized ?? false,
            CreatedAt = info is not null && info.CreatedAt != default ? info.CreatedAt : now,
            UpdatedAt = now,
            CuisineType = info?.CuisineType,
            MealTypes = info is not null ? MealTypeMapping.ResolveWithLegacyCategoryFallback(info.MealTypes, info.LegacyCategory) : null,
            IsDiscoverable = info?.IsDiscoverable ?? true,
            RotationHumanOff = info is not null && info.RotationVersion == 1 && info.RotationHumanOff,
            RotationSource = info is not null && info.RotationVersion == 1 ? info.RotationSource : "Unknown",
            CookedSuppressed = info is not null && info.RotationVersion == 1 && info.CookedSuppressed,
            SupperSuitable = info is not null && info.RotationVersion == 1 ? info.SupperSuitable : null,
            IsVegetarian = info?.IsVegetarian,
            TotalTime = info?.TotalTime,
            LastCookedDate = null,
            DeletedAt = null,
            SourceUrl = info?.SourceUrl,
            IsReady = true
        };

        if (File.Exists(jsonPath))
        {
            var rawJson = await File.ReadAllTextAsync(jsonPath, ct);
            var currentJson = ManagementSharedHelpers.RemoveRetiredRecipeFields(rawJson);
            using var doc = JsonDocument.Parse(currentJson);
            var rootElement = doc.RootElement;
            StructuredRecipeContentStore.RejectRetiredRecipeWrapper(rootElement);

            recipe.RawMetadata = currentJson;
            recipe.Servings = RecipeServings.FromMetadata(recipe.RawMetadata);

            if (rootElement.TryGetProperty("recipeIngredient", out var ingProp) && ingProp.ValueKind == JsonValueKind.Array)
                recipe.Ingredients = ingProp.GetRawText().Contains('\n') ? JsonSerializer.Serialize(ingProp) : ingProp.GetRawText();

            var (derived, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
                recipeId, recipe.RawMetadata, recipe.SourceUrl, vocabularyAuthority, Guid.NewGuid(), "source");
            if (recipe.Servings is > 0 && derived.Servings is null)
                derived = derived with { Servings = recipe.Servings };
            recipe.StructuredContent = JsonSerializer.Serialize(derived, webJson);
            recipe.FoodMappingEvidence = evidence;
            recipe.Servings = derived.Servings;
            if (string.IsNullOrWhiteSpace(recipe.Ingredients) && derived.IngredientLines.Count > 0)
                recipe.Ingredients = JsonSerializer.Serialize(derived.IngredientLines.Select(StructuredRecipeContentStore.Render), webJson);
        }

        if (string.IsNullOrWhiteSpace(recipe.Name))
            throw new InvalidDataException($"Exported recipe {recipeId} is missing a required name.");

        return (recipe, info);
    }

    private static void ApplyImportedRecipeToExisting(Recipe existing, Recipe recipe, DateTimeOffset now)
    {
        existing.Name = recipe.Name;
        existing.Description = recipe.Description;
        existing.Notes = recipe.Notes;
        existing.Rating = recipe.Rating;
        existing.AddedBy = recipe.AddedBy;
        existing.ImageCount = recipe.ImageCount;
        existing.FinishedDishIndex = recipe.FinishedDishIndex;
        existing.IsSynthesized = recipe.IsSynthesized;
        existing.CuisineType = recipe.CuisineType;
        existing.MealTypes = recipe.MealTypes;
        existing.IsDiscoverable = recipe.IsDiscoverable;
        existing.RotationHumanOff = recipe.RotationHumanOff;
        existing.RotationSource = recipe.RotationSource;
        existing.CookedSuppressed = recipe.CookedSuppressed;
        existing.SupperSuitable = recipe.SupperSuitable;
        existing.IsVegetarian = recipe.IsVegetarian;
        existing.TotalTime = recipe.TotalTime;
        existing.SourceUrl = recipe.SourceUrl;
        existing.RawMetadata = recipe.RawMetadata;
        existing.StructuredContent = recipe.StructuredContent;
        existing.FoodMappingEvidence = recipe.FoodMappingEvidence;
        existing.Servings = recipe.Servings;
        existing.Ingredients = recipe.Ingredients;
        existing.IsReady = true;
        existing.DeletedAt = null;
        existing.UpdatedAt = now;
    }

    private void DetachFailedEntries(Guid recipeId)
    {
        foreach (var entry in db.ChangeTracker.Entries<Recipe>().Where(e => e.Entity.Id == recipeId).ToList())
            entry.State = EntityState.Detached;
        foreach (var entry in db.ChangeTracker.Entries<RecipeSearchDocument>().Where(e => e.Entity.RecipeId == recipeId).ToList())
            entry.State = EntityState.Detached;
    }

    private async Task<bool> HydrateOrMarkPendingSearchAsync(
        Recipe recipe,
        string sidecarPath,
        bool recomputeEmbeddings,
        string configuredModel,
        RecipeSearchDocumentBuilder builder,
        CancellationToken ct)
    {
        var content = builder.Build(recipe);
        var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        var existing = await db.RecipeSearchDocuments.FindAsync([recipe.Id], ct);

        if (!recomputeEmbeddings && File.Exists(sidecarPath))
        {
            try
            {
                using var sidecarDoc = JsonDocument.Parse(await File.ReadAllTextAsync(sidecarPath, ct));
                var root = sidecarDoc.RootElement;
                var schemaVersion = root.TryGetProperty("schemaVersion", out var sv) ? sv.GetInt32() : 0;
                var embeddingModel = root.TryGetProperty("embeddingModel", out var em) ? em.GetString() : null;
                var embeddingVersion = root.TryGetProperty("embeddingVersion", out var ev) ? ev.GetString() : null;
                var embeddingFingerprint = root.TryGetProperty("embeddingFingerprint", out var ef) ? ef.GetString() : null;
                var embeddingStatus = root.TryGetProperty("embeddingStatus", out var es) ? es.GetString() : "pending";
                string? embeddingJson = null;
                if (root.TryGetProperty("embedding", out var embProp) && embProp.ValueKind == JsonValueKind.Array)
                    embeddingJson = embProp.GetRawText();

                if (schemaVersion == RecipeSearchDocumentBuilder.CurrentSchemaVersion)
                {
                    var canReuse = embeddingModel == configuredModel
                        && embeddingFingerprint == sourceFingerprint
                        && embeddingStatus == "ready"
                        && embeddingJson is not null;

                    UpsertSearchDoc(
                        existing,
                        recipe.Id,
                        content,
                        sourceFingerprint,
                        indexStatus: "ready",
                        embeddingStatus: canReuse ? "ready" : "pending",
                        embeddingModel: embeddingModel ?? configuredModel,
                        embeddingVersion: embeddingVersion,
                        embeddingFingerprint: canReuse ? embeddingFingerprint : null,
                        embeddingJson: canReuse ? embeddingJson : null);

                    await db.SaveChangesAsync(ct);
                    return canReuse;
                }
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Invalid search sidecar for imported recipe {RecipeId}; marking pending.", recipe.Id);
            }
        }

        UpsertSearchDoc(
            existing,
            recipe.Id,
            content,
            sourceFingerprint,
            indexStatus: "ready",
            embeddingStatus: "pending",
            embeddingModel: configuredModel,
            embeddingVersion: null,
            embeddingFingerprint: null,
            embeddingJson: null);

        await db.SaveChangesAsync(ct);
        return false;
    }

    private void UpsertSearchDoc(
        RecipeSearchDocument? existing,
        Guid recipeId,
        RecipeSearchContent content,
        string sourceFingerprint,
        string indexStatus,
        string embeddingStatus,
        string embeddingModel,
        string? embeddingVersion,
        string? embeddingFingerprint,
        string? embeddingJson)
    {
        if (existing is null)
        {
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipeId,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                IndexStatus = indexStatus,
                EmbeddingStatus = embeddingStatus,
                EmbeddingModel = embeddingModel,
                EmbeddingVersion = embeddingVersion,
                EmbeddingFingerprint = embeddingFingerprint,
                EmbeddingJson = embeddingJson,
                SourceFingerprint = sourceFingerprint,
                LastIndexedAt = clock.UtcNow,
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
            });
        }
        else
        {
            existing.DocumentText = content.DocumentText;
            existing.SearchMetadata = content.SearchMetadata;
            existing.IndexStatus = indexStatus;
            existing.EmbeddingStatus = embeddingStatus;
            existing.EmbeddingModel = embeddingModel;
            existing.EmbeddingVersion = embeddingVersion;
            existing.EmbeddingFingerprint = embeddingFingerprint;
            existing.EmbeddingJson = embeddingJson;
            existing.SourceFingerprint = sourceFingerprint;
            existing.LastIndexedAt = clock.UtcNow;
            existing.SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion;
        }
    }

    private static void CopyRecipeDirectory(string sourceDir, string destDir, bool omitSearchSidecar)
    {
        Directory.CreateDirectory(destDir);
        foreach (var file in Directory.GetFiles(sourceDir))
        {
            var name = Path.GetFileName(file);
            if (name == ".DS_Store") continue;
            if (omitSearchSidecar && name == "search.index.json") continue;
            File.Copy(file, Path.Combine(destDir, name), overwrite: true);
        }

        foreach (var subDir in Directory.GetDirectories(sourceDir))
        {
            CopyRecipeDirectory(subDir, Path.Combine(destDir, Path.GetFileName(subDir)), omitSearchSidecar: false);
        }
    }
}
