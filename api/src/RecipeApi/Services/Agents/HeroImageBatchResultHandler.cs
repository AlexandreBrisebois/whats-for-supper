using System.Text.Json;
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
        if (recipe.HeroSource == "user" && !await IsForcedAsync(item, ct))
            return BatchItemOutcome.Succeeded(new { Message = $"Preserved user hero image for {item.RecipeId}" });
        if (result.Error is not null) return Reject(item, result.Error);
        if (result.Image is null)
            return Reject(item, result.Text is null ? "Gemini returned no final image." : "Gemini answered with text instead of an image.");

        HeroImage hero;
        try { hero = await images.ReplaceHeroImageAsync(item.RecipeId, result.Image, ct); }
        catch (InvalidDataException ex) { return Reject(item, ex.Message); }

        var updatedAt = clock.UtcNow;
        recipe.HeroSource = "ai";
        recipe.UpdatedAt = updatedAt;
        var outcome = BatchItemOutcome.Succeeded(new { Message = $"Saved batched hero image for {item.RecipeId}" });
        return recipe.IsReady
            ? outcome with { AfterCommit = _ => publisher.PublishHeroUpdatedAsync(item.RecipeId, hero.ETag, updatedAt) }
            : outcome;
    }

    private async Task<bool> IsForcedAsync(AiBatchJobItem item, CancellationToken ct)
    {
        if (item.WorkflowTaskId is not { } taskId) return false;
        var payload = await db.WorkflowTasks.AsNoTracking()
            .Where(x => x.TaskId == taskId)
            .Select(x => x.Payload)
            .SingleOrDefaultAsync(ct);
        if (string.IsNullOrWhiteSpace(payload)) return false;
        using var doc = JsonDocument.Parse(payload);
        return (doc.RootElement.TryGetProperty("force", out var v) || doc.RootElement.TryGetProperty("Force", out v))
            && (v.ValueKind == JsonValueKind.True
                || (v.ValueKind == JsonValueKind.String && string.Equals(v.GetString(), "true", StringComparison.OrdinalIgnoreCase)));
    }

    private BatchItemOutcome Reject(AiBatchJobItem item, string reason)
    {
        logger.LogWarning("Batch hero {BatchItemId} for recipe {RecipeId} was not saved: {Reason}", item.Id, item.RecipeId, reason);
        return BatchItemOutcome.Failed(reason);
    }
}
