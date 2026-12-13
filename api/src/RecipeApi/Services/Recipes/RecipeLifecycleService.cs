using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services.Recipes;

public sealed record HostingDeleteConflict(
    Guid OccasionId,
    string OccasionTitle,
    string OccasionRole,
    string Message);

public sealed class RecipeLifecycleService(
    IClock clock,
    RecipeDbContext db,
    ImageService images,
    IWorkflowOrchestrator orchestrator,
    ILogger<RecipeLifecycleService> logger,
    RecipesRootResolver recipesRoot,
    DeploymentCalendar? calendar = null)
{
    /// <summary>Deletes a recipe from disk and database.</summary>
    public async Task DeleteRecipe(Guid id)
    {
        var outcome = await RecipePhysicalLifecycle.DeleteAsync(db, id, "delete", clock, recipesRoot,
            recipe => recipe.DeletedAt is null,
            async () => { await images.DeleteRecipeFiles(id); return null; });
        if (!outcome.Deleted) throw new KeyNotFoundException($"Recipe {id} not found.");
    }

    /// <summary>
    /// Soft-deletes a recipe. Returns the updated recipe with DeletedAt set.
    /// </summary>
    public async Task<(RecipeDetailResponseDto Recipe, List<string> AssignedDays)> SoftDeleteRecipe(Guid id, Guid deletedBy)
    {
        var (recipe, assignedDays, _) = await SoftDeleteRecipeWithContextAsync(id, deletedBy);
        return (recipe, assignedDays);
    }

    /// <summary>
    /// Soft-deletes a recipe under the shared schedule lock so it cannot race hosting Choose.
    /// Returns structured hosting conflict metadata when blocked by an upcoming hosting dish.
    /// </summary>
    public async Task<(RecipeDetailResponseDto Recipe, List<string> AssignedDays, HostingDeleteConflict? HostingConflict)> SoftDeleteRecipeWithContextAsync(
        Guid id,
        Guid deletedBy)
    {
        await using var transaction = await SupperServingsService.BeginAsync(db, CancellationToken.None);

        var recipe = await db.Recipes.FindAsync(id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");

        var today = calendar?.Capture(clock.UtcNow).Today ?? DateOnly.FromDateTime(clock.UtcNow.UtcDateTime);
        var upcomingDishes = await db.SupperDishes
            .AsNoTracking()
            .Include(d => d.Occurrence)
            .Where(d => d.RecipeId == id && d.Occurrence != null && d.Occurrence.Date >= today)
            .OrderBy(d => d.Occurrence!.Date)
            .ThenBy(d => d.Position)
            .ToListAsync();

        if (upcomingDishes.Count > 0)
        {
            var assignedDates = upcomingDishes
                .Select(d => d.Occurrence!.Date.ToString("yyyy-MM-dd"))
                .Distinct()
                .ToList();

            var entryIds = upcomingDishes.Select(d => d.OccurrenceId).Distinct().ToArray();
            var hostingOccasions = await db.HostingOccasions
                .AsNoTracking()
                .Where(h => h.ScheduleEntryId != null && entryIds.Contains(h.ScheduleEntryId.Value) && h.Status != "cancelled")
                .ToDictionaryAsync(h => h.ScheduleEntryId!.Value);

            HostingDeleteConflict? hostingConflict = null;
            foreach (var dish in upcomingDishes)
            {
                if (hostingOccasions.TryGetValue(dish.OccurrenceId, out var occasion))
                {
                    var doc = HostingProjection.ParseDocument(occasion.Document);
                    var title = HostingProjection.DisplayTitle(doc.Title);
                    var dateStr = dish.Occurrence!.Date.ToString("ddd, MMM d", System.Globalization.CultureInfo.InvariantCulture);
                    var isHeadline = dish.Position == 0;
                    var role = isHeadline ? "headline" : "side";
                    var message = isHeadline
                        ? $"Used for {title} on {dateStr} \u2014 change the dish first."
                        : $"Used for {title} on {dateStr} \u2014 remove it in Planner first.";
                    hostingConflict = new HostingDeleteConflict(occasion.Id, title, role, message);
                    break;
                }
            }

            return (null!, assignedDates, hostingConflict);
        }

        recipe.DeletedAt = clock.UtcNow;
        recipe.DeletedBy = deletedBy;

        var searchDoc = await db.RecipeSearchDocuments.FindAsync(id);
        if (searchDoc is not null)
            db.RecipeSearchDocuments.Remove(searchDoc);

        await db.SaveChangesAsync();
        if (transaction is not null)
            await transaction.CommitAsync();

        return (RecipeMapper.MapToDetailResponse(clock, recipe), [], null);
    }

    /// <summary>Returns all soft-deleted recipes for the Recycle Bin.</summary>
    public async Task<List<RecipeTrashItemDto>> GetTrash()
    {
        return await db.Recipes
            .IgnoreQueryFilters()
            .Where(r => r.DeletedAt != null)
            .OrderByDescending(r => r.DeletedAt)
            .Select(r => new RecipeTrashItemDto
            {
                Id = r.Id,
                Name = r.Name,
                ImageUrl = $"/api/recipes/{r.Id}/hero",
                DeletedAt = r.DeletedAt!.Value,
                DeletedBy = r.DeletedBy
            })
            .ToListAsync();
    }

    /// <summary>Restores a soft-deleted recipe and re-includes it in all active surfaces.</summary>
    public async Task<RecipeDetailResponseDto> RestoreRecipe(Guid id)
    {
        var recipe = await db.Recipes
            .IgnoreQueryFilters()
            .FirstOrDefaultAsync(r => r.Id == id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");

        recipe.DeletedAt = null;
        recipe.DeletedBy = null;
        recipe.UpdatedAt = clock.UtcNow;
        await db.SaveChangesAsync();

        // Re-enqueue search index when restored.
        // We wrap in try-catch because indexing is a non-critical side effect;
        // failure here should not revert the restoration.
        try
        {
            await orchestrator.TriggerAsync("index-recipe-search", new Dictionary<string, string>
            {
                ["recipeId"] = id.ToString(),
                ["fingerprint"] = SearchFingerprintService.ComputeSourceFingerprint(recipe)
            });
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to trigger search index for restored recipe {RecipeId}", id);
        }

        return RecipeMapper.MapToDetailResponse(clock, recipe);
    }
}
