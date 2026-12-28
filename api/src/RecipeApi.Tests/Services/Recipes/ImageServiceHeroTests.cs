using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Tests.Services.Agents;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Services.Recipes;

public sealed class ImageServiceHeroTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "wfs-image-hero-" + Guid.NewGuid().ToString("N"));
    private readonly LocalRecipeStore _store;
    private readonly ImageService _service;

    public ImageServiceHeroTests()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["DataRoot"] = _root })
            .Build();
        _store = new LocalRecipeStore(
            new RecipesRootResolver(new DataRootResolver(config), config),
            NullLogger<LocalRecipeStore>.Instance);
        _service = new ImageService(_store, NullLogger<ImageService>.Instance);
    }

    public void Dispose()
    {
        if (Directory.Exists(_root))
        {
            Directory.Delete(_root, recursive: true);
        }
    }

    [Fact]
    public async Task ReplaceHeroImageAsync_WritesOnlyHeroWebpWithoutHeroMaster()
    {
        var recipeId = Guid.NewGuid();
        var generated = TestHeroPictures.Jpeg(SKColors.Orange, 1200, 1200);

        var hero = await _service.ReplaceHeroImageAsync(recipeId, generated, CancellationToken.None);

        var recipeDir = Path.Combine(_root, "recipes", recipeId.ToString());
        var heroPath = Path.Combine(recipeDir, "hero.webp");
        var originalDir = Path.Combine(recipeDir, "original");

        Assert.True(File.Exists(heroPath));
        Assert.Equal(hero.Bytes, await File.ReadAllBytesAsync(heroPath));
        TestHeroPictures.AssertSavedHero(hero.Bytes, 1024, 1024, SKColors.Orange);
        Assert.True(!Directory.Exists(originalDir) || Directory.GetFiles(originalDir, "hero-master.*").Length == 0);
    }
}
