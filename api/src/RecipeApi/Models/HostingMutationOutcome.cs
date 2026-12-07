using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("hosting_mutation_outcomes")]
public sealed class HostingMutationOutcome
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("occasion_id")]
    public Guid? OccasionId { get; set; }

    [Column("input_hash")]
    public string InputHash { get; set; } = "";

    [Column("outcome", TypeName = "jsonb")]
    public string Outcome { get; set; } = "{}";

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }
}
