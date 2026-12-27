using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Portability;

public static class PortableRecipeEnvelopeBuilder
{
    public static RecipeInfo BuildScrubbedInfo(Recipe recipe, bool includeNotes)
    {
        var resetHumanOff = recipe.RotationHumanOff;
        var rotationSource = resetHumanOff || recipe.RotationSource == "Human"
            ? "Unknown"
            : recipe.RotationSource;
        var isDiscoverable = (resetHumanOff || recipe.CookedSuppressed) && recipe.SupperSuitable != false
            ? true
            : recipe.IsDiscoverable;

        return new RecipeInfo
        {
            Id = recipe.Id,
            Name = recipe.Name,
            Description = recipe.Description,
            ImageCount = recipe.ImageCount,
            FinishedDishImageIndex = recipe.FinishedDishIndex,
            HeroSource = recipe.HeroSource,
            IsSynthesized = recipe.IsSynthesized,
            AddedBy = null,
            Notes = includeNotes ? recipe.Notes : null,
            Rating = RecipeRating.Unknown,
            CreatedAt = recipe.CreatedAt,
            CuisineType = recipe.CuisineType,
            MealTypes = recipe.MealTypes,
            Focuses = recipe.Focuses,
            IsDiscoverable = isDiscoverable,
            RotationVersion = 1,
            RotationHumanOff = false,
            RotationSource = rotationSource,
            CookedSuppressed = false,
            SupperSuitable = recipe.SupperSuitable,
            IsReady = true,
            IsVegetarian = recipe.IsVegetarian,
            TotalTime = recipe.TotalTime,
            Language = recipe.InLanguage,
            LastCookedDate = null,
            DeletedAt = null,
            SourceUrl = recipe.SourceUrl
        };
    }

    public static string BuildStrictBoundary1RecipeJson(
        Recipe recipe,
        StructuredRecipeContent? content = null,
        bool defaultUnnamedSingleSection = false)
    {
        var cleanedRaw = string.IsNullOrWhiteSpace(recipe.RawMetadata) ? null : recipe.RawMetadata;

        var effectiveContent = content ?? StructuredRecipeContentStore.Read(recipe);
        if (effectiveContent is null && !string.IsNullOrWhiteSpace(cleanedRaw))
        {
            var overrideLines = RecipeMapper.GetUnscaledIngredientLines(recipe);
            var (derived, _) = StructuredRecipeContentStore.FromSchemaOrg(
                recipe.Id,
                cleanedRaw,
                recipe.SourceUrl,
                authority: null,
                operationId: RecipeDeterministicIdentity.DeriveId(recipe.Id, "export-derive"),
                origin: "source",
                explicitServings: recipe.Servings,
                overrideIngredientTexts: overrideLines.Count > 0 ? overrideLines : null);
            effectiveContent = derived;
        }

        if (effectiveContent is null)
        {
            var ingredientTexts = RecipeMapper.GetUnscaledIngredientLines(recipe);
            var lines = ingredientTexts.Select((text, index) => new RecipeIngredientLineDto
            {
                Id = RecipeDeterministicIdentity.DeriveId(recipe.Id, $"supply-{index + 1:00}"),
                Description = text,
                Amount = null,
                AmountText = null,
                Unit = null,
                Scaling = "proportional",
                Package = null,
                Shopping = new RecipeShoppingAssociationDto(text, null, null),
                Provenance = new RecipeIngredientProvenanceDto("source", null, [])
            }).ToArray();
            effectiveContent = new StructuredRecipeContent(
                3,
                "export-empty",
                "export-empty",
                recipe.Servings,
                lines,
                []);
        }

        if (recipe.Servings is > 0 && effectiveContent.Servings is null)
            effectiveContent = effectiveContent with { Servings = recipe.Servings };

        var json = SchemaOrgRecipeDocumentWriter.Write(
            effectiveContent,
            cleanedRaw,
            recipe.Name,
            recipe.Description,
            sourceName: null,
            syncTotalTime: !string.IsNullOrWhiteSpace(recipe.TotalTime),
            totalTime: recipe.TotalTime,
            recipeId: recipe.Id,
            inLanguage: recipe.InLanguage,
            prepTime: recipe.PrepTime,
            cookTime: recipe.CookTime,
            isBasedOn: recipe.SourceUrl,
            recipeCuisine: recipe.CuisineType,
            isVegetarian: recipe.IsVegetarian,
            defaultUnnamedSingleSection: defaultUnnamedSingleSection);

        SchemaOrgRecipeDocumentReader.ParseStrict(json);
        return json;
    }

