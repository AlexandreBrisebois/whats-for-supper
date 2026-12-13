using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public record RecipeStatusDto
{
    [JsonPropertyName("id")]
    public required Guid Id { get; init; }

    [JsonPropertyName("name")]
    public string? Name { get; init; }

    [JsonPropertyName("status")]
    public required string Status { get; init; }

    [JsonPropertyName("imageCount")]
    public required int ImageCount { get; init; }

    [JsonPropertyName("isSynthesized")]
    public required bool IsSynthesized { get; init; }
}
