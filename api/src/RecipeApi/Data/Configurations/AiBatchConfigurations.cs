using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class AiBatchJobConfiguration : IEntityTypeConfiguration<AiBatchJob>
{
    public void Configure(EntityTypeBuilder<AiBatchJob> builder)
    {
        builder.HasKey(x => x.Id);
        builder.Property(x => x.CreatedAt).HasDefaultValueSql("NOW()");
        builder.Property(x => x.UpdatedAt).HasDefaultValueSql("NOW()");
        builder.HasIndex(x => new { x.Status, x.FlushAfterUtc })
            .HasDatabaseName("idx_ai_batch_jobs_status_flush");
        builder.ToTable("ai_batch_jobs", table =>
        {
            table.HasCheckConstraint("ai_batch_jobs_job_kind_check", "job_kind IN ('hero_image', 'embeddings', 'focus_classification')");
            table.HasCheckConstraint("ai_batch_jobs_coalescing_profile_check", "coalescing_profile IN ('bulk', 'deferred_capture')");
            table.HasCheckConstraint("ai_batch_jobs_status_check", "status IN ('collecting', 'submitting', 'submitted', 'running', 'succeeded', 'partially_succeeded', 'failed', 'cancelled', 'expired')");
        });
    }
}

public sealed class AiBatchJobItemConfiguration : IEntityTypeConfiguration<AiBatchJobItem>
{
    public void Configure(EntityTypeBuilder<AiBatchJobItem> builder)
    {
        builder.HasKey(x => x.Id);
        builder.Property(x => x.CreatedAt).HasDefaultValueSql("NOW()");
        builder.Property(x => x.UpdatedAt).HasDefaultValueSql("NOW()");
        builder.HasOne(x => x.BatchJob)
            .WithMany()
            .HasForeignKey(x => x.BatchJobId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(x => x.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<WorkflowInstance>()
            .WithMany()
            .HasForeignKey(x => x.WorkflowInstanceId)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasOne<WorkflowTask>()
            .WithMany()
            .HasForeignKey(x => x.WorkflowTaskId)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasIndex(x => new { x.BatchJobId, x.ItemKey })
            .IsUnique()
            .HasDatabaseName("uq_ai_batch_job_items_job_key");
        builder.HasIndex(x => new { x.RecipeId, x.Status })
            .HasDatabaseName("idx_ai_batch_job_items_recipe_status");
        builder.HasIndex(x => x.WorkflowInstanceId)
            .HasDatabaseName("idx_ai_batch_job_items_workflow");
        builder.ToTable("ai_batch_job_items", table =>
            table.HasCheckConstraint("ai_batch_job_items_status_check", "status IN ('queued', 'submitted', 'succeeded', 'failed', 'promoted_live', 'superseded')"));
    }
}
