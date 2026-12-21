using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record RecipeAiFillRequestDto
{
    [Required]
    [JsonPropertyName("mode")]
    public required string Mode { get; init; }

    [JsonPropertyName("processingPace")]
    public string? ProcessingPace { get; init; }
}
