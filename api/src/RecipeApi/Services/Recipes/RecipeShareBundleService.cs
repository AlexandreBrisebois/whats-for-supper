using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.ImportReports;
using RecipeApi.Services.Portability;
using RecipeApi.Utils;

namespace RecipeApi.Services.Recipes;

public sealed class RecipeShareBundleService
{
    private readonly IClock _clock;
    private readonly RecipeDbContext _db;
    private readonly ImageService _images;
    private readonly IRecipeStore _recipeStore;
    private readonly FoodVocabularyStore? _vocabulary;
    private readonly ILogger<RecipeShareBundleService>? _logger;

    public RecipeShareBundleService(
        IClock clock,
        RecipeDbContext db,
        ImageService images,
        IRecipeStore recipeStore)
        : this(clock, db, images, recipeStore, null, null, null)
    {
    }

    public RecipeShareBundleService(
        IClock clock,
        RecipeDbContext db,
        ImageService images,
        IRecipeStore recipeStore,
        FoodVocabularyStore? vocabulary,
        IWorkflowOrchestrator? orchestrator,
        ILogger<RecipeShareBundleService>? logger)
    {
        _clock = clock;
        _db = db;
        _images = images;
        _recipeStore = recipeStore;
        _vocabulary = vocabulary;
        _ = orchestrator;
        _logger = logger;
    }

    public async Task<RecipeShareBundleDto> ExportRecipeShareBundle(Guid id)
    {
        await using var transaction = await _db.Database.BeginTransactionAsync();
        if (transaction is not null)
            await _db.Database.ExecuteSqlAsync($"SELECT id FROM recipes WHERE id = {id} FOR SHARE");
        var recipe = await _db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");
        var content = StructuredRecipeContentStore.Read(recipe);
        var hero = await RecipeMediaService.ReadHeroImageAsync(_images, id);
        var originals = await RecipeMediaService.ReadOriginalImagesAsync(_images, id, recipe.ImageCount);
        var searchDoc = await _db.RecipeSearchDocuments
            .AsNoTracking()
            .SingleOrDefaultAsync(d => d.RecipeId == id && d.IndexStatus == "ready");

        var categoryKeys = (content?.IngredientLines ?? [])
            .Select(line => IngredientNormalizer.Normalize(line.Shopping.Name))
            .Where(key => !string.IsNullOrWhiteSpace(key))
            .Distinct(StringComparer.OrdinalIgnoreCase)
            .ToList();
        var categories = categoryKeys.Count > 0
            ? await _db.IngredientCategories
                .AsNoTracking()
                .Where(c => categoryKeys.Contains(c.NormalizedKey))
                .OrderBy(c => c.NormalizedKey)
                .ToListAsync()
            : [];

        var result = RecipeShareBundleSerializer.BuildExportBundle(
            recipe,
            content,
            hero,
            originals,
            searchDoc,
            categories,
            _clock.UtcNow);
        if (transaction is not null) await transaction.CommitAsync();
        return result;
    }

