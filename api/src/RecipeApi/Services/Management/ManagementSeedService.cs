using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Management;

internal sealed record LoadedRecipeBatch(
    List<Recipe> RecipesToRestore,
    HashSet<Guid> MissingMemberIds,
    HashSet<Guid> PendingPdfIds,
    Dictionary<Guid, bool> ExplicitReadiness,
    HashSet<Guid> UnbackedEmptyClassificationIds);

internal sealed class ManagementSeedService(
    RecipeDbContext db,
    IRecipeStore recipeStore,
    IClock clock,
    ILogger logger)
{
    public async Task<LoadedRecipeBatch> LoadRecipesFromStoreAsync(
        FoodVocabularyAuthority? vocabularyAuthority,
        SeedResult result,
        CancellationToken ct)
    {
        var recipeIds = await recipeStore.ListRecipeIdsAsync(ct);
        logger.LogInformation("Found {Count} recipes in store", recipeIds.Count);
        var missingMemberIds = new HashSet<Guid>();
        var recipesToRestore = new List<Recipe>();
        var pendingPdfIds = new HashSet<Guid>();
        var explicitReadiness = new Dictionary<Guid, bool>();
        var unbackedEmptyClassificationIds = new HashSet<Guid>();

        foreach (var recipeId in recipeIds)
        {
            if (ct.IsCancellationRequested) break;

            var hasInfo = await recipeStore.InfoExistsAsync(recipeId, ct);
            var hasJson = await recipeStore.RecipeJsonExistsAsync(recipeId, ct);

            logger.LogDebug("Processing recipe {RecipeId}: hasInfo={HasInfo}, hasJson={HasJson}", recipeId, hasInfo, hasJson);

            if (!hasInfo && !hasJson)
            {
                logger.LogDebug("Skipping recipe {RecipeId} - no recipe.info or recipe.json found", recipeId);
                continue;
            }

            try
            {
                Recipe? recipe = null;

                if (hasInfo)
                    recipe = await LoadRecipeInfoAsync(recipeId, pendingPdfIds, explicitReadiness, unbackedEmptyClassificationIds, ct);

                if (hasJson)
                    recipe = await ApplyRecipeJsonAsync(recipe, recipeId, vocabularyAuthority, explicitReadiness, ct);

                if (recipe == null)
                {
                    logger.LogDebug("Recipe object is null for {RecipeId}, skipping", recipeId);
                    continue;
                }

                if (recipe.AddedBy.HasValue)
                {
                    var memberExists = await db.FamilyMembers.AnyAsync(m => m.Id == recipe.AddedBy.Value, ct);
                    if (!memberExists)
                        missingMemberIds.Add(recipe.AddedBy.Value);
                }

                logger.LogInformation("Queued recipe for restore: {RecipeId} ({Name})", recipeId, recipe.Name ?? "unknown");
                recipesToRestore.Add(recipe);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error loading recipe {RecipeId}", recipeId);
                result.Errors++;
            }
        }

        logger.LogInformation("Recipe loading complete - queued {Count} recipes for restore, missing members: {MissingCount}", recipesToRestore.Count, missingMemberIds.Count);
        return new LoadedRecipeBatch(recipesToRestore, missingMemberIds, pendingPdfIds, explicitReadiness, unbackedEmptyClassificationIds);
    }

    public async Task SaveRestoredRecipesAsync(LoadedRecipeBatch batch, SeedResult result, CancellationToken ct)
    {
        logger.LogInformation("Starting save phase for {Count} recipes", batch.RecipesToRestore.Count);
        foreach (var recipe in batch.RecipesToRestore)
        {
            try
            {
                await using var rotationTransaction = await RecipeRotation.LockAsync(db, recipe.Id, ct);
                var existing = await db.Recipes.IgnoreQueryFilters().FirstOrDefaultAsync(r => r.Id == recipe.Id, ct);
                if (existing == null)
                {
                    logger.LogDebug("Adding new recipe: {Id} ({Name})", recipe.Id, recipe.Name ?? "unknown");
                    db.Recipes.Add(recipe);
                    result.RecipesAdded++;
                }
                else
                {
                    logger.LogDebug("Updating existing recipe: {Id} ({Name}) (deleted={IsDeleted})",
                        recipe.Id, recipe.Name ?? "unknown", existing.DeletedAt.HasValue);

                    ApplyUpdatedRecipeFields(existing, recipe, batch);
                    result.RecipesUpdated++;
                }
                await db.SaveChangesAsync(ct);
                if (rotationTransaction is not null) await rotationTransaction.CommitAsync(ct);
            }
            catch (Exception ex)
            {
                logger.LogError(ex, "Error saving recipe {Id}", recipe.Id);
                foreach (var entry in db.ChangeTracker.Entries<Recipe>().Where(e => e.Entity.Id == recipe.Id).ToList())
                    entry.State = EntityState.Detached;
                result.Errors++;
            }
        }

        await db.SaveChangesAsync(ct);
    }

    private async Task<Recipe?> LoadRecipeInfoAsync(
        Guid recipeId,
        HashSet<Guid> pendingPdfIds,
        Dictionary<Guid, bool> explicitReadiness,
        HashSet<Guid> unbackedEmptyClassificationIds,
        CancellationToken ct)
    {
        var info = await recipeStore.ReadInfoAsync(recipeId, ct);
        if (info == null) return null;

        if (info.RotationVersion is < 0 or > 1 ||
            (info.RotationVersion == 1 &&
             (info.RotationSource is not ("Unknown" or "Human" or "AI" or "Dreaming") ||
              (info.RotationHumanOff && info.RotationSource != "Human"))))
            throw new InvalidDataException($"Unsupported or inconsistent rotation metadata for {recipeId}.");

        await using var pdfSource = await recipeStore.ReadSourcePdfAsync(recipeId, ct);
        var pendingPdf = pdfSource is not null && info.IsReady != true;
        if (pendingPdf) pendingPdfIds.Add(recipeId);
        if (info.IsReady is { } ready) explicitReadiness[recipeId] = ready;
        if (info.Id != recipeId || (string.IsNullOrWhiteSpace(info.Name) && !pendingPdf && info.IsReady != false))
            throw new InvalidDataException($"Recipe info for {recipeId} is missing its required current id or name.");

        logger.LogDebug("Loaded recipe.info for {RecipeId}: name={Name}", recipeId, info.Name);
        if (info.RotationVersion == 0
            && string.IsNullOrWhiteSpace(info.CuisineType)
            && (info.MealTypes is null || info.MealTypes.Length == 0)
            && info.IsVegetarian is null)
        {
            unbackedEmptyClassificationIds.Add(recipeId);
        }
        if (!Enum.IsDefined(typeof(RecipeRating), info.Rating))
            info.Rating = RecipeRating.Unknown;

        return new Recipe
        {
            Id = info.Id,
            AddedBy = info.AddedBy,
            Notes = info.Notes,
            Rating = info.Rating,
            Description = info.Description,
            Name = info.Name,
            ImageCount = info.ImageCount,
            FinishedDishIndex = info.FinishedDishImageIndex,
            IsSynthesized = info.IsSynthesized,
            CreatedAt = info.CreatedAt == default ? clock.UtcNow : info.CreatedAt,
            UpdatedAt = clock.UtcNow,
            CuisineType = info.CuisineType,
            MealTypes = info.MealTypes,
            Focuses = info.Focuses,
            IsDiscoverable = info.IsDiscoverable,
            RotationHumanOff = info.RotationVersion == 1 && info.RotationHumanOff,
            RotationSource = info.RotationVersion == 1 ? info.RotationSource : "Unknown",
            CookedSuppressed = info.RotationVersion == 1 && info.CookedSuppressed,
            SupperSuitable = info.RotationVersion == 1 ? info.SupperSuitable : null,
            IsVegetarian = info.IsVegetarian,
            TotalTime = info.TotalTime,
            LastCookedDate = info.LastCookedDate,
            DeletedAt = info.DeletedAt,
            SourceUrl = info.SourceUrl,
            IsReady = info.IsReady ?? !pendingPdf
        };
    }

    private async Task<Recipe?> ApplyRecipeJsonAsync(
        Recipe? recipe,
        Guid recipeId,
        FoodVocabularyAuthority? vocabularyAuthority,
        Dictionary<Guid, bool> explicitReadiness,
        CancellationToken ct)
    {
        var rawJson = await recipeStore.ReadRecipeJsonAsync(recipeId, ct);
        if (rawJson == null) return recipe;

        using var doc = JsonDocument.Parse(rawJson);
        var rootElement = doc.RootElement;

        StructuredRecipeContentStore.RejectRetiredRecipeWrapper(rootElement);

        recipe ??= new Recipe { Id = recipeId, CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };

        logger.LogDebug("Loaded recipe.json for {RecipeId}", recipeId);

        recipe.RawMetadata = rawJson;
        recipe.Servings = RecipeServings.FromMetadata(recipe.RawMetadata);

        if (rootElement.TryGetProperty("ingredients", out var serialized) && serialized.ValueKind == JsonValueKind.String)
            throw new InvalidDataException("Unsupported recipe backup format; serialized ingredients are retired.");

        if (!string.IsNullOrWhiteSpace(recipe.RawMetadata))
        {
            try
            {
                var deterministicOpId = RecipeDeterministicIdentity.DeriveId(
                    recipeId,
                    $"seed-op:{StructuredRecipeContentStore.NormalizeJson(recipe.RawMetadata)}");
                var (derived, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
                    recipeId, recipe.RawMetadata, recipe.SourceUrl, vocabularyAuthority, deterministicOpId, "source");
                if (recipe.Servings is > 0 && derived.Servings is null)
                    derived = derived with { Servings = recipe.Servings };
                recipe.ContentSchemaVersion = derived.ContentSchemaVersion;
                recipe.StructuredContent = JsonSerializer.Serialize(derived, new JsonSerializerOptions(JsonSerializerDefaults.Web));
                recipe.FoodMappingEvidence = evidence;
                recipe.Servings = derived.Servings;
            }
            catch (Exception ex) when (ex is JsonException or InvalidDataException)
            {
                recipe.IsReady = false;
                explicitReadiness[recipeId] = false;
                logger.LogWarning(ex, "Could not derive structured content during restore for {RecipeId}; restored as not ready", recipeId);
            }
        }

        if (rootElement.TryGetProperty("inLanguage", out var langProp) && langProp.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(langProp.GetString()))
            recipe.InLanguage = langProp.GetString()!.Trim().ToLowerInvariant();
        if (rootElement.TryGetProperty("prepTime", out var prepProp) && prepProp.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(prepProp.GetString()))
            recipe.PrepTime = prepProp.GetString()!.Trim();
        if (rootElement.TryGetProperty("cookTime", out var cookProp) && cookProp.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(cookProp.GetString()))
            recipe.CookTime = cookProp.GetString()!.Trim();
        if (string.IsNullOrEmpty(recipe.Name) && rootElement.TryGetProperty("name", out var nameProp))
            recipe.Name = nameProp.GetString();
        if (string.IsNullOrEmpty(recipe.TotalTime) && rootElement.TryGetProperty("totalTime", out var timeProp))
            recipe.TotalTime = timeProp.GetString();
        if (string.IsNullOrEmpty(recipe.SourceUrl))
        {
            if (rootElement.TryGetProperty("isBasedOn", out var basedOnProp) && basedOnProp.ValueKind == JsonValueKind.String)
                recipe.SourceUrl = basedOnProp.GetString();
            else if (rootElement.TryGetProperty("sourceUrl", out var sourceUrlProp) && sourceUrlProp.ValueKind == JsonValueKind.String)
                recipe.SourceUrl = sourceUrlProp.GetString();
        }
        if (string.IsNullOrWhiteSpace(recipe.CuisineType)
            && rootElement.TryGetProperty("recipeCuisine", out var cuisineProp)
            && cuisineProp.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(cuisineProp.GetString()))
            recipe.CuisineType = cuisineProp.GetString()!.Trim();
        if (recipe.IsVegetarian is null
            && rootElement.TryGetProperty("suitableForDiet", out var dietProp)
            && dietProp.ValueKind == JsonValueKind.Array
            && dietProp.EnumerateArray().Any(d => d.ValueKind == JsonValueKind.String
                && d.GetString() is "https://schema.org/VegetarianDiet" or "https://schema.org/VeganDiet"))
            recipe.IsVegetarian = true;
        if (recipe.ImageCount == 0 && rootElement.TryGetProperty("image_count", out var imgProp))
            recipe.ImageCount = imgProp.GetInt32();

        return recipe;
    }

    private void ApplyUpdatedRecipeFields(Recipe existing, Recipe recipe, LoadedRecipeBatch batch)
    {
        existing.Rating = recipe.Rating;
        existing.Notes = recipe.Notes;
        existing.Description = recipe.Description;
        existing.Name = recipe.Name;
        existing.ContentSchemaVersion = recipe.ContentSchemaVersion;
        existing.InLanguage = recipe.InLanguage;
        existing.PrepTime = recipe.PrepTime;
        existing.CookTime = recipe.CookTime;
        existing.TotalTime = recipe.TotalTime;
        existing.RawMetadata = recipe.RawMetadata;
        existing.StructuredContent = recipe.StructuredContent ?? existing.StructuredContent;
        existing.FoodMappingEvidence = recipe.FoodMappingEvidence ?? existing.FoodMappingEvidence;
        existing.Servings = recipe.Servings;
        existing.ImageCount = recipe.ImageCount;
        existing.FinishedDishIndex = recipe.FinishedDishIndex;
        existing.IsSynthesized = recipe.IsSynthesized;
        var preserveExistingClassification =
            batch.UnbackedEmptyClassificationIds.Contains(recipe.Id)
            && (existing.CuisineType is not null
                || existing.MealTypes is { Length: > 0 }
                || existing.Focuses is not null
                || existing.IsVegetarian is not null
                || existing.IsDiscoverable
                || existing.RotationHumanOff
                || !string.Equals(existing.RotationSource, "Unknown", StringComparison.Ordinal)
                || existing.CookedSuppressed
                || existing.SupperSuitable is not null);
        if (!preserveExistingClassification)
        {
            existing.IsDiscoverable = recipe.IsDiscoverable;
            existing.RotationHumanOff = recipe.RotationHumanOff;
            existing.RotationSource = recipe.RotationSource;
            existing.CookedSuppressed = recipe.CookedSuppressed;
            existing.SupperSuitable = recipe.SupperSuitable;
            existing.IsVegetarian = recipe.IsVegetarian;
            existing.CuisineType = recipe.CuisineType;
            existing.MealTypes = recipe.MealTypes;
            existing.Focuses = recipe.Focuses;
        }
        existing.LastCookedDate = recipe.LastCookedDate;
        existing.SourceUrl = recipe.SourceUrl;
        existing.IsReady = batch.ExplicitReadiness.GetValueOrDefault(recipe.Id, !batch.PendingPdfIds.Contains(recipe.Id));
        if (recipe.DeletedAt.HasValue) existing.DeletedAt = recipe.DeletedAt;
        existing.UpdatedAt = clock.UtcNow;
    }
}
