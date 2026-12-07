using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using RecipeApi.Models;

namespace RecipeApi.Data.Configurations;

public sealed class RecipeVoteConfiguration : IEntityTypeConfiguration<RecipeVote>
{
    public void Configure(EntityTypeBuilder<RecipeVote> builder)
    {
        builder.HasKey(e => new { e.RecipeId, e.FamilyMemberId });

        builder.Property(e => e.Vote)
            .HasConversion<short>();

        builder.ToTable("recipe_votes", t =>
            t.HasCheckConstraint("CK_recipe_votes_vote", "vote >= 1 AND vote <= 2"));

        builder.HasOne(e => e.Recipe)
            .WithMany()
            .HasForeignKey(e => e.RecipeId)
            .IsRequired(false)
            .OnDelete(DeleteBehavior.Cascade);

        builder.HasOne(e => e.FamilyMember)
            .WithMany()
            .HasForeignKey(e => e.FamilyMemberId)
            .OnDelete(DeleteBehavior.Cascade);

        builder.Property(e => e.VotedAt)
            .HasDefaultValueSql("NOW()");

        builder.HasIndex(e => e.RecipeId)
            .HasDatabaseName("idx_recipe_votes_recipe_id");
        builder.HasIndex(e => e.FamilyMemberId)
            .HasDatabaseName("idx_recipe_votes_family_member_id");
    }
}

public sealed class VotingRoundStateConfiguration : IEntityTypeConfiguration<VotingRoundState>
{
    public void Configure(EntityTypeBuilder<VotingRoundState> builder)
    {
        builder.HasKey(x => x.Id);
    }
}

public sealed class WeeklyHouseholdInterestConfiguration : IEntityTypeConfiguration<WeeklyHouseholdInterest>
{
    public void Configure(EntityTypeBuilder<WeeklyHouseholdInterest> builder)
    {
        builder.HasKey(x => new { x.WeekStartDate, x.RecipeId });
        builder.HasOne<Recipe>()
            .WithMany()
            .HasForeignKey(x => x.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("weekly_household_interest", table =>
        {
            table.HasCheckConstraint("weekly_interest_positive", "positive_count > 0");
            table.HasCheckConstraint("weekly_interest_monday", "EXTRACT(ISODOW FROM week_start_date) = 1");
        });
    }
}

public sealed class RecipeMatchConfiguration : IEntityTypeConfiguration<RecipeMatch>
{
    public void Configure(EntityTypeBuilder<RecipeMatch> builder)
    {
        builder.HasKey(v => v.RecipeId);
        builder.ToView("vw_recipe_matches");
    }
}

public sealed class DiscoveryRecipeConfiguration : IEntityTypeConfiguration<DiscoveryRecipe>
{
    public void Configure(EntityTypeBuilder<DiscoveryRecipe> builder)
    {
        builder.ToView("vw_discovery_recipes");
    }
}

public sealed class RecipeSearchDocumentConfiguration : IEntityTypeConfiguration<RecipeSearchDocument>
{
    public void Configure(EntityTypeBuilder<RecipeSearchDocument> builder)
    {
        builder.HasKey(e => e.RecipeId);
        builder.Property(e => e.SearchMetadata).HasColumnType("jsonb");
        builder.Property(e => e.IndexStatus).HasDefaultValue("pending");
        builder.Property(e => e.EmbeddingStatus).HasDefaultValue("pending");
        builder.HasIndex(e => e.DocumentText)
            .HasDatabaseName("idx_recipe_search_documents_document_trgm")
            .HasMethod("gin")
            .HasFilter("index_status = 'ready'")
            .HasOperators("gin_trgm_ops");
        builder.HasOne(e => e.Recipe)
            .WithOne()
            .HasForeignKey<RecipeSearchDocument>(e => e.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.ToTable("recipe_search_documents", table =>
        {
            table.HasCheckConstraint("CK_recipe_search_documents_index_status", "index_status IN ('pending', 'indexing', 'ready', 'failed')");
            table.HasCheckConstraint("CK_recipe_search_documents_embedding_status", "embedding_status IN ('pending', 'indexing', 'ready', 'failed')");
        });
    }
}

public sealed class RecipeSearchFilterStateConfiguration : IEntityTypeConfiguration<RecipeSearchFilterState>
{
    public void Configure(EntityTypeBuilder<RecipeSearchFilterState> builder)
    {
        builder.HasKey(e => e.Id);
        builder.Property(e => e.CuisinePayload).HasColumnType("jsonb");
        builder.ToTable("recipe_search_filter_state", table =>
            table.HasCheckConstraint("CK_recipe_search_filter_state_singleton", "id = 1"));
    }
}

public sealed class RecipeSearchAffinityFactConfiguration : IEntityTypeConfiguration<RecipeSearchAffinityFact>
{
    public void Configure(EntityTypeBuilder<RecipeSearchAffinityFact> builder)
    {
        builder.HasKey(e => e.RecipeId);
        builder.HasOne(e => e.Recipe)
            .WithOne()
            .HasForeignKey<RecipeSearchAffinityFact>(e => e.RecipeId)
            .OnDelete(DeleteBehavior.Cascade);
        builder.HasIndex(e => e.GeneratedAt).HasDatabaseName("idx_recipe_search_affinity_facts_generated_at");
        builder.ToTable("recipe_search_affinity_facts");
    }
}
