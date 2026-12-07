using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class RecoveryPublicationConfiguration : IEntityTypeConfiguration<RecoveryPublication>
{
    public void Configure(EntityTypeBuilder<RecoveryPublication> builder)
    {
        builder.ToTable("recovery_publication", t =>
            t.HasCheckConstraint("recovery_publication_singleton", "id = 1"));
    }
}

public sealed class FamilyMemberConfiguration : IEntityTypeConfiguration<FamilyMember>
{
    public void Configure(EntityTypeBuilder<FamilyMember> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.BrowseViewMode)
            .HasDefaultValue("list");
        builder.Property(e => e.BrowseSortMode)
            .HasDefaultValue("alphabetical");
        builder.Property(e => e.CookingViewMode);
        builder.Property(e => e.ContrastMode)
            .HasColumnName("contrast_mode");
        builder.Property(e => e.CreatedAt)
            .HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt)
            .HasDefaultValueSql("NOW()");
        builder.ToTable("family_members", t =>
        {
            t.HasCheckConstraint(
                "CK_family_members_browse_view_mode",
                "browse_view_mode IN ('stack', 'list')");
            t.HasCheckConstraint(
                "CK_family_members_browse_sort_mode",
                "browse_sort_mode IN ('alphabetical', 'smart')");
            t.HasCheckConstraint(
                "CK_family_members_cooking_view_mode",
                "cooking_view_mode IS NULL OR cooking_view_mode IN ('step-by-step', 'all-steps')");
            t.HasCheckConstraint(
                "CK_family_members_contrast_mode",
                "contrast_mode IS NULL OR contrast_mode IN ('standard', 'high')");
        });
    }
}

public sealed class FeatureFlagOverrideConfiguration : IEntityTypeConfiguration<FeatureFlagOverride>
{
    public void Configure(EntityTypeBuilder<FeatureFlagOverride> builder)
    {
        builder.HasKey(value => new { value.MemberId, value.FlagKey });
        builder.Property(value => value.UpdatedAt).HasDefaultValueSql("NOW()");
        builder.HasOne(value => value.Member)
            .WithMany()
            .HasForeignKey(value => value.MemberId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("feature_flag_overrides");
    }
}

public sealed class FamilySettingConfiguration : IEntityTypeConfiguration<FamilySetting>
{
    public void Configure(EntityTypeBuilder<FamilySetting> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
        builder.Property(e => e.Value).HasColumnType("jsonb");
        builder.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
        builder.HasIndex(e => e.Key).IsUnique().HasDatabaseName("idx_family_settings_key");
        builder.ToTable("family_settings");
    }
}
