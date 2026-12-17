using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

public static class AiBatchItemStatus
{
    public const string Queued = "queued";
    public const string Submitted = "submitted";
    public const string Succeeded = "succeeded";
    public const string Failed = "failed";
    public const string PromotedLive = "promoted_live";
    public const string Superseded = "superseded";

    public static readonly string[] Open = [Queued, Submitted];
}

[Table("ai_batch_job_items")]
public class AiBatchJobItem
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("batch_job_id")]
    public Guid BatchJobId { get; set; }

    [Column("recipe_id")]
    public Guid RecipeId { get; set; }

    [Column("workflow_instance_id")]
    public Guid? WorkflowInstanceId { get; set; }

    [Column("workflow_task_id")]
    public Guid? WorkflowTaskId { get; set; }

    [Column("item_key")]
    public string ItemKey { get; set; } = string.Empty;

    [Column("source_fingerprint")]
    public string? SourceFingerprint { get; set; }

    [Column("request_payload", TypeName = "jsonb")]
    public string RequestPayload { get; set; } = "{}";

    [Column("status")]
    public string Status { get; set; } = AiBatchItemStatus.Queued;

    [Column("error_message")]
    public string? ErrorMessage { get; set; }

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("updated_at")]
    public DateTimeOffset UpdatedAt { get; set; }

    public AiBatchJob BatchJob { get; set; } = null!;
}
