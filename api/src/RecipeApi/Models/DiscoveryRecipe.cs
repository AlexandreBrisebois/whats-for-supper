using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("vw_discovery_recipes")]
public class DiscoveryRecipe
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("name")]
    public string? Name { get; set; }

    [Column("cuisine_type")]
    public string? CuisineType { get; set; }

    [Column("meal_types")]
    public string[]? MealTypes { get; set; }

    [Column("description")]
    public string? Description { get; set; }

    [Column("structured_content", TypeName = "jsonb")]
    public string? StructuredContent { get; set; }

    [Column("raw_metadata", TypeName = "jsonb")]
    public string? RawMetadata { get; set; }

    [Column("servings")]
    public int? Servings { get; set; }

    [Column("image_count")]
    public int ImageCount { get; set; }

    [Column("total_time")]
    public string? TotalTime { get; set; }

    [Column("is_vegetarian")]
    public bool? IsVegetarian { get; set; }

    [Column("last_cooked_date")]
    public DateTimeOffset? LastCookedDate { get; set; }

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("vote_count")]
    public int VoteCount { get; set; }

    [Column("supper_suitable")]
    public bool? SupperSuitable { get; set; }

    public Recipe ToRecipe() => new()
    {
        Id = Id,
        Name = Name,
        CuisineType = CuisineType,
        MealTypes = MealTypes,
        Description = Description,
        ImageCount = ImageCount,
        TotalTime = TotalTime,
        IsVegetarian = IsVegetarian,
        LastCookedDate = LastCookedDate,
        CreatedAt = CreatedAt,
        StructuredContent = StructuredContent,
        RawMetadata = RawMetadata,
        Servings = Servings
    };
}
