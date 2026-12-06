using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class RecipePurgeService(
    RecipeDbContext db,
    RecipesRootResolver recipesRoot,
    ILogger<RecipePurgeService> logger,
    GroceryRecomputeService? groceryRecompute = null,
    SupperProjectionInvalidation? projectionInvalidation = null,
    ISupperProjectionPublisher? projectionPublisher = null)
{
    /// <summary>
    /// Hard-delete a soft-deleted recipe using retained intent and observed delivery.
    /// Returns NotFound when the recipe does not exist.
    /// </summary>
    public async Task<PurgeResult> PurgeAsync(Guid recipeId, string? elevatedPin)
    {
        // Use Environment.GetEnvironmentVariable directly to support live changes 
        // and match existing integration test expectations.
        var rawConfiguredPin = Environment.GetEnvironmentVariable("ELEVATED_ACTIONS_PIN");

        var configuredPin = rawConfiguredPin?.Trim();

        // Strip literal quotes if present (common issue with .env files)
        if (!string.IsNullOrEmpty(configuredPin) && configuredPin.Length >= 2 && configuredPin.StartsWith("\"") && configuredPin.EndsWith("\""))
        {
            configuredPin = configuredPin[1..^1].Trim();
        }

        elevatedPin = elevatedPin?.Trim();

        if (string.IsNullOrWhiteSpace(configuredPin))
        {
            logger.LogWarning("Purge attempt for recipe {RecipeId} failed: ELEVATED_ACTIONS_PIN is not configured.", recipeId);
            return PurgeResult.PinNotConfigured;
        }

        if (string.IsNullOrWhiteSpace(elevatedPin))
        {
            logger.LogWarning("Purge attempt for recipe {RecipeId} failed: Provided PIN is empty.", recipeId);
            return PurgeResult.Forbidden;
        }

        if (elevatedPin != configuredPin)
        {
            logger.LogWarning("Purge attempt for recipe {RecipeId} failed: PIN mismatch. Provided length: {ProvidedLength}, Configured length: {ConfiguredLength}",
                recipeId, elevatedPin.Length, configuredPin.Length);
            return PurgeResult.Forbidden;
        }

        logger.LogInformation("Purge authorized for recipe {RecipeId}.", recipeId);

        List<DateOnly> affectedMondays = [];
        var outcome = await RecipePhysicalLifecycle.DeleteAsync(db, recipeId, "purge", new SystemClock(), recipesRoot,
            recipe => recipe.DeletedAt is not null,
            () => Task.FromResult<bool?>(LocalRecipeStore.DeleteDirectory(recipesRoot.Root, recipeId)),
            enlistRemoval: async () =>
            {
                await CancelPendingIndexJobsAsync(recipeId);
                db.RecipeSearchDocuments.RemoveRange(await db.RecipeSearchDocuments.IgnoreQueryFilters().Where(x => x.RecipeId == recipeId).ToListAsync());
                db.RecipeVotes.RemoveRange(await db.RecipeVotes.Where(x => x.RecipeId == recipeId).ToListAsync());

                var affectedEvents = await db.CalendarEvents
                    .Include(e => e.Dishes)
                    .Where(e => e.Dishes.Any(d => d.RecipeId == recipeId))
                    .ToListAsync();

                affectedMondays = affectedEvents
                    .Select(e => DeploymentCalendar.Monday(e.Date))
                    .Distinct()
                    .Order()
                    .ToList();

                foreach (var entry in affectedEvents)
                {
                    var matchingDishes = entry.Dishes.Where(d => d.RecipeId == recipeId).ToList();
                    foreach (var dish in matchingDishes)
                    {
                        entry.Dishes.Remove(dish);
                        db.SupperDishes.Remove(dish);
                    }

                    if (entry.Dishes.Count == 0)
                    {
                        var hasActiveHosting = await db.HostingOccasions.AsNoTracking()
                            .AnyAsync(h => h.ScheduleEntryId == entry.Id && h.Status != "cancelled");
                        if (!hasActiveHosting)
                            db.CalendarEvents.Remove(entry);
                    }
                    else if (!entry.Dishes.Any(d => d.Position == 0))
                    {
                        var nextHeadline = entry.Dishes
                            .Where(d => d.Role == "main")
                            .OrderBy(d => d.Position)
                            .ThenBy(d => d.RecipeId)
                            .FirstOrDefault()
                            ?? entry.Dishes
                                .OrderBy(d => SupperDishes.CourseRank(d.Role))
                                .ThenBy(d => d.Position)
                                .ThenBy(d => d.RecipeId)
                                .First();
                        SupperDishes.RenumberRemaining(entry, nextHeadline);
                    }
                    else
                    {
                        var headline = entry.Dishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId).First();
                        SupperDishes.RenumberRemaining(entry, headline);
                    }
                }

                if (affectedMondays.Count > 0)
                {
                    await db.SaveChangesAsync();
                    if (projectionInvalidation is not null)
                        await projectionInvalidation.EnlistWeeksAsync(affectedMondays, CancellationToken.None);
                    await ScheduleRevisionClock.BumpAsync(db, CancellationToken.None);
                }
            });

        if (outcome.Outcome == "deleted" && affectedMondays.Count > 0)
        {
            if (groceryRecompute is not null)
            {
                foreach (var monday in affectedMondays)
                    await groceryRecompute.RecomputeForWeekAsync(monday, CancellationToken.None);
            }
            if (projectionPublisher is not null)
                await projectionPublisher.PublishAsync(affectedMondays);
        }
        return outcome.Outcome switch
        {
            "deleted" => PurgeResult.Success,
            "ineligible" => PurgeResult.NotInTrash,
            _ => PurgeResult.NotFound
        };
    }

    private async Task CancelPendingIndexJobsAsync(Guid recipeId)
    {
        var recipeIdStr = recipeId.ToString();
        List<WorkflowInstance> pendingJobs;

        // PostgreSQL cannot use LIKE (~~) on jsonb columns without a cast.
        // We use parameterized FromSql for Postgres and fall back to LINQ for InMemory/SQLite.
        if (db.Database.IsRelational())
        {
            pendingJobs = await db.WorkflowInstances
                .FromSql($"SELECT * FROM workflow_instances WHERE parameters::text LIKE {"%" + recipeIdStr + "%"} AND status = {(int)WorkflowStatus.Pending}")
                .ToListAsync();
        }
        else
        {
            pendingJobs = await db.WorkflowInstances
                .Where(w => w.Parameters != null
                            && w.Parameters.Contains(recipeIdStr)
                            && w.Status == WorkflowStatus.Pending)
                .ToListAsync();
        }

        foreach (var job in pendingJobs)
            job.Status = WorkflowStatus.Failed;

        // The caller persists these status changes with the rest of the purge.
    }


}

public enum PurgeResult
{
    Success,
    NotFound,
    NotInTrash,
    Forbidden,
    PinNotConfigured,
}
