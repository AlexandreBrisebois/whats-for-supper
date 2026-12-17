using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Tests.Services.Agents;
using SkiaSharp;
using Xunit;

namespace RecipeApi.Tests.Services;

public class HeroNormalizationTests
{
    [Theory]
    [InlineData(2048, 2048, 1024, 1024)]
    [InlineData(2048, 1536, 1024, 1024)]
    [InlineData(1024, 1024, 1024, 1024)]
    [InlineData(1200, 896, 896, 896)]
    [InlineData(640, 640, 640, 640)]
    public async Task Hero_IsSquareCappedAt1024AndNeverUpscaled(int width, int height, int expectedWidth, int expectedHeight)
    {
        byte[]? saved = null;
        byte[]? master = null;
        var store = new Mock<IRecipeStore>();
        store.Setup(s => s.SaveHeroImageAsync(It.IsAny<Guid>(), It.IsAny<Stream>(), It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, Stream source, CancellationToken ct) =>
            {
                using var copy = new MemoryStream();
                await source.CopyToAsync(copy, ct);
                saved = copy.ToArray();
            });
        store.Setup(s => s.SaveHeroMasterAsync(It.IsAny<Guid>(), It.IsAny<string>(), It.IsAny<Stream>(), It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, string _, Stream source, CancellationToken ct) =>
            {
                using var copy = new MemoryStream();
                await source.CopyToAsync(copy, ct);
                master = copy.ToArray();
            });
        var images = new ImageService(store.Object, NullLogger<ImageService>.Instance);

        var generated = TestHeroPictures.Jpeg(SKColors.Orange, width, height);

        await images.ReplaceHeroImageAsync(Guid.NewGuid(), generated, CancellationToken.None);

        Assert.Equal(generated, master);
        TestHeroPictures.AssertSavedHero(saved, expectedWidth, expectedHeight, SKColors.Orange);
    }
}
