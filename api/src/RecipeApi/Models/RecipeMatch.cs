using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

/// <summary>
/// Like count per recipe. A row is a family match only when its count satisfies <c>FamilyMatchRule</c>.
/// </summary>
[Table("vw_recipe_matches")]
public class RecipeMatch
{
    [Key]
    [Column("recipe_id")]
    public Guid RecipeId { get; set; }

    [Column("vote_count")]
    public int LikeCount { get; set; }
}