    public async Task<RecipeDto> ImportRecipeShareBundle(RecipeShareBundleDto bundle, Guid familyMemberId)
    {
        PortableRecipeEnvelopeReader.ValidateShareBundle(bundle);
        if (!await _db.FamilyMembers.AnyAsync(member => member.Id == familyMemberId))
            throw new InvalidOperationException("The selected family member no longer exists.");

        var now = _clock.UtcNow;
        var recipeId = bundle.Info.RecipeId ?? Guid.NewGuid();

        if (await _db.Recipes.IgnoreQueryFilters().AnyAsync(r => r.Id == recipeId))
        {
            recipeId = Guid.NewGuid();
        }

        var originals = bundle.Originals ?? [];
        var originalCount = Math.Min(originals.Count, RecipeShareBundleSerializer.MaxOriginalImages);
        var resolvedMealTypes = MealTypeMapping.ResolveWithLegacyCategoryFallback(bundle.Recipe.MealTypes, bundle.Recipe.Category);
        var resolvedFinishedDishIndex = bundle.Recipe.FinishedDishIndex is >= 0 && bundle.Recipe.FinishedDishIndex < originalCount
            ? bundle.Recipe.FinishedDishIndex.Value
            : -1;
        var resolvedTotalTime = !string.IsNullOrWhiteSpace(bundle.Recipe.TotalTime)
            ? bundle.Recipe.TotalTime.Trim()
            : RecipeShareBundleSerializer.FormatTotalTime(bundle.Recipe.TotalTimeMinutes);

        if (bundle.Hero is not null)
        {
            using var heroStream = new MemoryStream(Convert.FromBase64String(bundle.Hero.Base64));
            await _recipeStore.SaveHeroImageAsync(recipeId, heroStream);
        }
        for (var index = 0; index < originalCount; index++)
        {
            var original = originals[index];
            using var origStream = new MemoryStream(Convert.FromBase64String(original.Base64));
            await _recipeStore.SaveOriginalImageAsync(recipeId, index, original.MimeType, origStream);
        }

        var authority = _vocabulary is not null ? await _vocabulary.CaptureAuthorityAsync(null) : null;
        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var entity = new Recipe
        {
            Id = recipeId,
            Name = bundle.Recipe.Name,
            Description = bundle.Recipe.Description,
            SourceUrl = bundle.Recipe.SourceUrl,
            CuisineType = bundle.Recipe.CuisineType,
            MealTypes = resolvedMealTypes,
            IsVegetarian = bundle.Recipe.IsVegetarian,
            SupperSuitable = bundle.Recipe.SupperSuitable,
            InLanguage = bundle.Recipe.InLanguage,
            PrepTime = bundle.Recipe.PrepTime,
            CookTime = bundle.Recipe.CookTime,
            TotalTime = resolvedTotalTime,
            FinishedDishIndex = resolvedFinishedDishIndex,
            HeroSource = bundle.Hero is not null ? "ai" : "none",
            ImageCount = originalCount,
            IsSynthesized = bundle.Recipe.IsSynthesized,
            IsReady = true,
            AddedBy = familyMemberId,
            Notes = bundle.Recipe.Notes,
            Rating = (RecipeRating)(bundle.Recipe.Rating ?? 0),
            CreatedAt = now,
            UpdatedAt = now
        };

        PortableRecipeEnvelopeReader.HydrateRecipeFromBoundary1Json(
            entity,
            bundle.RecipeJson!,
            authority,
            bundle.Recipe.Servings,
            webJson,
            requireStrictBoundary1: true);

        if (entity.SupperSuitable is null && resolvedMealTypes is { Length: > 0 })
            entity.SupperSuitable = RecipeRotation.Suitable(entity);

        var info = new RecipeInfo
        {
            Id = recipeId,
            Name = entity.Name,
            Description = entity.Description,
            ImageCount = originalCount,
            FinishedDishImageIndex = resolvedFinishedDishIndex,
            HeroSource = entity.HeroSource,
            AddedBy = familyMemberId,
            SourceUrl = entity.SourceUrl,
            CuisineType = entity.CuisineType,
            MealTypes = entity.MealTypes,
            SupperSuitable = entity.SupperSuitable,
            IsVegetarian = entity.IsVegetarian,
            Language = entity.InLanguage,
            TotalTime = entity.TotalTime,
            IsSynthesized = entity.IsSynthesized,
            IsReady = true,
            CreatedAt = now,
            Notes = entity.Notes,
            Rating = entity.Rating
        };

        await _recipeStore.WriteRecipeJsonAsync(recipeId, entity.RawMetadata!);
        await _recipeStore.WriteInfoAsync(info);

        var (searchDoc, _) = PortableRecipeEnvelopeReader.HydrateSearchDocument(
            entity,
            existing: null,
            bundle.SearchIndex,
            recomputeEmbeddings: false,
            GeminiEmbeddingProvider.ResolveModelId(),
            new RecipeSearchDocumentBuilder(),
            now);

        _db.Recipes.Add(entity);
        _db.RecipeSearchDocuments.Add(searchDoc);

        if (bundle.IngredientCategories is { Count: > 0 })
        {
            var incomingKeys = bundle.IngredientCategories
                .Select(c => IngredientNormalizer.Normalize(c.NormalizedKey))
                .Where(k => !string.IsNullOrWhiteSpace(k))
                .Distinct(StringComparer.OrdinalIgnoreCase)
                .ToList();
            if (incomingKeys.Count > 0)
            {
                var existingKeys = await _db.IngredientCategories
                    .AsNoTracking()
                    .Where(c => incomingKeys.Contains(c.NormalizedKey))
                    .Select(c => c.NormalizedKey)
                    .ToHashSetAsync(StringComparer.OrdinalIgnoreCase);

                foreach (var cat in bundle.IngredientCategories)
                {
                    var key = IngredientNormalizer.Normalize(cat.NormalizedKey);
                    if (string.IsNullOrWhiteSpace(key) || !existingKeys.Add(key))
                        continue;

                    _db.IngredientCategories.Add(new IngredientCategory
                    {
                        NormalizedKey = key,
                        GrocerySection = cat.GrocerySection,
                        Confidence = cat.Confidence,
                        Source = "manual",
                        CreatedAt = now
                    });
                }
            }
        }

        await _db.SaveChangesAsync();
        _logger?.LogInformation("Imported wfs-share 2.0 recipe {RecipeId} with zero AI calls.", recipeId);

        await new SuspectedDuplicateReportService(_clock, _db).FlagSuspectedDuplicateIfNoneAsync(recipeId);
        return await RecipeMapper.MapDetailDtoAsync(_db, entity);
    }
}
