using RecipeApi.Tests.Infrastructure;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class DemoShowcaseLoopPostgresTests
{
    [PostgresTheory]
    [InlineData("override")]
    [InlineData("membership")]
    [InlineData("canonical-v2")]
    public async Task CurrentDemo4_CapturesFoodAuthorityWithExplicitDispositions(string owner)
    {
        using var scope = app.Services.CreateScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<RecipeDbContext>();
        var recipe = new Recipe { Name = "Legacy boundary", AddedBy = app.DefaultFamilyMemberId };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        if (owner == "override")
        {
            db.HouseholdFoodOverrides.Add(ProtectedClear());
            await db.SaveChangesAsync();
        }
        if (owner == "membership")
        {
            var bytes = await File.ReadAllBytesAsync(Path.Combine(DeploymentCalendarPostgresTests.RepositoryRoot(),
                "api/src/RecipeApi.Tests/Fixtures/food-vocabulary-three-anchor-v1.json"));
            await services.GetRequiredService<FoodVocabularyStore>().PublishReviewedAsync(bytes, null, Guid.NewGuid(), "legacy-demo-reject");
        }
        if (owner == "canonical-v2")
        {
            var authority = await services.GetRequiredService<FoodVocabularyStore>().CaptureAuthorityAsync(null);
            var (content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
                recipe.Id, """{"@context":"https://schema.org/","@type":"Recipe","name":"Legacy boundary","inLanguage":"en","recipeIngredient":["salt"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-salt","name":"salt"}],"tool":[],"recipeInstructions":[]}""", null, authority, Guid.NewGuid(), "unknown");
            recipe.StructuredContent = System.Text.Json.JsonSerializer.Serialize(content, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
            recipe.FoodMappingEvidence = evidence;
            await db.SaveChangesAsync();
            await services.GetRequiredService<StructuredRecipeContentStore>().EditAsync(recipe.Id, content.SourceRevision,
                Guid.NewGuid(), new RecipeApi.Dto.UpdateRecipeDto { ExpectedContentRevision = content.ContentRevision, Name = "Structured boundary" });
            Assert.NotEmpty(await db.StructuredRecipeOperations.ToArrayAsync());
        }
        var before = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipe.Id);
        await services.GetRequiredService<ManagementService>().CaptureDemoStateAsync();
        var selected = SelectedBaseline(scope);
        var manifest = System.Text.Json.JsonSerializer.Deserialize<RecoveryManifest>(
            await File.ReadAllTextAsync(Path.Combine(selected, "manifest.json")), JsonDefaults.CamelCase)!;
        Assert.Equal(4, manifest.Version);
        Assert.Contains("household_food_overrides", manifest.Tables);
        Assert.Contains(manifest.Files, x => x.Path == "vocabulary/index.json");
        Assert.Contains(manifest.Files, x => x.Path == "vocabulary/history-observations.json");
        var after = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipe.Id);
        Assert.Equal((before.StructuredContent, before.FoodMappingEvidence), (after.StructuredContent, after.FoodMappingEvidence));
        Assert.Equal(owner == "override" ? 1 : 0, await db.HouseholdFoodOverrides.CountAsync());
        Assert.Equal(owner == "membership", await db.FamilySettings.AnyAsync(x => x.Key == "food_vocabulary_publication"));
    }

    [PostgresFact]
    public async Task CurrentDemo4_RechecksActualOverrideOwnerAfterWritersDrain()
    {
        using var scope = app.Services.CreateScope();
        var services = scope.ServiceProvider;
        var db = services.GetRequiredService<RecipeDbContext>();
        var recipe = new Recipe { Name = "Captured food-free recipe", AddedBy = app.DefaultFamilyMemberId };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        await services.GetRequiredService<ManagementService>().CaptureDemoStateAsync();
        var baseline = SelectedBaseline(scope);
        recipe.Name = "Later human recipe name";
        await db.SaveChangesAsync();
        var retained = ProtectedClear();
        var checkpoint = new AddOverrideAtStage(async () =>
        {
            db.HouseholdFoodOverrides.Add(retained);
            await db.SaveChangesAsync();
        });
        var recovery = new RecoverySnapshotService(db, services.GetRequiredService<RecipesRootResolver>(),
            services.GetRequiredService<DataRootResolver>(), services.GetRequiredService<IConfiguration>(),
            services.GetRequiredService<IClock>(), services.GetRequiredService<RecoveryBoundary>(),
            services.GetRequiredService<FoodVocabularyStore>(), services.GetRequiredService<HouseholdFoodOverrideStore>(), checkpoint, services.GetRequiredService<DemoModeOptions>());
        await Assert.ThrowsAsync<RecoveryDestinationConflictException>(() => recovery.RestoreDemoAsync(null, default));
        Assert.True(checkpoint.Applied);
        Assert.Equal("Later human recipe name", (await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipe.Id)).Name);
        Assert.Equal(retained.Id, (await db.HouseholdFoodOverrides.AsNoTracking().SingleAsync()).Id);
        Assert.Equal(baseline, SelectedBaseline(scope));
        Assert.False(File.Exists(Path.Combine(services.GetRequiredService<RecipesRootResolver>().BaseRoot, ".recovery-journal.json")));
    }

    [PostgresFact]
    public async Task CurrentDemo4_InvalidCurrentEvidenceCannotPublishBaseline()
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.Recipes.Add(new Recipe { Name = "Invalid evidence", FoodMappingEvidence = "{}", AddedBy = app.DefaultFamilyMemberId });
        await db.SaveChangesAsync();
        await Assert.ThrowsAsync<InvalidDataException>(() => scope.ServiceProvider.GetRequiredService<ManagementService>().CaptureDemoStateAsync());
        Assert.False(File.Exists(Path.Combine(scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root, "demo", "current")));
        Assert.Equal("{}", (await db.Recipes.AsNoTracking().SingleAsync()).FoodMappingEvidence);
    }

    private static HouseholdFoodOverride ProtectedClear()
    {
        var at = DateTimeOffset.Parse("2026-11-13T16:00:00Z");
        return new()
        {
            Id = Guid.NewGuid(),
            Revision = "original-opaque",
            FallbackKey = "onion",
            ShoppingName = null,
            ProtectedFields = ["shoppingName"],
            PresentationSequence = "1",
            CreatedAt = at,
            UpdatedAt = at
        };
    }

    private sealed class AddOverrideAtStage(Func<Task> mutation) : IRecoveryCheckpoint
    {
        public bool Applied { get; private set; }
        public async Task ReachedAsync(string name, CancellationToken ct)
        {
            if (name != "staged") return;
            await mutation();
            Applied = true;
        }
    }
}
