using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class ImportedRecipeDto
{
    [Required]
    [JsonPropertyName("name")]
    public required string Name { get; set; }

    [JsonPropertyName("description")]
    public string? Description { get; set; }

    [Required]
    [JsonPropertyName("ingredients")]
    public required List<string> Ingredients { get; set; } = [];

    [Required]
    [JsonPropertyName("instructions")]
    public required List<HowToSectionDto> Instructions { get; set; } = [];

    [JsonPropertyName("notes")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Notes { get; set; }

    [JsonPropertyName("rating")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public int? Rating { get; set; }

    [JsonPropertyName("totalTimeMinutes")]
    public int? TotalTimeMinutes { get; set; }

    [JsonPropertyName("servings")]
    public int? Servings { get; set; }

    [JsonPropertyName("sourceUrl")]
    public string? SourceUrl { get; set; }

    [JsonPropertyName("sourceName")]
    public string? SourceName { get; set; }

    [JsonPropertyName("category")]
    [JsonIgnore(Condition = JsonIgnoreCondition.WhenWritingNull)]
    public string? Category { get; set; }

    [JsonPropertyName("inLanguage")]
    public string? InLanguage { get; set; }

    [JsonPropertyName("prepTime")]
    public string? PrepTime { get; set; }

    [JsonPropertyName("cookTime")]
    public string? CookTime { get; set; }

    [JsonPropertyName("totalTime")]
    public string? TotalTime { get; set; }

    [JsonPropertyName("isVegetarian")]
    public bool? IsVegetarian { get; set; }

    [JsonPropertyName("supperSuitable")]
    public bool? SupperSuitable { get; set; }

    [JsonPropertyName("finishedDishIndex")]
    public int? FinishedDishIndex { get; set; }

    [JsonPropertyName("cuisineType")]
    public string? CuisineType { get; set; }

    [JsonPropertyName("mealTypes")]
    public string[]? MealTypes { get; set; }

    [JsonPropertyName("isSynthesized")]
    public bool IsSynthesized { get; set; }
}
