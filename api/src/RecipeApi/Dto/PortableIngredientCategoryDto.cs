using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class PortableIngredientCategoryDto
{
    [Required]
    [JsonPropertyName("normalizedKey")]
    public required string NormalizedKey { get; set; }

    [Required]
    [JsonPropertyName("grocerySection")]
    public required string GrocerySection { get; set; }

    [JsonPropertyName("confidence")]
    public double Confidence { get; set; }
}
