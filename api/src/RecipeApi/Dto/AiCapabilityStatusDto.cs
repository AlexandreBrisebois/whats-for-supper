using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record AiCapabilityStatusDto
{
    [JsonPropertyName("aiStatus")]
    public required string AiStatus { get; init; }

    [JsonPropertyName("aiPausedReason")]
    public string? AiPausedReason { get; init; }

    [JsonPropertyName("checkedAt")]
    public DateTimeOffset? CheckedAt { get; init; }
}
