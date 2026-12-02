using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public record ScheduleDayDto(
    [property: JsonPropertyName("day")] string Day,
    [property: JsonPropertyName("date")] string Date,
    [property: JsonPropertyName("recipe")] ScheduleRecipeDto? Recipe,
    [property: JsonPropertyName("status")] int Status = 0,
    [property: JsonPropertyName("nonCooking")] NonCookingPlanDto? NonCooking = null,
    [property: JsonPropertyName("removalToken")] string? RemovalToken = null,
    [property: JsonPropertyName("occurrenceId")] Guid? OccurrenceId = null,
    [property: JsonPropertyName("preparation")] SupperPreparationDto? Preparation = null);

public record ScheduleRecipeDto(
    [property: JsonPropertyName("id")] Guid Id,
    [property: JsonPropertyName("name")] string? Name,
    [property: JsonPropertyName("image")] string Image,
    [property: JsonPropertyName("voteCount")] int? VoteCount = null,
    [property: JsonPropertyName("ingredients")] List<string>? Ingredients = null,
    [property: JsonPropertyName("description")] string? Description = null,
    [property: JsonPropertyName("totalTime")] string? TotalTime = null);

public record ScheduleDays(
    [property: JsonPropertyName("weekOffset")] int WeekOffset,
    [property: JsonPropertyName("locked")] bool Locked,
    [property: JsonPropertyName("status")] int Status,
    [property: JsonPropertyName("days")] List<ScheduleDayDto> Days,
    [property: JsonPropertyName("calendar")] DeploymentCalendarContext Calendar,
    [property: JsonPropertyName("weekStartDate")] DateOnly WeekStartDate,
    [property: JsonPropertyName("groceryState")] Dictionary<string, bool>? GroceryState = null,
    [property: JsonPropertyName("groceryItems")] List<GroceryLineItemDto>? GroceryItems = null,
    [property: JsonPropertyName("votingRoundId")] Guid? VotingRoundId = null,
    [property: JsonPropertyName("groceryExtras")] List<GroceryExtraDto>? GroceryExtras = null,
    [property: JsonPropertyName("groceryRefresh")] ServingGroceryRefreshDto? GroceryRefresh = null,
    [property: JsonPropertyName("groceryListVersion")] string? GroceryListVersion = null)
{
    [JsonPropertyName("presentationVersion")] public string PresentationVersion { get; init; } = "0";
    [JsonPropertyName("presentationEpoch")] public Guid PresentationEpoch { get; init; }
    [JsonPropertyName("revision")] public long Revision { get; init; }
}