    public static PortableSearchSidecarDto BuildSearchSidecarDto(
        Recipe recipe,
        RecipeInfo scrubbedInfo,
        RecipeSearchDocument doc,
        IRecipeSearchDocumentBuilder searchBuilder)
    {
        var scrubbedProjection = new Recipe
        {
            Id = recipe.Id,
            Name = scrubbedInfo.Name,
            Description = scrubbedInfo.Description,
            StructuredContent = recipe.StructuredContent,
            RawMetadata = recipe.RawMetadata,
            Notes = scrubbedInfo.Notes,
            CuisineType = scrubbedInfo.CuisineType,
            MealTypes = scrubbedInfo.MealTypes,
            Focuses = scrubbedInfo.Focuses,
            IsVegetarian = scrubbedInfo.IsVegetarian,
            TotalTime = scrubbedInfo.TotalTime
        };

        var content = searchBuilder.Build(scrubbedProjection);
        var sourceFingerprint = SearchFingerprintService.ComputeSourceFingerprint(scrubbedProjection, content);

        float[]? embedding = null;
        var canReuse = doc.EmbeddingStatus == "ready"
            && doc.SourceFingerprint == sourceFingerprint
            && doc.EmbeddingFingerprint == sourceFingerprint
            && !string.IsNullOrWhiteSpace(doc.EmbeddingJson);

        if (canReuse)
        {
            embedding = JsonSerializer.Deserialize<float[]>(doc.EmbeddingJson!);
            if (embedding is not { Length: > 0 })
            {
                canReuse = false;
                embedding = null;
            }
        }

        return new PortableSearchSidecarDto
        {
            SchemaVersion = content.SchemaVersion,
            DocumentText = content.DocumentText,
            SearchMetadata = content.SearchMetadata,
            EmbeddingModel = string.IsNullOrWhiteSpace(doc.EmbeddingModel) ? null : doc.EmbeddingModel,
            EmbeddingVersion = doc.EmbeddingVersion,
            EmbeddingStatus = canReuse ? "ready" : "pending",
            EmbeddingFingerprint = canReuse ? sourceFingerprint : null,
            SourceFingerprint = sourceFingerprint,
            Embedding = canReuse ? embedding : null
        };
    }

    public static string BuildSearchSidecarJson(
        Guid recipeId,
        PortableSearchSidecarDto sidecar,
        DateTimeOffset exportedAtUtc)
    {
        var sidecarDict = new Dictionary<string, object?>
        {
            ["schemaVersion"] = sidecar.SchemaVersion,
            ["recipeId"] = recipeId.ToString(),
            ["documentText"] = sidecar.DocumentText,
            ["searchMetadata"] = JsonSerializer.Deserialize<JsonElement>(sidecar.SearchMetadata),
            ["embeddingModel"] = sidecar.EmbeddingModel,
            ["embeddingVersion"] = sidecar.EmbeddingVersion,
            ["embeddingStatus"] = sidecar.EmbeddingStatus,
            ["embeddingFingerprint"] = sidecar.EmbeddingFingerprint,
            ["sourceFingerprint"] = sidecar.SourceFingerprint,
            ["exportedAt"] = exportedAtUtc.ToString("O"),
            ["embedding"] = sidecar.Embedding
        };

        return JsonSerializer.Serialize(sidecarDict, JsonDefaults.CamelCase);
    }

