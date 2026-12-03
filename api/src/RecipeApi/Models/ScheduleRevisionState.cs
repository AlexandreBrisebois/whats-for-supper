using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("schedule_revision_state")]
public sealed class ScheduleRevisionState
{
    [Key, Column("id")] public short Id { get; set; } = 1;
    [Column("revision")] public long Revision { get; set; }
}
