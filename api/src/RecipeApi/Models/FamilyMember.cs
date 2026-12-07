using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("family_members")]
public class FamilyMember
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; } = Guid.NewGuid();

    [Required]
    [MaxLength(100)]
    [Column("name")]
    public string Name { get; set; } = string.Empty;

    [Required]
    [Column("browse_view_mode")]
    public string BrowseViewMode { get; set; } = "list";

    [Required]
    [Column("browse_sort_mode")]
    public string BrowseSortMode { get; set; } = "alphabetical";

    [Column("preferred_language")]
    public string? PreferredLanguage { get; set; }

    [Column("cooking_view_mode")]
    public string? CookingViewMode { get; set; }

    [Column("contrast_mode")]
    public string? ContrastMode { get; set; }

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("updated_at")]
    public DateTimeOffset UpdatedAt { get; set; }

    public ICollection<Recipe> Recipes { get; set; } = [];
}
