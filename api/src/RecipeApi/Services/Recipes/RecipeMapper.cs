using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public static class RecipeMapper
{
    public static RecipeDto MapToDto(Recipe r)
    {
        var sourceType = !string.IsNullOrEmpty(r.SourceUrl) ? "url" : (r.ImageCount > 0 ? "photos" : "synthesized");

        var content = StructuredRecipeContentStore.Read(r);
        return new RecipeDto
        {
            ContentSchemaVersion = content?.ContentSchemaVersion,
            ContentRevision = content?.ContentRevision,
            IngredientLines = content?.IngredientLines.ToList(),
            InstructionSections = content?.InstructionSections.ToList(),
            Id = r.Id,
            Rating = (int)r.Rating,
            Notes = r.Notes,
            AddedBy = r.AddedBy,
            Name = r.Name,
            TotalTime = r.TotalTime,
            SourceUrl = r.SourceUrl,
            Description = r.Description,
            CuisineType = r.CuisineType,
            MealTypes = r.MealTypes,
            Focuses = RecipeFocusClassifier.Classify(r),
            ImageUrl = $"/api/recipes/{r.Id}/hero",
            Images = Enumerable.Range(0, r.ImageCount).ToList(),
            Ingredients = GetUnscaledIngredientLines(r, content),
            Servings = r.Servings,
            RecipeInstructions = content is null
                ? ExtractRecipeInstructions(r.RawMetadata)
                : RenderStructuredInstructions(content),
            IsVegetarian = r.IsVegetarian ?? false,
            IsDiscoverable = r.IsDiscoverable,
            InCooldown = r.CookedSuppressed,
            LastCookedDate = r.LastCookedDate,
            CreatedAt = r.CreatedAt,
            DeletedAt = r.DeletedAt,
            SourceType = sourceType,
            CanReimport = CanReimport(r),
            ImageCount = r.ImageCount,
            FinishedDishIndex = r.FinishedDishIndex,
            HeroSource = r.HeroSource is "user" or "ai" or "none" ? r.HeroSource : "none",
            IsReady = r.IsReady
        };
    }

    public static List<string> GetUnscaledIngredientLines(Recipe recipe, StructuredRecipeContent? preloaded = null)
    {
        var content = preloaded ?? StructuredRecipeContentStore.Read(recipe);
        return content is null
            ? ExtractRecipeIngredients(recipe.RawMetadata)
            : content.IngredientLines.Select(StructuredRecipeContentStore.Render).ToList();
    }

    public static bool CanReimport(Recipe recipe) =>
        !string.IsNullOrEmpty(recipe.SourceUrl) || recipe.ImageCount > 0;

    private static List<string> ExtractRecipeIngredients(string? rawMetadataJson)
    {
        if (string.IsNullOrWhiteSpace(rawMetadataJson)) return [];

        try
        {
            using var doc = JsonDocument.Parse(rawMetadataJson);
            if (doc.RootElement.ValueKind != JsonValueKind.Object) return [];

            if ((doc.RootElement.TryGetProperty("recipeIngredient", out var raw) ||
                 doc.RootElement.TryGetProperty("ingredients", out raw)) &&
                raw.ValueKind == JsonValueKind.Array)
            {
                return raw.EnumerateArray()
                    .Select(e => e.ValueKind == JsonValueKind.String
                        ? e.GetString() ?? ""
                        : e.ValueKind == JsonValueKind.Object && e.TryGetProperty("name", out var nameProp)
                            ? nameProp.GetString() ?? e.GetRawText()
                            : e.GetRawText())
                    .Where(s => !string.IsNullOrWhiteSpace(s))
                    .ToList();
            }
        }
        catch
        {
        }

        return [];
    }

    internal static async Task<RecipeDto> MapDetailDtoAsync(RecipeDbContext db, Recipe recipe)
    {
        var report = await db.RecipeImportReports.AsNoTracking()
            .SingleOrDefaultAsync(item => item.RecipeId == recipe.Id);
        Guid? suspectedDuplicateId = null;
        if (report is not null && report.Reasons.Contains("duplicate"))
        {
            var match = await DuplicateRecipeDetector.FindBestMatchAsync(db, recipe);
            suspectedDuplicateId = match?.RecipeId;
        }
        var searchDoc = await db.RecipeSearchDocuments.AsNoTracking()
            .Where(d => d.RecipeId == recipe.Id)
            .Select(d => new { d.IndexStatus, d.EmbeddingStatus })
            .SingleOrDefaultAsync();
        var dto = MapToDto(recipe);
        dto.ImportIssue = RecipeImportReportService.ToPublicDto(report, suspectedDuplicateId);
        dto.IndexStatus = searchDoc?.IndexStatus;
        dto.EmbeddingStatus = searchDoc?.EmbeddingStatus;
        return dto;
    }

    internal static RecipeDetailResponseDto MapToDetailResponse(IClock clock, Recipe recipe) =>
        new()
        {
            UpdatedAt = clock.UtcNow,
            Recipe = MapToDto(recipe)
        };

    private static object RenderStructuredInstructions(StructuredRecipeContent content) =>
        content.InstructionSections.Select(section => new Dictionary<string, object?>
        {
            ["@type"] = "HowToSection",
            ["name"] = section.Name,
            ["itemListElement"] = section.Steps.Select(step => new Dictionary<string, object?>
            {
                ["@type"] = "HowToStep",
                ["text"] = step.Text
            }).ToArray()
        }).ToArray();

    private static object? ExtractRecipeInstructions(string? rawMetadataJson)
    {
        if (string.IsNullOrWhiteSpace(rawMetadataJson)) return null;

        try
        {
            using var doc = JsonDocument.Parse(rawMetadataJson);
            if (doc.RootElement.TryGetProperty("recipeInstructions", out var instructions))
            {
                return JsonSerializer.Deserialize<object>(instructions.GetRawText());
            }
        }
        catch
        {
        }

        return null;
    }
}
