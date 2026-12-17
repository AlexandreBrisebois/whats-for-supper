using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed class CapturePaceDto
{
    [JsonPropertyName("pace")]
    public required string Pace { get; init; }
}
