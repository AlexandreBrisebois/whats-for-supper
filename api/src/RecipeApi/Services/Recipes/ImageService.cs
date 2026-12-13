using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class ImageService(IRecipeStore recipeStore, ILogger<ImageService> logger)
{
    public async Task<int> SaveImages(Guid recipeId, IFormFileCollection files)
    {
        logger.LogInformation("Saving {Count} images for recipe {RecipeId}", files.Count, recipeId);

        try
        {
            for (int i = 0; i < files.Count; i++)
            {
                var file = files[i];
                await using var stream = file.OpenReadStream();
                await recipeStore.SaveOriginalImageAsync(recipeId, i, file.ContentType, stream);
                logger.LogInformation("Saved image {Index} for recipe {RecipeId}", i, recipeId);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to save images for recipe {RecipeId}", recipeId);
            throw;
        }

        return files.Count;
    }

    public async Task<(Stream Stream, string ContentType)> GetImage(Guid recipeId, int photoIndex)
    {
        var result = await recipeStore.ReadOriginalImageAsync(recipeId, photoIndex);
        if (result is null)
            throw new KeyNotFoundException($"Image {photoIndex} not found for recipe {recipeId}.");
        return result.Value;
    }

    public async Task<(Stream Stream, string ContentType)> GetHeroImage(Guid recipeId)
    {
        var result = await recipeStore.ReadHeroImageAsync(recipeId);
        if (result is null)
            throw new KeyNotFoundException($"Hero image not yet generated for recipe {recipeId}. Trigger an import first.");
        return result.Value;
    }

    public Task<bool> HasHeroImage(Guid recipeId)
        => recipeStore.HasHeroImageAsync(recipeId);

    public Task CreateRecipeInfo(RecipeInfo info)
        => recipeStore.WriteInfoAsync(info);

    public async Task UpdateRecipeInfo(
        Guid recipeId,
        string? notes,
        RecipeRating? rating,
        string? name = null,
        string? description = null,
        object? recipeInstructions = null,
        bool hasTotalTime = false,
        string? totalTime = null)
    {
        var info = await recipeStore.ReadInfoAsync(recipeId) ?? new RecipeInfo { Id = recipeId };

        if (notes is not null) info.Notes = notes;
        if (rating.HasValue) info.Rating = rating.Value;
        if (name is not null) info.Name = name;
        if (description is not null) info.Description = description;
        if (recipeInstructions is not null) info.RecipeInstructions = recipeInstructions;
        if (hasTotalTime) info.TotalTime = totalTime;

        await recipeStore.WriteInfoAsync(info);
        logger.LogDebug("Updated recipe.info for {RecipeId}", recipeId);
    }

    public Task DeleteRecipeFiles(Guid recipeId)
        => recipeStore.DeleteAsync(recipeId);

}
