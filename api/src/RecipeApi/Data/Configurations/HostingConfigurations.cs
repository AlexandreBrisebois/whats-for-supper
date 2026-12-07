using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class HostingOccasionConfiguration : IEntityTypeConfiguration<HostingOccasion>
{
    public void Configure(EntityTypeBuilder<HostingOccasion> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(e => e.ScheduleEntryId).HasColumnName("schedule_entry_id");
        builder.Property(e => e.SupperDate).HasColumnName("supper_date");
        builder.Property(e => e.Status).HasColumnName("status");
        builder.Property(e => e.Version).HasColumnName("version").HasDefaultValue(1).IsConcurrencyToken();
        builder.Property(e => e.Document).HasColumnName("document").HasColumnType("jsonb");
        builder.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("NOW()");
        builder.HasOne<CalendarEvent>()
            .WithMany()
            .HasForeignKey(e => e.ScheduleEntryId)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasIndex(e => e.ScheduleEntryId)
            .IsUnique()
            .HasFilter("schedule_entry_id IS NOT NULL")
            .HasDatabaseName("hosting_occasions_active_entry_idx");
        builder.HasIndex(e => new { e.SupperDate, e.CreatedAt })
            .IsDescending(true, true)
            .HasDatabaseName("hosting_occasions_supper_date_idx");
        builder.ToTable("hosting_occasions", table =>
        {
            table.HasCheckConstraint("hosting_occasions_status_check", "status IN ('open','chosen','cancelled')");
            table.HasCheckConstraint("hosting_occasions_version_check", "version >= 1");
        });
    }
}

public sealed class HostingGuestTokenConfiguration : IEntityTypeConfiguration<HostingGuestToken>
{
    public void Configure(EntityTypeBuilder<HostingGuestToken> builder)
    {
        builder.HasKey(e => e.TokenSha256);
        builder.Property(e => e.TokenSha256).HasColumnName("token_sha256");
        builder.Property(e => e.OccasionId).HasColumnName("occasion_id");
        builder.Property(e => e.ParticipantId).HasColumnName("participant_id");
        builder.HasOne<HostingOccasion>()
            .WithMany()
            .HasForeignKey(e => e.OccasionId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("hosting_guest_tokens");
    }
}

public sealed class HostingMutationOutcomeConfiguration : IEntityTypeConfiguration<HostingMutationOutcome>
{
    public void Configure(EntityTypeBuilder<HostingMutationOutcome> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(e => e.OccasionId).HasColumnName("occasion_id");
        builder.Property(e => e.InputHash).HasColumnName("input_hash");
        builder.Property(e => e.Outcome).HasColumnName("outcome").HasColumnType("jsonb");
        builder.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
        builder.HasOne<HostingOccasion>()
            .WithMany()
            .HasForeignKey(e => e.OccasionId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("hosting_mutation_outcomes");
    }
}
