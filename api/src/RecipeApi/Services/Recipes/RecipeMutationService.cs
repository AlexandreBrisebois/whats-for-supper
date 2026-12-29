using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed class RecipeMutationService(
    IClock clock,
    RecipeDbContext db,
    IValidationService validation,
    ImageService images,
    IRecipeStore recipeStore,
    IWorkflowOrchestrator orchestrator,
    ILogger<RecipeMutationService> logger,
    SupperProjectionInvalidation projectionInvalidation,
    ISupperProjectionPublisher projectionPublisher,
    AgentSuggestionService agentSuggestions,
    IScheduleEventPublisher? publisher = null,
    StructuredRecipeContentStore? structuredEditor = null)
{
    public async Task<RecipeDetailResponseDto> UpdateRecipe(Guid id, UpdateRecipeDto dto)
    {
        if (dto.HasServings && (dto.Servings is null || dto.Servings <= 0))
            throw new ArgumentException("Servings must be a whole number from 1 to 2147483647.");
        if (structuredEditor is not null && (dto.HasStructuredContent ||
            dto.HasServings && dto.Ingredients is null && dto.RecipeInstructions is null))
        {
            var baseline = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id)
                ?? throw new KeyNotFoundException($"Recipe {id} not found.");
            if (baseline.StructuredContent is not null)
            {
                var result = await structuredEditor.EditAsync(id,
                    StructuredRecipeContentStore.InspectSourceRevision(baseline), Guid.NewGuid(), dto);
                var saved = await db.Recipes.SingleAsync(x => x.Id == id);
                if (dto.IsVegetarian.HasValue && saved.IsVegetarian != dto.IsVegetarian.Value)
                {
                    saved.IsVegetarian = dto.IsVegetarian.Value;
                    await db.SaveChangesAsync();
                }
                if (dto.HasServings || dto.IngredientLines.ValueKind != JsonValueKind.Undefined)
                    await projectionPublisher.PublishAsync(await projectionInvalidation.AffectedWeeksAsync(id));
                var recipeDto = await RecipeMapper.MapDetailDtoAsync(db, saved);
                await ResolveExistingHeroSourceAsync(recipeDto);
                var response = new RecipeDetailResponseDto
                {
                    UpdatedAt = saved.UpdatedAt,
                    Recipe = recipeDto,
                    CreatedIds = result.CreatedIds
                };
                await TriggerSearchIndexAsync(saved);
                await SynchronizeDetailMetadata(id, dto, saved);
                return response;
            }
        }
        await using var rotationTransaction = await RecipeRotation.LockAsync(db, id, lockSupperInputs: true);
        var recipe = await db.Recipes.FindAsync(id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");

        RecipeContentInput.Validate(dto);
        if (dto.HasStructuredContent || dto.Ingredients is not null || dto.RecipeInstructions is not null
            || recipe.StructuredContent is not null && dto.HasServings)
            throw new RecipeContentConflictException(StructuredRecipeContentStore.InspectContentRevision(recipe), upgradeRequired: true);

        if (dto.HasServings) recipe.Servings = dto.Servings;
        ApplyEditableDetailFields(recipe, dto, validation);
        var focusesChanged = dto.Focuses is not null;
        var searchRelevantChanged = dto.Name is not null ||
            dto.Description is not null ||
            dto.Notes is not null ||
            dto.HasTotalTime ||
            dto.Rating.HasValue ||
            dto.IsDiscoverable.HasValue ||
            dto.IsVegetarian.HasValue ||
            dto.CuisineType is not null ||
            dto.MealTypes is not null;

        recipe.UpdatedAt = clock.UtcNow;
        if (searchRelevantChanged)
        {
            var sidecar = await db.RecipeSearchDocuments.FindAsync(id);
            if (sidecar is null)
            {
                db.RecipeSearchDocuments.Add(new RecipeSearchDocument
                {
                    RecipeId = id,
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
                sidecar.IndexStatus = "pending";
                sidecar.EmbeddingStatus = "pending";
                sidecar.EmbeddingFingerprint = null;
            }
        }
        else if (focusesChanged)
        {
            var sidecar = await db.RecipeSearchDocuments.FindAsync(id);
            if (sidecar is not null)
            {
                var content = new RecipeSearchDocumentBuilder().Build(recipe);
                sidecar.SearchMetadata = content.SearchMetadata;
            }
        }
        await db.SaveChangesAsync();
        var affectedWeeks = dto.HasServings
            ? await projectionInvalidation.EnlistRecipeAsync(id, CancellationToken.None) : [];

        if (rotationTransaction is not null)
        {
            await rotationTransaction.CommitAsync();
            await rotationTransaction.DisposeAsync();
        }

        if (dto.HasServings)
            await projectionPublisher.PublishAsync(affectedWeeks);

        if (searchRelevantChanged)
            await TriggerSearchIndexAsync(recipe);

        await SynchronizeDetailMetadata(id, dto, recipe);

        var updatedDto = await RecipeMapper.MapDetailDtoAsync(db, recipe);
        await ResolveExistingHeroSourceAsync(updatedDto);
        return new RecipeDetailResponseDto
        {
            UpdatedAt = recipe.UpdatedAt,
            Recipe = updatedDto
        };
    }

    internal static void ApplyEditableDetailFields(Recipe recipe, UpdateRecipeDto dto, IValidationService validation)
    {
        if (dto.Rating.HasValue) validation.ValidateRating(dto.Rating.Value);
        var suitable = dto.MealTypes is null ? RecipeRotation.Suitable(recipe) :
            dto.MealTypes.Length == 0 || dto.MealTypes.Contains("Supper");
        if (dto.IsDiscoverable == true && !suitable)
            throw new ArgumentException("Choose Supper in this recipe's meal types before turning on Ask the Family.");

        if (dto.Name is not null)
            recipe.Name = dto.Name;

        if (dto.Description is not null)
            recipe.Description = dto.Description;

        if (dto.Rating.HasValue)
        {
            recipe.Rating = (RecipeRating)dto.Rating.Value;
        }

        if (dto.Notes is not null)
            recipe.Notes = dto.Notes;

        if (dto.HasTotalTime)
            recipe.TotalTime = string.IsNullOrWhiteSpace(dto.TotalTime) ? null : dto.TotalTime.Trim();

        if (dto.IsDiscoverable.HasValue)
        {
            recipe.IsDiscoverable = dto.IsDiscoverable.Value;
            recipe.RotationHumanOff = !dto.IsDiscoverable.Value;
            recipe.RotationSource = "Human";
            if (dto.IsDiscoverable.Value) recipe.CookedSuppressed = false;
        }

        if (dto.CuisineType is not null)
            recipe.CuisineType = string.IsNullOrWhiteSpace(dto.CuisineType) ? null : dto.CuisineType.Trim();

        if (dto.MealTypes is not null)
        {
            recipe.MealTypes = dto.MealTypes;
            recipe.SupperSuitable = suitable;
            if (!suitable) recipe.IsDiscoverable = false;
        }

        if (dto.IsVegetarian.HasValue)
            recipe.IsVegetarian = dto.IsVegetarian.Value;

        if (dto.Focuses is not null)
        {
            foreach (var focus in dto.Focuses)
            {
                if (!RecipeFocusClassifier.IsBuiltInFocus(focus))
                    throw new ArgumentException($"Unknown focus identifier: '{focus}'.");
            }
            recipe.Focuses = RecipeFocusClassifier.NormalizeFocuses(dto.Focuses, recipe.IsVegetarian);
        }
        else if (dto.IsVegetarian == true && recipe.Focuses is not null)
        {
            recipe.Focuses = RecipeFocusClassifier.NormalizeFocuses(recipe.Focuses, isVegetarian: true);
        }
    }

    private async Task SynchronizeDetailMetadata(Guid id, UpdateRecipeDto dto, Recipe recipe)
    {
        await using var metadataTransaction = await RecipeRotation.LockAsync(db, id);
        await images.UpdateRecipeInfo(
            id,
            dto.Notes is not null ? recipe.Notes : null,
            dto.Rating.HasValue ? recipe.Rating : null,
            dto.Name is not null ? recipe.Name : null,
            dto.Description is not null ? recipe.Description : null,
            null,
            hasTotalTime: dto.HasTotalTime,
            totalTime: recipe.TotalTime);

        if (dto.IsDiscoverable.HasValue || dto.MealTypes is not null || dto.CuisineType is not null || dto.IsVegetarian.HasValue || dto.Focuses is not null)
        {
            var info = await recipeStore.ReadInfoAsync(id) ?? new RecipeInfo { Id = id };
            info.IsDiscoverable = recipe.IsDiscoverable;
            info.RotationVersion = 1;
            info.RotationHumanOff = recipe.RotationHumanOff;
            info.RotationSource = recipe.RotationSource;
            info.CookedSuppressed = recipe.CookedSuppressed;
            info.SupperSuitable = recipe.SupperSuitable;
            info.MealTypes = recipe.MealTypes;
            info.Focuses = recipe.Focuses;
            info.CuisineType = recipe.CuisineType;
            info.IsVegetarian = recipe.IsVegetarian;
            await recipeStore.WriteInfoAsync(info);
        }
        if (recipe.StructuredContent is not null && StructuredRecipeContentStore.Read(recipe) is { } structuredContent)
        {
            var existingDiskJson = await recipeStore.ReadRecipeJsonAsync(id) ?? recipe.RawMetadata;
            var schemaOrgJson = SchemaOrgRecipeDocumentWriter.Write(
                structuredContent,
                existingDiskJson,
                recipe.Name,
                recipe.Description,
                syncTotalTime: dto.HasTotalTime,
                totalTime: recipe.TotalTime,
                recipeId: id,
                inLanguage: recipe.InLanguage,
                prepTime: recipe.PrepTime,
                cookTime: recipe.CookTime,
                isBasedOn: recipe.SourceUrl,
                recipeCuisine: recipe.CuisineType,
                isVegetarian: recipe.IsVegetarian);
            await recipeStore.WriteRecipeJsonAsync(id, schemaOrgJson);
        }

        if (metadataTransaction is not null) await metadataTransaction.CommitAsync();
        var clearedHides = 0;
        if (dto.IsDiscoverable == true)
            clearedHides = await agentSuggestions.ClearActiveHidesForRecipeAsync(id);
        if (publisher is not null && (dto.IsDiscoverable.HasValue || dto.MealTypes is not null || clearedHides > 0))
            await publisher.PublishAllSuggestionsInvalidatedAsync();
    }

    private async Task ResolveExistingHeroSourceAsync(RecipeDto dto)
    {
        if (dto.HeroSource == "none" && await recipeStore.HasHeroImageAsync(dto.Id))
            dto.HeroSource = "ai";
    }

    private async Task TriggerSearchIndexAsync(Recipe recipe)
    {
        try
        {
            await orchestrator.TriggerAsync("index-recipe-search", new Dictionary<string, string>
            {
                ["recipeId"] = recipe.Id.ToString(),
                ["fingerprint"] = SearchFingerprintService.ComputeSourceFingerprint(recipe)
            });
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to trigger search index for updated recipe {RecipeId}", recipe.Id);
        }
    }
}
