using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class GroceryExtraOccurrenceConfiguration : IEntityTypeConfiguration<GroceryExtraOccurrence>
{
    public void Configure(EntityTypeBuilder<GroceryExtraOccurrence> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
        builder.Property(e => e.LineageId).HasColumnName("lineage_id");
        builder.Property(e => e.PredecessorId).HasColumnName("predecessor_id");
        builder.Property(e => e.WeekStartDate).HasColumnName("week_start_date");
        builder.Property(e => e.Name).HasColumnName("name");
        builder.Property(e => e.CreationName).HasColumnName("creation_name");
        builder.Property(e => e.NormalizedKey).HasColumnName("normalized_key");
        builder.Property(e => e.GrocerySection).HasColumnName("grocery_section");
        builder.Property(e => e.Checked).HasColumnName("checked");
        builder.Property(e => e.RemovedAt).HasColumnName("removed_at");
        builder.Property(e => e.Version).HasColumnName("version").HasDefaultValue(1).IsConcurrencyToken();
        builder.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
        builder.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("NOW()");
        builder.HasIndex(e => new { e.LineageId, e.WeekStartDate }).IsUnique();
        builder.HasIndex(e => e.PredecessorId).IsUnique().HasFilter("predecessor_id IS NOT NULL");
        builder.HasOne<GroceryExtraOccurrence>()
            .WithMany()
            .HasForeignKey(e => e.PredecessorId)
            .OnDelete(DeleteBehavior.Restrict);
        builder.ToTable("grocery_extra_occurrences", table =>
        {
            table.HasCheckConstraint("grocery_extra_occurrences_monday", "EXTRACT(ISODOW FROM week_start_date) = 1");
            table.HasCheckConstraint("grocery_extra_occurrences_version", "version >= 1");
            table.HasCheckConstraint("grocery_extra_occurrences_name", "char_length(btrim(name)) >= 1 AND char_length(btrim(name)) <= 200");
            table.HasCheckConstraint("grocery_extra_occurrences_section", "grocery_section IN ('Produce','Meat','Seafood','Dairy & Eggs','Frozen','Bakery','Pantry','Beverages','Deli','Grocery')");
        });
    }
}
