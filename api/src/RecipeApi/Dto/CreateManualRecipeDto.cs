using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public sealed record CreateManualRecipeDto
{
    [Required]
    [MinLength(1)]
    [JsonPropertyName("name")]
    public required string Name { get; init; }

    [JsonPropertyName("description")]
    public string? Description { get; init; }

    [Range(1, int.MaxValue)]
    [JsonPropertyName("servings")]
    public int? Servings { get; init; }

    [JsonPropertyName("totalTime")]
    public string? TotalTime { get; init; }

    [JsonPropertyName("cuisineType")]
    public string? CuisineType { get; init; }

    [JsonPropertyName("mealTypes")]
    public string[]? MealTypes { get; init; }

    [JsonPropertyName("isVegetarian")]
    public bool? IsVegetarian { get; init; }

    [Range(0, 3)]
    [JsonPropertyName("rating")]
    public int? Rating { get; init; }

    [JsonPropertyName("notes")]
    public string? Notes { get; init; }

    [JsonPropertyName("sourceUrl")]
    public string? SourceUrl { get; init; }

    [JsonPropertyName("ingredients")]
    public List<string>? Ingredients { get; init; }

    [JsonPropertyName("steps")]
    public List<string>? Steps { get; init; }
}
