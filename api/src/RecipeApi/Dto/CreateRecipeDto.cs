using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class CreateRecipeDto
{
    [Range(0, 3)]
    [JsonPropertyName("rating")]
    public int Rating { get; set; } = 0;

    [JsonPropertyName("finishedDishImageIndex")]
    public int FinishedDishImageIndex { get; set; } = -1;

    [JsonPropertyName("notes")]
    public string? Notes { get; set; }
}
