using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.ImportReports;

namespace RecipeApi.Services.Recipes;

public sealed class RecipeShareBundleService
{
    private readonly IClock _clock;
    private readonly RecipeDbContext _db;
    private readonly ImageService _images;
    private readonly IRecipeStore _recipeStore;
    private readonly FoodVocabularyStore? _vocabulary;
    private readonly IWorkflowOrchestrator? _orchestrator;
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
        _orchestrator = orchestrator;
        _logger = logger;
    }

    public async Task<RecipeShareBundleDto> ExportRecipeShareBundle(Guid id)
    {
        // Keep the committed facts and selected media under the same recipe
        // coordination used by publication/delivery. Reads neither resume pending
        // work nor use a potentially older entity already tracked by this context.
        await using var transaction = await _db.Database.BeginTransactionAsync();
        if (transaction is not null)
            await _db.Database.ExecuteSqlAsync($"SELECT id FROM recipes WHERE id = {id} FOR SHARE");
        var recipe = await _db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");
        var content = StructuredRecipeContentStore.Read(recipe);
        var hero = await RecipeMediaService.ReadHeroImageAsync(_images, id)
            ?? throw new InvalidOperationException("Recipe must have a hero image before it can be shared.");
        var originals = await RecipeMediaService.ReadOriginalImagesAsync(_images, id, recipe.ImageCount);

        var result = RecipeShareBundleSerializer.BuildExportBundle(
            recipe,
            content,
            hero,
            originals,
            _clock.UtcNow);
        if (transaction is not null) await transaction.CommitAsync();
        return result;
    }

    public async Task<RecipeDto> ImportRecipeShareBundle(RecipeShareBundleDto bundle, Guid familyMemberId)
    {
        RecipeShareBundleSerializer.ValidateBundle(bundle);
        // Checked before any file is written, so a stale identity leaves nothing behind.
        if (!await _db.FamilyMembers.AnyAsync(member => member.Id == familyMemberId))
            throw new InvalidOperationException("The selected family member no longer exists.");

        var now = _clock.UtcNow;
        var recipeId = bundle.Info.RecipeId ?? Guid.NewGuid();

        if (await _db.Recipes.AnyAsync(r => r.Id == recipeId))
        {
            recipeId = Guid.NewGuid();
        }

        var originals = bundle.Originals ?? [];
        var originalCount = Math.Min(originals.Count, RecipeShareBundleSerializer.MaxOriginalImages);
        var resolvedMealTypes = MealTypeMapping.ResolveWithLegacyCategoryFallback(bundle.Recipe.MealTypes, bundle.Recipe.Category);

        var info = new RecipeInfo
        {
            Id = recipeId,
            Name = bundle.Recipe.Name,
            Description = bundle.Recipe.Description,
            ImageCount = originalCount,
            AddedBy = familyMemberId,
            SourceUrl = bundle.Recipe.SourceUrl,
            CuisineType = bundle.Recipe.CuisineType,
            MealTypes = resolvedMealTypes,
            TotalTime = RecipeShareBundleSerializer.FormatTotalTime(bundle.Recipe.TotalTimeMinutes),
            IsSynthesized = bundle.Recipe.IsSynthesized,
            IsReady = true,
            CreatedAt = now,
            Notes = bundle.Recipe.Notes,
            Rating = (RecipeRating)(bundle.Recipe.Rating ?? 0)
        };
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

        var operation = Guid.NewGuid();
        var rawMetadata = RecipeShareBundleSerializer.BuildImportedRawMetadata(bundle.Recipe);
        var authority = _vocabulary is not null ? await _vocabulary.CaptureAuthorityAsync(null) : null;
        var (content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, rawMetadata, info.SourceUrl, authority, operation, origin: "source");
        if (bundle.Recipe.Servings is > 0 && content.Servings is null)
        {
            content = content with { Servings = bundle.Recipe.Servings };
        }
        var schemaOrgJson = StructuredRecipeContentStore.ToSchemaOrgJson(content, rawMetadata, info.Name, info.Description);

        await _recipeStore.WriteRecipeJsonAsync(recipeId, schemaOrgJson);
        await _recipeStore.WriteInfoAsync(info);

        var webJson = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        var entity = new Recipe
        {
            Id = recipeId,
            Name = info.Name,
            Description = info.Description,
            SourceUrl = info.SourceUrl,
            CuisineType = info.CuisineType,
            MealTypes = info.MealTypes,
            IsVegetarian = info.IsVegetarian,
            TotalTime = info.TotalTime,
            FinishedDishIndex = info.FinishedDishImageIndex,
            ImageCount = info.ImageCount,
            IsSynthesized = info.IsSynthesized,
            IsReady = info.IsReady ?? true,
            AddedBy = info.AddedBy,
            Notes = info.Notes,
            Rating = info.Rating,
            RawMetadata = schemaOrgJson,
            StructuredContent = JsonSerializer.Serialize(content, webJson),
            FoodMappingEvidence = evidence,
            Servings = content.Servings,
            Ingredients = JsonSerializer.Serialize(content.IngredientLines.Select(StructuredRecipeContentStore.Render), webJson),
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.Recipes.Add(entity);
        _db.RecipeSearchDocuments.Add(new RecipeSearchDocument { RecipeId = recipeId });
        await _db.SaveChangesAsync();

        if (_orchestrator is not null &&
            (entity.MealTypes is null || entity.MealTypes.Length == 0))
        {
            try
            {
                await _orchestrator.TriggerAsync("categorize-recipe", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeId.ToString()
                });
            }
            catch (Exception ex)
            {
                _logger?.LogWarning(ex, "Failed to enqueue categorize-recipe for imported share bundle {RecipeId}", recipeId);
            }
        }

        await new SuspectedDuplicateReportService(_clock, _db).FlagSuspectedDuplicateIfNoneAsync(recipeId);
        return await RecipeMapper.MapDetailDtoAsync(_db, entity);
    }
}
