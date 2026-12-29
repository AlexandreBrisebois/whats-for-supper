using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class AgentSuggestionConfiguration : IEntityTypeConfiguration<AgentSuggestion>
{
    public void Configure(EntityTypeBuilder<AgentSuggestion> builder)
    {
        builder.HasKey(x => new { x.AgentId, x.RecipeId });
        builder.Property(x => x.AgentId).HasColumnName("agent_id").HasMaxLength(64).IsRequired();
        builder.Property(x => x.RecipeId).HasColumnName("recipe_id").IsRequired();
        builder.Property(x => x.Intent).HasColumnName("intent").HasConversion<short>().IsRequired();
        builder.Property(x => x.Priority).HasColumnName("priority");
        builder.Property(x => x.CreatedAt).HasColumnName("created_at").IsRequired();
        builder.Property(x => x.UpdatedAt).HasColumnName("updated_at").IsRequired();
        builder.Property(x => x.ExpiresAt).HasColumnName("expires_at").IsRequired();

        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(x => x.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasIndex(x => new { x.ExpiresAt, x.Intent, x.Priority, x.CreatedAt, x.RecipeId })
            .HasDatabaseName("idx_agent_suggestions_active");

        builder.ToTable("agent_suggestions", table =>
            table.HasCheckConstraint(
                "agent_suggestions_intent_priority_check",
                "(intent = 0 AND priority IS NOT NULL) OR (intent IN (1, 2) AND priority IS NULL)"));
    }
}
