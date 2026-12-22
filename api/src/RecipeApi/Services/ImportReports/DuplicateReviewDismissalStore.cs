using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.ImportReports;

public static class DuplicateReviewDismissalStore
{
    public static (Guid RecipeAId, Guid RecipeBId) CanonicalPair(Guid first, Guid second) =>
        first.CompareTo(second) <= 0 ? (first, second) : (second, first);

    public static async Task RecordDismissalIfCounterpartActiveAsync(
        RecipeDbContext db,
        Guid recipeId,
        Guid counterpartId,
        DateTimeOffset now,
        CancellationToken ct = default)
    {
        if (recipeId == counterpartId)
            return;

        var counterpartActive = await db.Recipes.AsNoTracking()
            .AnyAsync(r => r.Id == counterpartId && r.IsReady && r.DeletedAt == null, ct);
        if (!counterpartActive)
            return;

        var (aId, bId) = CanonicalPair(recipeId, counterpartId);
        var exists = await db.DuplicateReviewDismissals.AsNoTracking()
            .AnyAsync(d => d.RecipeAId == aId && d.RecipeBId == bId, ct);
        if (exists)
            return;

        var dismissal = new DuplicateReviewDismissal
        {
            RecipeAId = aId,
            RecipeBId = bId,
            DismissedAt = now
        };
        db.DuplicateReviewDismissals.Add(dismissal);

        try
        {
            await db.SaveChangesAsync(ct);
        }
        catch (DbUpdateException)
        {
            db.Entry(dismissal).State = EntityState.Detached;
        }
    }
}
