using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed class ManualRecipeCreationService(
    IClock clock,
    RecipeDbContext db,
    IRecipeStore recipeStore,
    IValidationService validation,
    FoodVocabularyStore vocabulary,
    IRecipeSearchDocumentBuilder searchBuilder,
    ILogger<ManualRecipeCreationService> logger)
{
    private static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    public async Task<RecipeDetailResponseDto> CreateManualRecipeAsync(
        Guid familyMemberId,
        CreateManualRecipeDto dto,
        CancellationToken ct = default)
    {
        if (!await db.FamilyMembers.AnyAsync(m => m.Id == familyMemberId, ct))
            throw new KeyNotFoundException($"Family member with ID {familyMemberId} not found. Your session may be stale.");

        if (string.IsNullOrWhiteSpace(dto.Name))
            throw new ArgumentException("Recipe name is required.");

        if (dto.Servings is <= 0)
            throw new ArgumentException("Servings must be a whole number from 1 to 2147483647.");

        if (dto.Rating.HasValue)
            validation.ValidateRating(dto.Rating.Value);

        var recipeId = Guid.NewGuid();
        var now = clock.UtcNow;
        var name = dto.Name.Trim();
        var description = string.IsNullOrWhiteSpace(dto.Description) ? null : dto.Description.Trim();
        var totalTime = string.IsNullOrWhiteSpace(dto.TotalTime) ? null : dto.TotalTime.Trim();
        var cuisineType = string.IsNullOrWhiteSpace(dto.CuisineType) ? null : dto.CuisineType.Trim();
        var notes = string.IsNullOrWhiteSpace(dto.Notes) ? null : dto.Notes.Trim();
        var sourceUrl = string.IsNullOrWhiteSpace(dto.SourceUrl) ? null : dto.SourceUrl.Trim();
        var mealTypes = dto.MealTypes;
        var supperSuitable = mealTypes is null
            ? (bool?)null
            : mealTypes.Length == 0 || mealTypes.Contains("Supper");

        var rawIngredients = (dto.Ingredients ?? [])
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToArray();
        var rawSteps = (dto.Steps ?? [])
            .Where(s => !string.IsNullOrWhiteSpace(s))
            .Select(s => s.Trim())
            .ToArray();

        var lines = rawIngredients.Select((text, index) =>
            StructuredRecipeContentStore.ParseTolerantIngredientLine(
                text,
                sourceRef: null,
                origin: "human",
                protectedFields: StructuredRecipeContentStore.ProtectedFacts,
                supplyNameHint: null,
                newId: () => RecipeDeterministicIdentity.DeriveId(recipeId, $"manual-ing-{index}")))
            .ToArray();

        var sections = rawSteps.Length > 0
            ? new[]
            {
                new RecipeInstructionSectionDto(
                    RecipeDeterministicIdentity.DeriveId(recipeId, "manual-sec-0"),
                    "Instructions",
                    rawSteps.Select((text, index) =>
                    {
                        var stepId = RecipeDeterministicIdentity.DeriveId(recipeId, $"manual-step-{index}");
                        var textRevision = RecipeDeterministicIdentity.DeriveStepTextRevision(recipeId, $"manual-step-{index}", text);
                        return new RecipeInstructionStepDto(stepId, text, textRevision, []);
                    }).ToArray())
            }
            : Array.Empty<RecipeInstructionSectionDto>();

        var sourceRevision = "manual-v1";
        var contentRevision = RecipeDeterministicIdentity.DeriveSeedRevision(
            recipeId,
            StructuredRecipeFormatting.Hash(new { name, dto.Servings, lines, sections }));
        var content = new StructuredRecipeContent(3, contentRevision, sourceRevision, dto.Servings, lines, sections);
        string? evidence = null;

        var authority = await vocabulary.CaptureAuthorityAsync(null, ct);
        if (authority.ActiveRef is not null)
        {
            var prepared = FoodMappingQualification.Prepare(
                new StructuredRecipeExport(recipeId, content, null),
                authority,
                RecipeDeterministicIdentity.DeriveId(recipeId, "manual-create"));
            content = prepared.Export.Content;
            evidence = prepared.Evidence;
        }

        var rawMetadata = SchemaOrgRecipeDocumentWriter.Write(
            content,
            existingRawMetadata: null,
            name: name,
            description: description,
            sourceName: null,
            syncTotalTime: !string.IsNullOrWhiteSpace(totalTime),
            totalTime: totalTime,
            recipeId: recipeId,
            inLanguage: null,
            prepTime: null,
            cookTime: null,
            isBasedOn: sourceUrl,
            recipeCuisine: cuisineType,
            isVegetarian: dto.IsVegetarian,
            defaultUnnamedSingleSection: true);

        var rating = (RecipeRating)(dto.Rating ?? 0);
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = name,
            Description = description,
            TotalTime = totalTime,
            CuisineType = cuisineType,
            MealTypes = mealTypes,
            SupperSuitable = supperSuitable,
            IsVegetarian = dto.IsVegetarian,
            Rating = rating,
            Notes = notes,
            SourceUrl = sourceUrl,
            Servings = dto.Servings,
            AddedBy = familyMemberId,
            FinishedDishIndex = -1,
            HeroSource = "none",
            ImageCount = 0,
            IsSynthesized = false,
            IsReady = true,
            IsDiscoverable = false,
            ContentSchemaVersion = content.ContentSchemaVersion,
            StructuredContent = JsonSerializer.Serialize(content, WebJson),
            FoodMappingEvidence = evidence,
            RawMetadata = rawMetadata,
            CreatedAt = now,
            UpdatedAt = now
        };

        var info = new RecipeInfo
        {
            Id = recipeId,
            Name = name,
            Description = description,
            TotalTime = totalTime,
            CuisineType = cuisineType,
            MealTypes = mealTypes,
            SupperSuitable = supperSuitable,
            IsVegetarian = dto.IsVegetarian,
            Rating = rating,
            Notes = notes,
            SourceUrl = sourceUrl,
            AddedBy = familyMemberId,
            FinishedDishImageIndex = -1,
            HeroSource = "none",
            ImageCount = 0,
            IsSynthesized = false,
            IsReady = true,
            IsDiscoverable = false,
            CreatedAt = now
        };

        await recipeStore.WriteRecipeJsonAsync(recipeId, rawMetadata, ct);
        await recipeStore.WriteInfoAsync(info, ct);

        var searchContent = searchBuilder.Build(recipe);
        var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, searchContent);
        db.Recipes.Add(recipe);
        db.RecipeSearchDocuments.Add(new RecipeSearchDocument
        {
            RecipeId = recipeId,
            DocumentText = searchContent.DocumentText,
            SearchMetadata = searchContent.SearchMetadata,
            IndexStatus = "ready",
            EmbeddingStatus = "pending",
            EmbeddingModel = GeminiEmbeddingProvider.ResolveModelId(),
            SourceFingerprint = sourceFingerprint,
            LastIndexedAt = now,
            SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion
        });

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Created manual recipe {RecipeId} with zero AI calls.", recipeId);

        return new RecipeDetailResponseDto
        {
            UpdatedAt = now,
            Recipe = await RecipeMapper.MapDetailDtoAsync(db, recipe)
        };
    }
}
