using RecipeApi.Data;

namespace RecipeApi.Services.Family;

internal static class FamilyMembershipProjectionSync
{
    public static async Task<IReadOnlyList<DateOnly>> EnlistMembershipChangeAsync(
        RecipeDbContext db,
        IClock clock,
        DeploymentCalendar calendar,
        SupperProjectionInvalidation projectionInvalidation,
        SupperServingsService.UsualSnapshot before)
    {
        if (before.Source != "family") return [];
        var after = await SupperServingsService.ReadUsualAsync(db, CancellationToken.None);
        var weeks = await SupperServingsService.MaterializeInheritedAsync(db, clock, calendar, after.Count, CancellationToken.None);
        return await projectionInvalidation.EnlistWeeksAsync(weeks, CancellationToken.None);
    }
}
