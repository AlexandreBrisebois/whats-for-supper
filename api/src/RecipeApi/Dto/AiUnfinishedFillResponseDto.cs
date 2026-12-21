using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record AiUnfinishedFillResponseDto
{
    [JsonPropertyName("queuedCount")]
    public required int QueuedCount { get; init; }
}
