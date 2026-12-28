using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;
using System.Text.Json.Serialization;

namespace RecipeApi.Models;

public enum RecipeRating : short
{
    Unknown = 0,
    Dislike = 1,
    Like = 2,
    Love = 3
}

[Table("recipes")]
public class Recipe
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; } = Guid.NewGuid();

    [Column("rating")]
    [JsonIgnore]
    public RecipeRating Rating { get; set; } = RecipeRating.Unknown;

    [Column("added_by")]
    public Guid? AddedBy { get; set; }

    [Column("notes")]
    [JsonIgnore]
    public string? Notes { get; set; }

    [Column("description")]
    public string? Description { get; set; }

    [Column("name")]
    public string? Name { get; set; }

    [Column("total_time")]
    public string? TotalTime { get; set; }

    [Column("source_url")]
    public string? SourceUrl { get; set; }

    [Column("image_count")]
    public int ImageCount { get; set; } = 0;

    [Column("is_synthesized")]
    public bool IsSynthesized { get; set; } = false;

    [Column("is_discoverable")]
    public bool IsDiscoverable { get; set; } = false;

    [Column("rotation_human_off")]
    public bool RotationHumanOff { get; set; }

    [Column("rotation_source")]
    public string RotationSource { get; set; } = "Unknown";

    [Column("cooked_suppressed")]
    public bool CookedSuppressed { get; set; }

    [Column("supper_suitable")]
    public bool? SupperSuitable { get; set; }

    [Column("is_ready")]
    public bool IsReady { get; set; } = false;

    [Column("cuisine_type")]
    public string? CuisineType { get; set; }

    [Column("meal_types")]
    public string[]? MealTypes { get; set; }

    [Column("focuses")]
    public string[]? Focuses { get; set; }

    [Column("is_vegetarian")]
    public bool? IsVegetarian { get; set; }

    [Column("raw_metadata", TypeName = "jsonb")]
    public string? RawMetadata { get; set; }

    [Column("structured_content", TypeName = "jsonb")]
    public string? StructuredContent { get; set; }

    [Column("food_mapping_evidence", TypeName = "jsonb")]
    public string? FoodMappingEvidence { get; set; }

    [Column("servings")]
    public int? Servings { get; set; }

    [Column("deleted_at")]
    public DateTimeOffset? DeletedAt { get; set; }

    [Column("deleted_by")]
    public Guid? DeletedBy { get; set; }

    [Column("delete_note")]
    public string? DeleteNote { get; set; }

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("updated_at")]
    public DateTimeOffset UpdatedAt { get; set; }

    [Column("last_cooked_date")]
    public DateTimeOffset? LastCookedDate { get; set; }

    [Column("finished_dish_index")]
    public int FinishedDishIndex { get; set; } = -1;

    [Column("hero_source")]
    public string HeroSource { get; set; } = "none";

    [Column("content_schema_version")]
    public int ContentSchemaVersion { get; set; } = 3;

    [Column("in_language")]
    public string? InLanguage { get; set; }

    [Column("prep_time")]
    public string? PrepTime { get; set; }

    [Column("cook_time")]
    public string? CookTime { get; set; }

    [ForeignKey(nameof(AddedBy))]
    public FamilyMember? AddedByMember { get; set; }
}
