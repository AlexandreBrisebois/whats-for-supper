using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("supper_dishes")]
public class SupperDish
{
    [Column("occurrence_id")]
    public Guid OccurrenceId { get; set; }

    [Column("recipe_id")]
    public Guid RecipeId { get; set; }

    [Column("role")]
    public string Role { get; set; } = "main";

    [Column("position")]
    public short Position { get; set; }

    [Column("prepared_on")]
    public DateOnly? PreparedOn { get; set; }

    [Column("prepared_at_utc")]
    public DateTimeOffset? PreparedAtUtc { get; set; }

    [ForeignKey(nameof(OccurrenceId))]
    public CalendarEvent? Occurrence { get; set; }

    [ForeignKey(nameof(RecipeId))]
    public Recipe? Recipe { get; set; }
}
