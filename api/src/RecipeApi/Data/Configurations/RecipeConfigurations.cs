using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class RecipeConfiguration : IEntityTypeConfiguration<Recipe>
{
    public void Configure(EntityTypeBuilder<Recipe> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Rating)
            .HasConversion<short>();
        builder.ToTable("recipes", t =>
        {
            t.HasCheckConstraint("CK_recipes_rating", "rating >= 0 AND rating <= 3");
            t.HasCheckConstraint("recipes_servings_check", "servings IS NULL OR servings > 0");
            t.HasCheckConstraint("recipes_content_schema_version_check", "content_schema_version IN (2, 3)");
            t.HasCheckConstraint("recipes_hero_source_check", "hero_source IN ('none', 'user', 'ai')");
        });
        builder.Property(e => e.HeroSource)
            .HasDefaultValue("none");
        builder.Property(e => e.ContentSchemaVersion)
            .HasDefaultValue(2);
        builder.Property(e => e.ImageCount)
            .HasDefaultValue(0);
        builder.Property(e => e.RawMetadata)
            .HasColumnType("jsonb");
        builder.Property(e => e.CreatedAt)
            .HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt)
            .HasDefaultValueSql("NOW()");
        builder.HasOne(e => e.AddedByMember)
            .WithMany(m => m.Recipes)
            .HasForeignKey(e => e.AddedBy)
            .OnDelete(DeleteBehavior.SetNull);

        builder.HasQueryFilter(e => e.DeletedAt == null);

        builder.HasIndex(e => e.CreatedAt)
            .IsDescending(true)
            .HasDatabaseName("idx_recipes_created_at_desc");
        builder.HasIndex(e => e.AddedBy)
            .HasDatabaseName("idx_recipes_added_by")
            .HasFilter("added_by IS NOT NULL");
    }
}

public sealed class RecipePhysicalDeletionConfiguration : IEntityTypeConfiguration<RecipePhysicalDeletion>
{
    public void Configure(EntityTypeBuilder<RecipePhysicalDeletion> builder)
    {
        builder.HasIndex(x => x.OperationId)
            .IsUnique()
            .HasDatabaseName("recipe_physical_deletions_operation_id_idx");
        builder.ToTable("recipe_physical_deletions", table =>
        {
            table.HasCheckConstraint("recipe_physical_deletions_kind_check", "kind IN ('purge', 'delete', 'failed-capture')");
            table.HasCheckConstraint("recipe_physical_deletions_receipt_check", "(files_delivered_at IS NOT NULL OR files_removed IS NULL) AND (completed_at IS NULL OR files_delivered_at IS NOT NULL)");
        });
    }
}

public sealed class RecipeFilePublicationConfiguration : IEntityTypeConfiguration<RecipeFilePublication>
{
    public void Configure(EntityTypeBuilder<RecipeFilePublication> builder)
    {
        builder.HasKey(x => new { x.RecipeId, x.OperationId });
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(x => x.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class StructuredRecipeOperationConfiguration : IEntityTypeConfiguration<StructuredRecipeOperation>
{
    public void Configure(EntityTypeBuilder<StructuredRecipeOperation> builder)
    {
        builder.HasKey(x => new { x.RecipeId, x.OperationId });
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(x => x.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
    }
}

public sealed class RecipeRepairIntentConfiguration : IEntityTypeConfiguration<RecipeRepairIntent>
{
    public void Configure(EntityTypeBuilder<RecipeRepairIntent> builder)
    {
        builder.HasKey(e => e.Id);
    }
}

public sealed class RecipeImportReportConfiguration : IEntityTypeConfiguration<RecipeImportReport>
{
    public void Configure(EntityTypeBuilder<RecipeImportReport> builder)
    {
        builder.HasKey(e => e.RecipeId);
        builder.Property(e => e.Reasons).HasColumnType("text[]");
        builder.Property(e => e.Status)
            .HasConversion(
                status => ToDatabaseStatus(status),
                value => FromDatabaseStatus(value));
        builder.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
        builder.HasOne(e => e.Recipe)
            .WithOne()
            .HasForeignKey<RecipeImportReport>(e => e.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasOne(e => e.Reporter)
            .WithMany()
            .HasForeignKey(e => e.ReportedBy)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasOne(e => e.Updater)
            .WithMany()
            .HasForeignKey(e => e.UpdatedBy)
            .OnDelete(DeleteBehavior.SetNull);
        builder.HasIndex(e => e.Status)
            .HasDatabaseName("idx_recipe_import_reports_status");
        builder.ToTable("recipe_import_reports", table =>
        {
            table.HasCheckConstraint(
                "CK_recipe_import_reports_reasons_nonempty",
                "cardinality(reasons) > 0");
            table.HasCheckConstraint(
                "CK_recipe_import_reports_reasons_allowed_unique",
                "reasons <@ ARRAY['ingredients', 'steps', 'duplicate']::text[] AND cardinality(reasons) = (CASE WHEN reasons @> ARRAY['ingredients']::text[] THEN 1 ELSE 0 END + CASE WHEN reasons @> ARRAY['steps']::text[] THEN 1 ELSE 0 END + CASE WHEN reasons @> ARRAY['duplicate']::text[] THEN 1 ELSE 0 END)");
            table.HasCheckConstraint(
                "CK_recipe_import_reports_status",
                "status IN ('reported', 'reimporting', 'reimport_failed', 'ready_to_review', 'duplicate_detected')");
        });
    }

    private static string ToDatabaseStatus(RecipeImportReportStatus status) => status switch
    {
        RecipeImportReportStatus.Reported => "reported",
        RecipeImportReportStatus.Reimporting => "reimporting",
        RecipeImportReportStatus.ReimportFailed => "reimport_failed",
        RecipeImportReportStatus.ReadyToReview => "ready_to_review",
        RecipeImportReportStatus.DuplicateDetected => "duplicate_detected",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, null)
    };

    private static RecipeImportReportStatus FromDatabaseStatus(string value) => value switch
    {
        "reported" => RecipeImportReportStatus.Reported,
        "reimporting" => RecipeImportReportStatus.Reimporting,
        "reimport_failed" => RecipeImportReportStatus.ReimportFailed,
        "ready_to_review" => RecipeImportReportStatus.ReadyToReview,
        "duplicate_detected" => RecipeImportReportStatus.DuplicateDetected,
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null)
    };
}
