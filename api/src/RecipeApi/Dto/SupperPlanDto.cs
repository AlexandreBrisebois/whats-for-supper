using System.Text.Json.Serialization;
using RecipeApi.Models;
using RecipeApi.Services;

namespace RecipeApi.Dto;

public record SupperDishDto(
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("recipe")] ScheduleRecipeDto Recipe);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(EmptyPlan), "empty")]
[JsonDerivedType(typeof(MealPlan), "meal")]
[JsonDerivedType(typeof(NotCookingPlan), "notCooking")]
[JsonDerivedType(typeof(MysteryPlan), "mystery")]
public abstract record SupperPlanDto
{
    [JsonIgnore]
    public string Kind { get; set; } = string.Empty;
}

public sealed record EmptyPlan : SupperPlanDto
{
    public EmptyPlan() => Kind = "empty";
}

public sealed record MealPlan : SupperPlanDto
{
    public MealPlan(IReadOnlyList<SupperDishDto> dishes)
    {
        Kind = "meal";
        Dishes = dishes;
    }

    [JsonPropertyName("dishes")]
    public IReadOnlyList<SupperDishDto> Dishes { get; init; }
}

public sealed record NotCookingDetailsDto(
    [property: JsonPropertyName("kind")] string Kind,
    [property: JsonPropertyName("customLabel")] string? CustomLabel = null);

public sealed record NotCookingPlan : SupperPlanDto
{
    public NotCookingPlan(NotCookingDetailsDto notCooking)
    {
        Kind = "notCooking";
        NotCooking = notCooking;
    }

    [JsonPropertyName("notCooking")]
    public NotCookingDetailsDto NotCooking { get; init; }
}

public sealed record MysteryPlan : SupperPlanDto
{
    public MysteryPlan() => Kind = "mystery";
}

public static class SupperPlan
{
    public static ScheduleRecipeDto ToRecipeDto(Recipe recipe, int? voteCount) => new(
        recipe.Id,
        recipe.Name,
        $"/api/recipes/{recipe.Id}/hero",
        voteCount,
        RecipeService.DeserializeIngredients(recipe.Ingredients),
        recipe.Description,
        recipe.TotalTime);

    public static SupperPlanDto From(CalendarEvent? entry)
    {
        if (entry?.Recipe is { } recipe)
            return new MealPlan([new SupperDishDto("main", ToRecipeDto(recipe, entry.VoteCount))]);

        if (entry?.Status == CalendarEventStatus.Skipped)
        {
            if (string.Equals(entry.NonCookingKind, "mystery", StringComparison.Ordinal))
                return new MysteryPlan();

            return new NotCookingPlan(new NotCookingDetailsDto(
                entry.NonCookingKind ?? "order_in",
                entry.NonCookingLabel));
        }

        return new EmptyPlan();
    }
}
