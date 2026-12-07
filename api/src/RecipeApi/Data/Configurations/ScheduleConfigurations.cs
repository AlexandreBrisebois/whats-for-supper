using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class CalendarEventConfiguration : IEntityTypeConfiguration<CalendarEvent>
{
    public void Configure(EntityTypeBuilder<CalendarEvent> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(e => e.Status).HasConversion<short>();
        builder.Property(e => e.MealSlot).HasConversion<short>();
        builder.Property(e => e.CandidateIds).HasColumnType("uuid[]");

        builder.ToTable("calendar_events", t =>
        {
            t.HasCheckConstraint("CK_calendar_events_status", "status >= 0 AND status <= 4");
            t.HasCheckConstraint("calendar_events_non_cooking_check", "((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out', 'mystery') AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))))");
        });

        builder.HasIndex(e => e.Date).HasDatabaseName("idx_calendar_events_date");
        builder.HasIndex(e => new { e.Date, e.MealSlot })
            .IsUnique()
            .HasDatabaseName("calendar_events_date_slot_unique");
    }
}

public sealed class SupperDishConfiguration : IEntityTypeConfiguration<SupperDish>
{
    public void Configure(EntityTypeBuilder<SupperDish> builder)
    {
        builder.HasKey(e => new { e.OccurrenceId, e.RecipeId });
        builder.HasOne(e => e.Occurrence)
            .WithMany(c => c.Dishes)
            .HasForeignKey(e => e.OccurrenceId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasOne(e => e.Recipe)
            .WithMany()
            .HasForeignKey(e => e.RecipeId)
            .IsRequired(false);
        builder.HasIndex(e => e.RecipeId)
            .HasDatabaseName("supper_dishes_recipe_id_idx");
        builder.ToTable("supper_dishes", table =>
        {
            table.HasCheckConstraint("supper_dishes_role_check", "role IN ('main','side','dessert','appetizer','beverage')");
            table.HasCheckConstraint("supper_dishes_prepared_pair_check", "(prepared_on IS NULL AND prepared_at_utc IS NULL) OR (prepared_on IS NOT NULL AND prepared_at_utc IS NOT NULL)");
        });
    }
}

public sealed class SupperServingConfiguration : IEntityTypeConfiguration<SupperServing>
{
    public void Configure(EntityTypeBuilder<SupperServing> builder)
    {
        builder.ToTable("supper_servings", t =>
        {
            t.HasCheckConstraint("supper_servings_override_positive", "override_servings IS NULL OR override_servings > 0");
            t.HasCheckConstraint("supper_servings_inherited_positive", "inherited_servings IS NULL OR inherited_servings > 0");
        });
        builder.Property(x => x.Version).IsConcurrencyToken();
    }
}

public sealed class ScheduleRevisionStateConfiguration : IEntityTypeConfiguration<ScheduleRevisionState>
{
    public void Configure(EntityTypeBuilder<ScheduleRevisionState> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasColumnName("id").HasDefaultValue((short)1);
        builder.Property(e => e.Revision).HasColumnName("revision").HasDefaultValue(0L);
        builder.ToTable("schedule_revision_state", t =>
            t.HasCheckConstraint("schedule_revision_state_id_check", "id = 1"));
    }
}

public sealed class WeeklyPlanConfiguration : IEntityTypeConfiguration<WeeklyPlan>
{
    public void Configure(EntityTypeBuilder<WeeklyPlan> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(e => e.Status).HasConversion<short>();
        builder.HasIndex(e => e.WeekStartDate).IsUnique();
        builder.ToTable("weekly_plans");
    }
}
