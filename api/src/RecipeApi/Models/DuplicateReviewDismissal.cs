using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("duplicate_review_dismissals")]
public class DuplicateReviewDismissal
{
    [Column("recipe_a_id")]
    public Guid RecipeAId { get; set; }

    [Column("recipe_b_id")]
    public Guid RecipeBId { get; set; }

    [Column("dismissed_at")]
    public DateTimeOffset DismissedAt { get; set; }
}