    public static RecipeShareBundleDto BuildShareBundle(
        Recipe recipe,
        StructuredRecipeContent? content,
        SharedImageDto? hero,
        List<SharedImageDto> originals,
        RecipeSearchDocument? searchDoc,
        IReadOnlyList<IngredientCategory> categories,
        IRecipeSearchDocumentBuilder searchBuilder,
        DateTimeOffset exportedAtUtc)
    {
        var cappedOriginals = originals.Take(RecipeShareBundleSerializer.MaxOriginalImages).ToList();
        var strictRecipeJson = BuildStrictBoundary1RecipeJson(recipe, content, defaultUnnamedSingleSection: true);
        var parsedDoc = SchemaOrgRecipeDocumentReader.ParseStrict(strictRecipeJson);
        var scrubbedInfo = BuildScrubbedInfo(recipe, includeNotes: false);
        var sidecar = searchDoc is not null
            ? BuildSearchSidecarDto(recipe, scrubbedInfo, searchDoc, searchBuilder)
            : null;

        var ingredients = content is not null
            ? content.IngredientLines.Select(StructuredRecipeContentStore.Render).ToList()
            : parsedDoc.RecipeIngredient.ToList();

        var instructions = content is not null && content.InstructionSections.Count > 0
            ? content.InstructionSections.Select(section => new HowToSectionDto
            {
                Name = string.IsNullOrWhiteSpace(section.Name) && content.InstructionSections.Count == 1 ? "Instructions" : section.Name,
                ItemListElement = section.Steps.Select(step => new HowToStepDto { Text = step.Text }).ToList()
            }).ToList()
            : parsedDoc.RecipeInstructions.Select(section => new HowToSectionDto
            {
                Name = section.Name,
                ItemListElement = section.ItemListElement.Select(step => new HowToStepDto { Text = step.Text }).ToList()
            }).ToList();

        var resolvedTotalTime = recipe.TotalTime ?? parsedDoc.TotalTime;
        var resolvedFinishedDishIndex = recipe.FinishedDishIndex >= 0 && recipe.FinishedDishIndex < cappedOriginals.Count
            ? recipe.FinishedDishIndex
            : -1;

        return new RecipeShareBundleDto
        {
            Version = RecipeShareBundleSerializer.RecipeShareBundleVersion,
            Recipe = new ImportedRecipeDto
            {
                Name = recipe.Name ?? parsedDoc.Name,
                Description = recipe.Description ?? parsedDoc.Description,
                Ingredients = ingredients,
                Instructions = instructions,
                TotalTimeMinutes = RecipeShareBundleSerializer.ParseTotalTimeMinutes(resolvedTotalTime),
                Servings = recipe.Servings,
                SourceUrl = recipe.SourceUrl ?? parsedDoc.IsBasedOn,
                SourceName = parsedDoc.Publisher?.Name,
                InLanguage = parsedDoc.InLanguage,
                PrepTime = parsedDoc.PrepTime,
                CookTime = parsedDoc.CookTime,
                TotalTime = resolvedTotalTime,
                IsVegetarian = recipe.IsVegetarian,
                SupperSuitable = recipe.SupperSuitable,
                FinishedDishIndex = resolvedFinishedDishIndex,
                CuisineType = recipe.CuisineType ?? parsedDoc.RecipeCuisine,
                MealTypes = recipe.MealTypes,
                IsSynthesized = recipe.IsSynthesized,
                Notes = null,
                Rating = null
            },
            RecipeJson = strictRecipeJson,
            SearchIndex = sidecar,
            IngredientCategories = categories.Select(c => new PortableIngredientCategoryDto
            {
                NormalizedKey = c.NormalizedKey,
                GrocerySection = c.GrocerySection,
                Confidence = c.Confidence
            }).ToList(),
            Info = new RecipeShareInfoDto
            {
                ExportedAtUtc = exportedAtUtc,
                BundleSource = RecipeShareBundleSerializer.BundleSource,
                AppVersion = null,
                RecipeId = recipe.Id
            },
            Hero = hero,
            Originals = cappedOriginals
        };
    }
}
