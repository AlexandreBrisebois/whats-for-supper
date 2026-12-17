using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;

namespace RecipeApi.Services.Ai.Batch;

internal static class AiBatchLocks
{
    public static Task LockRecipeAsync(RecipeDbContext db, Guid recipeId, CancellationToken ct) =>
        LockAsync(db, "ai-batch-recipe:" + recipeId.ToString("D"), ct);

    public static Task LockBucketAsync(RecipeDbContext db, string jobKind, string modelId, string coalescingProfile, CancellationToken ct) =>
        LockAsync(db, $"ai-batch-bucket:{jobKind}:{coalescingProfile}:{modelId}", ct);

    private static Task LockAsync(RecipeDbContext db, string identity, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT pg_advisory_xact_lock(hashtextextended({identity}, 0))", ct);
}
