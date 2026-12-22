using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class DuplicateReviewDismissalConfiguration : IEntityTypeConfiguration<DuplicateReviewDismissal>
{
    public void Configure(EntityTypeBuilder<DuplicateReviewDismissal> builder)
    {
        builder.HasKey(e => new { e.RecipeAId, e.RecipeBId });
        builder.Property(e => e.DismissedAt).HasDefaultValueSql("NOW()");
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(e => e.RecipeAId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(e => e.RecipeBId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("duplicate_review_dismissals", table =>
        {
            table.HasCheckConstraint("CK_duplicate_review_dismissals_order", "recipe_a_id < recipe_b_id");
        });
    }
}
