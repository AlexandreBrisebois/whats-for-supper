using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class RecipeSearchPredicate
{
    public static bool HasEffectiveFilters(RecipeSearchFiltersDto? filters)
        => Normalize(filters).HasAny;

    public static NormalizedFilters Normalize(RecipeSearchFiltersDto? filters)
    {
        filters ??= new RecipeSearchFiltersDto();
        return new NormalizedFilters(
            NormalizeValues(filters.Cuisines).Order(StringComparer.Ordinal).ToArray(),
            NormalizeValues(filters.MealTypes).Order(StringComparer.Ordinal).ToArray(),
            filters.NewRecipes == true,
            filters.NeverCooked == true,
            filters.FamilyFavorite == true,
            filters.QuickOnly == true,
            filters.VegetarianOnly == true,
            filters.NotCookedInLongTime == true,
            filters.ReportedOnly == true,
            filters.ReadyToReviewOnly == true,
            filters.DiscoverableOnly == true,
            filters.GotoOnly == true);
    }

    public static IQueryable<Recipe> Apply(IQueryable<Recipe> query, RecipeSearchFiltersDto filters, RecipeDbContext db, DateTimeOffset now, Guid[]? gotoRecipeIds = null)
    {
        if (filters.GotoOnly == true)
        {
            var membership = gotoRecipeIds ?? [];
            query = query.Where(recipe => membership.Contains(recipe.Id));
        }
        var cuisines = NormalizeValues(filters.Cuisines);
        if (cuisines.Length > 0)
            query = query.Where(recipe => recipe.CuisineType != null && cuisines.Contains(recipe.CuisineType.ToLower()));

        var mealTypes = NormalizeValues(filters.MealTypes);
        if (mealTypes.Length > 0)
            query = query.Where(recipe => recipe.MealTypes != null && recipe.MealTypes.Any(mealType => mealTypes.Contains(mealType.ToLower())));

        if (filters.NewRecipes == true)
            query = query.Where(recipe => recipe.CreatedAt >= now.AddDays(-30));
        if (filters.NeverCooked == true)
            query = query.Where(recipe => recipe.LastCookedDate == null);
        if (filters.FamilyFavorite == true)
            query = query.Where(recipe => (int)recipe.Rating >= 2 && (recipe.IsDiscoverable || recipe.Notes != null));
        if (filters.VegetarianOnly == true)
            query = query.Where(recipe => recipe.IsVegetarian == true);
        if (filters.NotCookedInLongTime == true)
            query = query.Where(recipe => recipe.LastCookedDate != null);
        if (filters.DiscoverableOnly == true)
            query = query.Where(recipe => recipe.IsDiscoverable);
        if (filters.ReadyToReviewOnly == true)
            query = query.Where(recipe => db.RecipeImportReports.Any(report => report.RecipeId == recipe.Id && report.Status == RecipeImportReportStatus.ReadyToReview));
        else if (filters.ReportedOnly == true)
            query = query.Where(recipe => db.RecipeImportReports.Any(report => report.RecipeId == recipe.Id));

        return query;
    }

    public static string BuildSql(RecipeSearchFiltersDto filters, List<NpgsqlParameter> parameters, DateTimeOffset now, Guid[]? gotoRecipeIds = null, string[]? focuses = null)
    {
        var predicates = new List<string>();
        if (filters.GotoOnly == true)
        {
            parameters.Add(new NpgsqlParameter("gotoRecipeIds", NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Uuid) { Value = gotoRecipeIds ?? [] });
            predicates.Add("r.id = ANY(@gotoRecipeIds)");
        }
        var cuisines = NormalizeValues(filters.Cuisines);
        if (cuisines.Length > 0)
        {
            parameters.Add(new NpgsqlParameter("cuisines", NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Text) { Value = cuisines });
            predicates.Add("LOWER(r.cuisine_type) = ANY(@cuisines)");
        }

        var mealTypes = NormalizeValues(filters.MealTypes);
        if (mealTypes.Length > 0)
        {
            parameters.Add(new NpgsqlParameter("mealTypes", NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Text) { Value = mealTypes });
            predicates.Add("EXISTS (SELECT 1 FROM unnest(r.meal_types) AS meal_type WHERE LOWER(meal_type) = ANY(@mealTypes))");
        }

        var normalizedFocuses = NormalizeValues(focuses);
        if (normalizedFocuses.Length > 0)
        {
            parameters.Add(new NpgsqlParameter("focuses", NpgsqlTypes.NpgsqlDbType.Array | NpgsqlTypes.NpgsqlDbType.Text) { Value = normalizedFocuses });
            predicates.Add("jsonb_exists_any(d.search_metadata -> 'focuses', @focuses)");
        }

        if (filters.NewRecipes == true)
        {
            parameters.Add(new NpgsqlParameter("newerThan", now.AddDays(-30)));
            predicates.Add("r.created_at >= @newerThan");
        }
        if (filters.NeverCooked == true) predicates.Add("r.last_cooked_date IS NULL");
        if (filters.FamilyFavorite == true) predicates.Add("r.rating >= 2 AND (r.is_discoverable = TRUE OR r.notes IS NOT NULL)");
        if (filters.QuickOnly == true) predicates.Add("NULLIF(d.search_metadata ->> 'totalTimeMinutes', '')::integer <= 30");
        if (filters.VegetarianOnly == true) predicates.Add("r.is_vegetarian IS TRUE");
        if (filters.NotCookedInLongTime == true) predicates.Add("r.last_cooked_date IS NOT NULL");
        if (filters.DiscoverableOnly == true) predicates.Add("r.is_discoverable = TRUE");
        if (filters.ReadyToReviewOnly == true)
            predicates.Add("EXISTS (SELECT 1 FROM recipe_import_reports report WHERE report.recipe_id = r.id AND report.status = 'ready_to_review')");
        else if (filters.ReportedOnly == true)
            predicates.Add("EXISTS (SELECT 1 FROM recipe_import_reports report WHERE report.recipe_id = r.id)");

        return predicates.Count == 0 ? string.Empty : "\n  AND " + string.Join("\n  AND ", predicates);
    }

    private static string[] NormalizeValues(IEnumerable<string>? values) => values?
        .Where(value => !string.IsNullOrWhiteSpace(value))
        .Select(value => value.Trim().ToLowerInvariant())
        .Distinct(StringComparer.Ordinal)
        .ToArray() ?? [];

    internal sealed record NormalizedFilters(
        string[] Cuisines,
        string[] MealTypes,
        bool NewRecipes,
        bool NeverCooked,
        bool FamilyFavorite,
        bool QuickOnly,
        bool VegetarianOnly,
        bool NotCookedInLongTime,
        bool ReportedOnly,
        bool ReadyToReviewOnly,
        bool DiscoverableOnly,
        bool GotoOnly)
    {
        public bool HasAny => Cuisines.Length > 0
            || MealTypes.Length > 0
            || NewRecipes
            || NeverCooked
            || FamilyFavorite
            || QuickOnly
            || VegetarianOnly
            || NotCookedInLongTime
            || ReportedOnly
            || ReadyToReviewOnly
            || DiscoverableOnly
            || GotoOnly;
    }
}
