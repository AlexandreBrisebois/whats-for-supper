using System.ComponentModel.DataAnnotations;
using System.ComponentModel.DataAnnotations.Schema;

namespace RecipeApi.Models;

public static class AiBatchJobKind
{
    public const string HeroImage = "hero_image";
    public const string Embeddings = "embeddings";
    public const string FocusClassification = "focus_classification";
}

public static class AiBatchCoalescingProfile
{
    public const string Bulk = "bulk";
    public const string DeferredCapture = "deferred_capture";
}

public static class AiBatchJobStatus
{
    public const string Collecting = "collecting";
    public const string Submitting = "submitting";
    public const string Submitted = "submitted";
    public const string Running = "running";
    public const string Succeeded = "succeeded";
    public const string PartiallySucceeded = "partially_succeeded";
    public const string Failed = "failed";
    public const string Cancelled = "cancelled";
    public const string Expired = "expired";

    public static readonly string[] Open = [Collecting, Submitting, Submitted, Running];
}

[Table("ai_batch_jobs")]
public class AiBatchJob
{
    [Key]
    [Column("id")]
    public Guid Id { get; set; }

    [Column("job_kind")]
    public string JobKind { get; set; } = string.Empty;

    [Column("coalescing_profile")]
    public string CoalescingProfile { get; set; } = string.Empty;

    [Column("model_id")]
    public string ModelId { get; set; } = string.Empty;

    [Column("external_job_name")]
    public string? ExternalJobName { get; set; }

    [Column("input_file_name")]
    public string? InputFileName { get; set; }

    [Column("output_file_name")]
    public string? OutputFileName { get; set; }

    [Column("status")]
    public string Status { get; set; } = AiBatchJobStatus.Collecting;

    [Column("item_count")]
    public int ItemCount { get; set; }

    [Column("succeeded_count")]
    public int SucceededCount { get; set; }

    [Column("failed_count")]
    public int FailedCount { get; set; }

    [Column("flush_after_utc")]
    public DateTimeOffset FlushAfterUtc { get; set; }

    [Column("submitted_at")]
    public DateTimeOffset? SubmittedAt { get; set; }

    [Column("completed_at")]
    public DateTimeOffset? CompletedAt { get; set; }

    [Column("remote_cleaned_at")]
    public DateTimeOffset? RemoteCleanedAt { get; set; }

    [Column("error_message")]
    public string? ErrorMessage { get; set; }

    [Column("created_at")]
    public DateTimeOffset CreatedAt { get; set; }

    [Column("updated_at")]
    public DateTimeOffset UpdatedAt { get; set; }
}
