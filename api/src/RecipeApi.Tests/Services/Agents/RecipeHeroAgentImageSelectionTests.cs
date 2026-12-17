using System.Net;
using System.Text;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public class RecipeHeroAgentImageSelectionTests
{
    private const string ThoughtImage = """{"thought":true,"inlineData":{"mimeType":"image/jpeg","data":"AQID"}}""";
    private static readonly string FinalImage = """{"inlineData":{"mimeType":"image/jpeg","data":"BAUG"}}""".Replace("BAUG", TestHeroPictures.Base64);

    [Fact]
    public async Task CreateHeroImage_SavesFinalImageInsteadOfEarlierThoughtImage()
    {
        var saved = new List<byte[]>();

        await GenerateAsync($"{ThoughtImage},{FinalImage}", saved);

        TestHeroPictures.AssertSavedHero(Assert.Single(saved), 64, 64, SkiaSharp.SKColors.Green);
    }

    [Fact]
    public async Task CreateHeroImage_FailsWithoutSavingWhenOnlyThoughtImageIsReturned()
    {
        var saved = new List<byte[]>();

        await Assert.ThrowsAsync<InvalidDataException>(() => GenerateAsync(ThoughtImage, saved));

        Assert.Empty(saved);
    }

    private static async Task GenerateAsync(string parts, List<byte[]> saved)
    {
        var recipeId = Guid.NewGuid();
        var store = new Mock<IRecipeStore>();
        store.Setup(s => s.ReadInfoAsync(recipeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RecipeInfo { Id = recipeId, ImageCount = 0 });
        store.Setup(s => s.ReadRecipeJsonAsync(recipeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync("""{"name":"Soup"}""");
        store.Setup(s => s.SaveHeroImageAsync(recipeId, It.IsAny<Stream>(), It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, Stream source, CancellationToken ct) =>
            {
                using var copy = new MemoryStream();
                await source.CopyToAsync(copy, ct);
                saved.Add(copy.ToArray());
            });
        using var handler = new ResponseHandler($$$"""{"candidates":[{"content":{"parts":[{{{parts}}}]}}]}""");
        using var db = TestDbContextFactory.Create();
        var agent = TestHeroAgent.Create(db, store.Object, DemoAiBoundaryTests.Config(demo: false), handler);

        await agent.CreateHeroImageAsync(recipeId);
    }

    private sealed class ResponseHandler(string body) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct) =>
            Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
    }
}
