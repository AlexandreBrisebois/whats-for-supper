using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("hosting_occasions")]
public sealed class HostingOccasion
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("schedule_entry_id")]
    public Guid? ScheduleEntryId { get; set; }

    [Column("supper_date")]
    public DateOnly SupperDate { get; set; }

    [Column("status")]
    public string Status { get; set; } = "open";

    [Column("version")]
    public int Version { get; set; } = 1;

    [Column("document", TypeName = "jsonb")]
    public string Document { get; set; } = "{}";

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("updated_at")]
    public DateTimeOffset UpdatedAt { get; set; }
}
