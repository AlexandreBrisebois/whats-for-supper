using System.Text.Json;
using RecipeApi.Dto;

namespace RecipeApi.Mcp.Models;

public sealed record McpRecipeManifestEntry(
    Guid Id,
    DateTimeOffset UpdatedAt,
    bool IsDiscoverable,
    bool CookedSuppressed,
    bool RotationHumanOff,
    bool SupperSuitable,
    int Rating,
    DateTimeOffset? LastCookedDate,
    DateTimeOffset? DeletedAt);

public sealed record McpRecipeManifestResponse(
    IReadOnlyList<McpRecipeManifestEntry> Items,
    IReadOnlyList<Guid> DeletedRecipeIds);

public sealed record McpRecipeDetailEntry(
    Guid Id,
    DateTimeOffset UpdatedAt,
    string[] Focuses,
    string[] MealTypes,
    int Rating,
    string? Notes,
    DateTimeOffset? LastCookedDate,
    bool IsDiscoverable,
    bool CookedSuppressed,
    bool RotationHumanOff,
    bool SupperSuitable,
    JsonElement SchemaOrg);

public sealed record McpBatchRecipesResponse(
    IReadOnlyList<McpRecipeDetailEntry> Recipes,
    IReadOnlyList<Guid> NotFoundIds);

public sealed record McpSearchRecipeHit(
    Guid Id,
    string? Name,
    string? Description,
    string? TotalTime,
    int Rating,
    bool IsDiscoverable);

public sealed record McpSearchRecipesResponse(
    IReadOnlyList<McpSearchRecipeHit> Results,
    string SearchMode,
    string ResultPath);

public sealed record McpGroceryExtraEntry(
    string Name,
    string Section,
    bool Checked);

public sealed record McpSupperDishEntry(
    Guid RecipeId,
    string Role,
    int Position);

public sealed record McpMealPlanDayEntry(
    string Date,
    string Status,
    int? EffectiveServings,
    bool IsHosting,
    string? NonCookingKind,
    string? NonCookingLabel,
    IReadOnlyList<McpSupperDishEntry> Dishes);

public sealed record McpMealPlanWeekEntry(
    int WeekOffset,
    string WeekStartDate,
    string Status,
    IReadOnlyList<McpGroceryExtraEntry> GroceryExtras,
    IReadOnlyList<McpMealPlanDayEntry> Days);

public sealed record McpMealPlansResponse(
    string Today,
    int? UsualServings,
    IReadOnlyList<McpMealPlanWeekEntry> Weeks);

public sealed record McpHistoricalInterestResponse(
    int Weeks,
    string Generation,
    IReadOnlyDictionary<string, int> Counts,
    IReadOnlyList<Guid> CurrentRoundMatchedRecipeIds);

internal static class McpSearchMapper
{
    public static McpSearchRecipeHit FromSearchResult(RecipeSearchResultDto dto) => new(
        dto.Id,
        dto.Name,
        dto.Description,
        dto.TotalTime,
        dto.Rating,
        dto.IsDiscoverable);
}
