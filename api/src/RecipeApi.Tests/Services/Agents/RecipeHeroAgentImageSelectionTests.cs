using System.Net;
using System.Text;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Agents;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public class RecipeHeroAgentImageSelectionTests
{
    private const string ThoughtImage = """{"thought":true,"inlineData":{"mimeType":"image/jpeg","data":"AQID"}}""";
    private const string FinalImage = """{"inlineData":{"mimeType":"image/jpeg","data":"BAUG"}}""";

    [Fact]
    public async Task CreateHeroImage_SavesFinalImageInsteadOfEarlierThoughtImage()
    {
        var saved = await GenerateAsync($"{ThoughtImage},{FinalImage}");

        Assert.Equal([4, 5, 6], Assert.Single(saved));
    }

    [Fact]
    public async Task CreateHeroImage_SavesNothingWhenOnlyThoughtImageIsReturned()
    {
        var saved = await GenerateAsync(ThoughtImage);

        Assert.Empty(saved);
    }

    private static async Task<List<byte[]>> GenerateAsync(string parts)
    {
        var recipeId = Guid.NewGuid();
        var saved = new List<byte[]>();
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
        var agent = new RecipeHeroAgent(store.Object, DemoAiBoundaryTests.Config(demo: false),
            NullLogger<RecipeHeroAgent>.Instance, new DemoAiBoundaryTests.ClientFactory(handler));

        await agent.CreateHeroImageAsync(recipeId);

        return saved;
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
