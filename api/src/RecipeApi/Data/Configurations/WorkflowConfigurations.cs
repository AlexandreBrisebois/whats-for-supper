using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class WorkflowInstanceConfiguration : IEntityTypeConfiguration<WorkflowInstance>
{
    public void Configure(EntityTypeBuilder<WorkflowInstance> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Status)
            .HasConversion<short>();
        builder.Property(e => e.Parameters)
            .HasColumnType("jsonb");
        builder.Property(e => e.CreatedAt)
            .HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt)
            .HasDefaultValueSql("NOW()");

        builder.HasMany(e => e.Tasks)
            .WithOne(t => t.Instance)
            .HasForeignKey(t => t.InstanceId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.ToTable("workflow_instances");
    }
}

public sealed class WorkflowTaskConfiguration : IEntityTypeConfiguration<WorkflowTask>
{
    public void Configure(EntityTypeBuilder<WorkflowTask> builder)
    {
        builder.HasKey(e => e.TaskId);
        builder.Property(e => e.Status)
            .HasConversion<short>();
        builder.Property(e => e.Payload)
            .HasColumnType("jsonb");
        builder.Property(e => e.DependsOn)
            .HasColumnType("text[]");
        builder.Property(e => e.RetryCount)
            .HasDefaultValue(0);
        builder.Property(e => e.ErrorMessage)
            .HasColumnName("error_message");
        builder.Property(e => e.StackTrace)
            .HasColumnName("stack_trace");
        builder.Property(e => e.CreatedAt)
            .HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt)
            .HasDefaultValueSql("NOW()");

        builder.ToTable("workflow_tasks");
    }
}

public sealed class WorkflowProcessorAttemptConfiguration : IEntityTypeConfiguration<WorkflowProcessorAttempt>
{
    public void Configure(EntityTypeBuilder<WorkflowProcessorAttempt> builder)
    {
        builder.HasIndex(x => new { x.TaskId, x.CreatedAt, x.Id })
            .HasDatabaseName("workflow_processor_attempts_task_idx");
        builder.ToTable("workflow_processor_attempts", table =>
            table.HasCheckConstraint("workflow_processor_attempts_outcome_check", "(outcome IS NULL AND outcome_hash IS NULL AND observed_at IS NULL) OR (outcome IS NOT NULL AND outcome_hash IS NOT NULL AND observed_at IS NOT NULL)"));
    }
}

public sealed class WorkflowResetIntentConfiguration : IEntityTypeConfiguration<WorkflowResetIntent>
{
    public void Configure(EntityTypeBuilder<WorkflowResetIntent> builder)
    {
        builder.HasIndex(x => x.TaskId)
            .IsUnique()
            .HasFilter("applied_at IS NULL")
            .HasDatabaseName("workflow_reset_intents_pending_task_idx");
        builder.HasIndex(x => new { x.CreatedAt, x.Id })
            .HasFilter("applied_at IS NULL")
            .HasDatabaseName("workflow_reset_intents_pending_order_idx");
    }
}

public sealed class WorkflowLifecycleRecordConfiguration : IEntityTypeConfiguration<WorkflowLifecycleRecord>
{
    public void Configure(EntityTypeBuilder<WorkflowLifecycleRecord> builder)
    {
        builder.ToTable("workflow_lifecycle_records", table =>
            table.HasCheckConstraint("workflow_lifecycle_records_disposition_check", "disposition IN ('cleared', 'pruned')"));
    }
}

public sealed class MaintenanceCommandConfiguration : IEntityTypeConfiguration<MaintenanceCommand>
{
    public void Configure(EntityTypeBuilder<MaintenanceCommand> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Payload).HasColumnType("jsonb");
        builder.Property(e => e.Result).HasColumnType("jsonb");
        builder.Property(e => e.Attempts).HasDefaultValue(0);
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
        builder.ToTable("maintenance_commands", t =>
            t.HasCheckConstraint("CK_maintenance_commands_status", "status IN ('pending', 'processing', 'completed', 'failed', 'skipped')"));
        builder.HasIndex(e => new { e.Status, e.ScheduledFor, e.CreatedAt })
            .HasDatabaseName("idx_maintenance_commands_status_scheduled");
        builder.HasIndex(e => new { e.CompletedAt, e.Id })
            .HasDatabaseName("idx_maintenance_commands_terminal_completed")
            .HasFilter("status IN ('completed', 'skipped')");
    }
}

public sealed class MaintenanceCommandLifecycleRecordConfiguration : IEntityTypeConfiguration<MaintenanceCommandLifecycleRecord>
{
    public void Configure(EntityTypeBuilder<MaintenanceCommandLifecycleRecord> builder)
    {
        builder.HasKey(x => new { x.Id, x.Disposition });
        builder.ToTable("maintenance_command_lifecycle_records", table =>
            table.HasCheckConstraint("maintenance_command_lifecycle_records_disposition_check", "disposition IN ('retention-started', 'pruned')"));
    }
}
