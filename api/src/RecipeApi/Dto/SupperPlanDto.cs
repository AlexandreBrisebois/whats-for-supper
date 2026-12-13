using RecipeApi.Services.Recipes;
using System.Text.Json.Serialization;
using RecipeApi.Models;
using RecipeApi.Services;

namespace RecipeApi.Dto;

public record DishPreparationDto(
    [property: JsonPropertyName("preparedOn")] DateOnly PreparedOn,
    [property: JsonPropertyName("preparedAtUtc")] DateTimeOffset PreparedAtUtc);

public record UpsertSupperDishDto(
    [property: JsonPropertyName("occurrenceId")] Guid OccurrenceId,
    [property: JsonPropertyName("headline")] bool? Headline = null);

public record SupperDishDto(
    [property: JsonPropertyName("role")] string Role,
    [property: JsonPropertyName("recipe")] ScheduleRecipeDto Recipe,
    [property: JsonPropertyName("preparation")] DishPreparationDto? Preparation = null);

[JsonPolymorphic(TypeDiscriminatorPropertyName = "kind")]
[JsonDerivedType(typeof(EmptyPlan), "empty")]
[JsonDerivedType(typeof(MealPlan), "meal")]
[JsonDerivedType(typeof(NotCookingPlan), "notCooking")]
[JsonDerivedType(typeof(MysteryPlan), "mystery")]
[JsonDerivedType(typeof(HostingPlanDto), "hosting")]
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

public sealed record HostingPlanDto : SupperPlanDto
{
    public HostingPlanDto(
        Guid occasionId,
        string title,
        string status,
        bool canShare,
        int votedCount,
        int voterCount,
        int headcount,
        IReadOnlyList<SupperDishDto>? dishes = null)
    {
        Kind = "hosting";
        OccasionId = occasionId;
        Title = title;
        Status = status;
        CanShare = canShare;
        VotedCount = votedCount;
        VoterCount = voterCount;
        Headcount = headcount;
        Dishes = dishes;
    }

    [JsonPropertyName("occasionId")]
    public Guid OccasionId { get; init; }

    [JsonPropertyName("title")]
    public string Title { get; init; }

    [JsonPropertyName("status")]
    public string Status { get; init; }

    [JsonPropertyName("canShare")]
    public bool CanShare { get; init; }

    [JsonPropertyName("votedCount")]
    public int VotedCount { get; init; }

    [JsonPropertyName("voterCount")]
    public int VoterCount { get; init; }

    [JsonPropertyName("headcount")]
    public int Headcount { get; init; }

    [JsonPropertyName("dishes")]
    public IReadOnlyList<SupperDishDto>? Dishes { get; init; }
}

public static class SupperPlan
{
    public static ScheduleRecipeDto ToRecipeDto(Recipe recipe, int? voteCount) => new(
        recipe.Id,
        recipe.Name,
        $"/api/recipes/{recipe.Id}/hero",
        voteCount,
        RecipeMapper.DeserializeIngredients(recipe.Ingredients),
        recipe.Description,
        recipe.TotalTime);

    public static SupperPlanDto From(CalendarEvent? entry)
    {
        if (entry is not null)
        {
            var orderedDishes = SupperDishes.Order(entry.Dishes)
                .Where(d => d.Recipe is not null)
                .Select(d => new SupperDishDto(
                    d.Role,
                    ToRecipeDto(d.Recipe!, d.Position == 0 ? entry.VoteCount : null),
                    d.PreparedOn is { } on && d.PreparedAtUtc is { } at ? new DishPreparationDto(on, at) : null))
                .ToList();
            if (orderedDishes.Count > 0)
                return new MealPlan(orderedDishes);
        }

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
