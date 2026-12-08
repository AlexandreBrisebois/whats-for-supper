using RecipeApi.Models;

namespace RecipeApi.Services.Family;

internal static class FamilyMemberPreferenceValidator
{
    public static void Apply(
        FamilyMember member,
        string? browseViewMode,
        string? preferredLanguage,
        string? cookingViewMode,
        string? contrastMode,
        string? browseSortMode)
    {
        var applied = false;

        if (TryNormalizeChoice(browseViewMode, "browseViewMode", [FamilyService.BrowseViewModeStack, FamilyService.BrowseViewModeList], out var viewMode))
        {
            member.BrowseViewMode = viewMode;
            applied = true;
        }

        if (TryNormalizeChoice(preferredLanguage, "preferredLanguage", ["en", "fr"], out var language))
        {
            member.PreferredLanguage = language;
            applied = true;
        }

        if (TryNormalizeChoice(cookingViewMode, "cookingViewMode", [FamilyService.CookingViewModeStepByStep, FamilyService.CookingViewModeAllSteps], out var cookingMode))
        {
            member.CookingViewMode = cookingMode;
            applied = true;
        }

        if (TryNormalizeChoice(contrastMode, "contrastMode", [FamilyService.ContrastModeStandard, FamilyService.ContrastModeHigh], out var contrast))
        {
            member.ContrastMode = contrast;
            applied = true;
        }

        if (TryNormalizeChoice(browseSortMode, "browseSortMode", [FamilyService.BrowseSortModeAlphabetical, FamilyService.BrowseSortModeSmart], out var sortMode))
        {
            member.BrowseSortMode = sortMode;
            applied = true;
        }

        if (!applied)
            throw new ArgumentException("At least one preference must be supplied.");
    }

    private static bool TryNormalizeChoice(
        string? raw,
        string fieldName,
        string[] allowedValues,
        out string normalized)
    {
        if (string.IsNullOrEmpty(raw))
        {
            normalized = string.Empty;
            return false;
        }

        normalized = raw.Trim().ToLowerInvariant();
        if (!allowedValues.Contains(normalized, StringComparer.Ordinal))
            throw new ArgumentException($"{fieldName} must be {string.Join(" or ", allowedValues)}.");

        return true;
    }
}
