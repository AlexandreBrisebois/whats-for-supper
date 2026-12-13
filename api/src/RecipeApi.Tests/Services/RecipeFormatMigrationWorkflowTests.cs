using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

/// <summary>Coverage for the one-time, deprecated recipe-format-migration workflow.</summary>
public sealed class RecipeFormatMigrationWorkflowTests
{
    private static Recipe Legacy(string name, string rawMetadata, string ingredients) => new()
    {
        Id = Guid.NewGuid(),
        Name = name,
        IsReady = true,
        RawMetadata = rawMetadata,
        Ingredients = ingredients,
    };

    private static MigrateRecipeFormatProcessor Processor(IServiceProvider services) =>
        new(services.GetRequiredService<RecipeFormatMigrator>());

    [Fact]
    public async Task Processor_UpgradesLeftBehindRecipesAndReportsTheOnesItCannot()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        var good = Legacy("Chili", """{"recipeIngredient":["500 g beef"]}""", """["500 g beef"]""");
        // Valid to the database, but nested past the JSON reader's depth limit.
        var bad = Legacy("Broken", $$"""{"nested":{{new string('[', 100)}}{{new string(']', 100)}}}""", """["1 egg"]""");
        using (var seed = factory.Services.CreateScope())
        {
            var db = seed.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(good, bad);
            await db.SaveChangesAsync();
            await seed.ServiceProvider.GetRequiredService<FoodVocabularySeeder>().EnsureSeededAsync();
        }

        using (var run = factory.Services.CreateScope())
        {
            var failure = await Assert.ThrowsAsync<InvalidOperationException>(
                () => Processor(run.ServiceProvider).ExecuteAsync(new WorkflowTask(), CancellationToken.None));
            Assert.Contains(bad.Id.ToString("D"), failure.Message, StringComparison.Ordinal);
        }

        using var verify = factory.Services.CreateScope();
        var saved = verify.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Equal(2, StructuredRecipeContentStore.Read(await saved.Recipes.AsNoTracking().SingleAsync(x => x.Id == good.Id))!.ContentSchemaVersion);
        Assert.Null((await saved.Recipes.AsNoTracking().SingleAsync(x => x.Id == bad.Id)).StructuredContent);
    }

    [Fact]
    public void Workflow_IsBundledAsADeprecatedOneTimeJob()
    {
        var yaml = File.ReadAllText(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(),
            "api/src/RecipeApi/Workflows/recipe-format-migration.yaml"));

        Assert.StartsWith("# DEPRECATED", yaml, StringComparison.Ordinal);
        Assert.Contains("processor: MigrateRecipeFormat", yaml, StringComparison.Ordinal);
    }
}
