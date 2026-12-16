using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

namespace RecipeApi.Dto;

public class RecipeShareBundleDto
{
    [Required]
    [JsonPropertyName("version")]
    public required string Version { get; set; }

    [Required]
    [JsonPropertyName("recipe")]
    public required ImportedRecipeDto Recipe { get; set; }

    [JsonPropertyName("recipeJson")]
    public string? RecipeJson { get; set; }

    [JsonPropertyName("searchIndex")]
    public PortableSearchSidecarDto? SearchIndex { get; set; }

    [JsonPropertyName("ingredientCategories")]
    public List<PortableIngredientCategoryDto>? IngredientCategories { get; set; }

    [Required]
    [JsonPropertyName("info")]
    public required RecipeShareInfoDto Info { get; set; }

    [JsonPropertyName("hero")]
    public SharedImageDto? Hero { get; set; }

    [JsonPropertyName("originals")]
    public List<SharedImageDto> Originals { get; set; } = [];
}
