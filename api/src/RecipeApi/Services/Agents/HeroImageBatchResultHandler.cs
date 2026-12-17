using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Services.Agents;

public sealed class HeroImageBatchResultHandler(
    RecipeDbContext db,
    IClock clock,
    ImageService images,
    IScheduleEventPublisher publisher,
    ILogger<HeroImageBatchResultHandler> logger) : IBatchResultHandler
{
    public string JobKind => AiBatchJobKind.HeroImage;

    public async Task<BatchItemOutcome> HandleAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct)
    {
        await RecipeRotation.LockRowAsync(db, item.RecipeId, ct);
        var recipe = await db.Recipes.SingleOrDefaultAsync(x => x.Id == item.RecipeId, ct);
        if (recipe is null || await db.RecipePhysicalDeletions.AnyAsync(x => x.RecipeId == item.RecipeId, ct))
            return Reject(item, "The recipe was deleted before its hero image arrived.");
        if (result.Error is not null) return Reject(item, result.Error);
        if (result.Image is null)
            return Reject(item, result.Text is null ? "Gemini returned no final image." : "Gemini answered with text instead of an image.");

        HeroImage hero;
        try { hero = await images.ReplaceHeroImageAsync(item.RecipeId, result.Image, ct); }
        catch (InvalidDataException ex) { return Reject(item, ex.Message); }

        var updatedAt = clock.UtcNow;
        recipe.UpdatedAt = updatedAt;
        var outcome = BatchItemOutcome.Succeeded(new { Message = $"Saved batched hero image for {item.RecipeId}" });
        return recipe.IsReady
            ? outcome with { AfterCommit = _ => publisher.PublishHeroUpdatedAsync(item.RecipeId, hero.ETag, updatedAt) }
            : outcome;
    }

    private BatchItemOutcome Reject(AiBatchJobItem item, string reason)
    {
        logger.LogWarning("Batch hero {BatchItemId} for recipe {RecipeId} was not saved: {Reason}", item.Id, item.RecipeId, reason);
        return BatchItemOutcome.Failed(reason);
    }
}
