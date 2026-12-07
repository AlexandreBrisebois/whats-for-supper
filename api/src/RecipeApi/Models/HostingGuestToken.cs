using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

[Table("hosting_guest_tokens")]
public sealed class HostingGuestToken
{
    [Key]
    [Column("token_sha256")]
    public string TokenSha256 { get; set; } = "";

    [Column("occasion_id")]
    public Guid OccasionId { get; set; }

    [Column("participant_id")]
    public Guid ParticipantId { get; set; }
}
