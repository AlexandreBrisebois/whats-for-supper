using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed class UserRecipeHeroService(
    IClock clock,
    RecipeDbContext db,
    IValidationService validation,
    IRecipeStore recipeStore,
    IScheduleEventPublisher publisher,
    ILogger<UserRecipeHeroService> logger)
{
    private const long MaxHeroBytes = 20 * 1024 * 1024;

    public async Task<UserHeroUploadResponseDto> SetUserHeroAsync(
        Guid recipeId,
        IFormFile file,
        CancellationToken ct = default)
    {
        validation.ValidateImage(file);
        await using var source = file.OpenReadStream();
        using var buffer = new MemoryStream();
        var chunk = new byte[81920];
        int read;
        while ((read = await source.ReadAsync(chunk, ct)) != 0)
        {
            if (buffer.Length + read > MaxHeroBytes)
                throw new ArgumentException("Image exceeds the 20 MB size limit.");
            await buffer.WriteAsync(chunk.AsMemory(0, read), ct);
        }
        if (buffer.Length == 0)
            throw new ArgumentException("Image file must not be empty.");

        var normalized = ImageService.NormalizeHeroBytes(buffer.ToArray());
        var hero = new HeroImage(normalized, "image/webp");
        var now = clock.UtcNow;

        await using (var transaction = await RecipeRotation.LockAsync(db, recipeId, ct))
        {
            var recipe = await db.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId, ct)
                ?? throw new KeyNotFoundException($"Recipe {recipeId} not found.");

            using var heroStream = new MemoryStream(hero.Bytes);
            await recipeStore.SaveHeroImageAsync(recipeId, heroStream, ct);

            var info = await recipeStore.ReadInfoAsync(recipeId, ct) ?? new RecipeInfo { Id = recipeId };
            info.HeroSource = "user";
            await recipeStore.WriteInfoAsync(info, ct);

            recipe.HeroSource = "user";
            recipe.UpdatedAt = now;
            await db.SaveChangesAsync(ct);

            if (transaction is not null)
                await transaction.CommitAsync(ct);
        }

        await publisher.PublishHeroUpdatedAsync(recipeId, hero.ETag, now);
        logger.LogInformation("Saved user hero image for recipe {RecipeId}", recipeId);

        return new UserHeroUploadResponseDto
        {
            ImageUrl = $"/api/recipes/{recipeId}/hero",
            HeroSource = "user",
            Etag = hero.ETag,
            UpdatedAt = now
        };
    }
}
