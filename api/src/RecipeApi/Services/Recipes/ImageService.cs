using System.Security.Cryptography;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using SkiaSharp;

namespace RecipeApi.Services;

public sealed record HeroImage(byte[] Bytes, string ContentType)
{
    public string ETag { get; } = $"\"{Convert.ToHexStringLower(SHA256.HashData(Bytes))}\"";
}

public class ImageService(IRecipeStore recipeStore, ILogger<ImageService> logger)
{
    private const int HeroMaxEdgePx = 1024;
    private const int HeroQuality = 80;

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

    public async Task<HeroImage> ReadHeroImageAsync(Guid recipeId)
    {
        var (stream, contentType) = await GetHeroImage(recipeId);
        await using var source = stream;
        using var buffer = new MemoryStream();
        await source.CopyToAsync(buffer);
        return new(buffer.ToArray(), contentType);
    }

    public async Task<HeroImage> ReplaceHeroImageAsync(Guid recipeId, byte[] generated, CancellationToken ct)
    {
        var hero = new HeroImage(NormalizeHero(generated), "image/webp");
        using (var master = new MemoryStream(generated))
            await recipeStore.SaveHeroMasterAsync(recipeId, Agents.RecipeAgentSupport.DetectImageMediaType(generated), master, ct);
        using var source = new MemoryStream(hero.Bytes);
        await recipeStore.SaveHeroImageAsync(recipeId, source, ct);
        return hero;
    }

    private static byte[] NormalizeHero(byte[] generated)
    {
        using var data = SKData.CreateCopy(generated);
        using var codec = SKCodec.Create(data) ?? throw new InvalidDataException("The generated hero image could not be decoded.");
        var source = new SKImageInfo(codec.Info.Width, codec.Info.Height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var decoded = new SKBitmap(source);
        if (codec.GetPixels(source, decoded.GetPixels()) != SKCodecResult.Success)
            throw new InvalidDataException("The generated hero image could not be decoded.");

        var edge = Math.Min(source.Width, source.Height);
        var center = SKRectI.Create((source.Width - edge) / 2, (source.Height - edge) / 2, edge, edge);
        using var square = new SKBitmap();
        decoded.ExtractSubset(square, center);
        using var resized = edge > HeroMaxEdgePx
            ? square.Resize(source.WithSize(HeroMaxEdgePx, HeroMaxEdgePx), new SKSamplingOptions(SKCubicResampler.Mitchell))
            : null;
        using var image = SKImage.FromBitmap(resized ?? square);
        using var encoded = image.Encode(SKEncodedImageFormat.Webp, HeroQuality);
        return encoded.ToArray();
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
