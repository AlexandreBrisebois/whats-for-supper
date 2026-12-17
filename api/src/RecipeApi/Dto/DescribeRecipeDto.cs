using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;
using RecipeApi.Services;

namespace RecipeApi.Dto;

public record DescribeRecipeDto
{
    [Required]
    [JsonPropertyName("name")]
    public required string Name { get; init; }

    [JsonPropertyName("description")]
    public string? Description { get; init; }

    [AllowedValues(CapturePace.Fast, CapturePace.Economy, null)]
    [JsonPropertyName("processingPace")]
    public string? ProcessingPace { get; init; }
}
