using System.Net;
using System.Text;
using System.Text.Json;
using FsCheck;
using FsCheck.Xunit;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public class WebAcquisitionAgentTests
{

    public class FakeHttpMessageHandler : HttpMessageHandler
    {
        private readonly Func<HttpRequestMessage, HttpResponseMessage> _handler;

        public FakeHttpMessageHandler(Func<HttpRequestMessage, HttpResponseMessage> handler)
            => _handler = handler;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
            => Task.FromResult(_handler(request));
    }

    private static FakeHttpMessageHandler CreateHandler(string htmlContent, string targetUrl)
    {
        return new FakeHttpMessageHandler(req =>
        {
            if (req.RequestUri?.ToString() == targetUrl)
            {
                var response = new HttpResponseMessage(HttpStatusCode.OK);
                try
                {
                    response.Content = new StringContent(htmlContent, Encoding.UTF8, "text/html");
                    return response;
                }
                catch
                {
                    response.Dispose();
                    throw;
                }
            }
            return new HttpResponseMessage(HttpStatusCode.NotFound);
        });
    }

    private static (WebAcquisitionAgent agent, InMemoryStorageProvider storage, RecipeRepository repo) CreateSut(
        RecipeApi.Data.RecipeDbContext db,
        HttpClient httpClient,
        Guid recipeId,
        string aiJsonResponse)
    {
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);
        db.Recipes.Add(new Recipe { Id = recipeId });
        db.SaveChanges();
        repo.SaveInfoAsync(new RecipeInfo { Id = recipeId }, default).GetAwaiter().GetResult();

        var chatClientMock = new Mock<IChatClient>();
        chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, aiJsonResponse)));

        var promptRepoMock = new Mock<IPromptRepository>();
        promptRepoMock
            .Setup(p => p.GetPrompt(It.IsAny<PromptType>()))
            .Returns("Extract context from HTML.");

        var agent = new WebAcquisitionAgent(
            chatClientMock.Object,
            repo,
            promptRepoMock.Object,
            httpClient,
            new Mock<ILogger<WebAcquisitionAgent>>().Object,
            db,
            new SystemClock());

        return (agent, storage, repo);
    }

    private static WorkflowTask MakeTask(Guid recipeId, string url)
        => new() { Payload = $"{{\"recipeId\": \"{recipeId}\", \"url\": \"{url}\"}}" };


    [Fact]
    public async Task ProcessUrlAsync_DoesNotWriteRecipeJson()
    {
        var recipeId = Guid.NewGuid();
        const string url = "https://example.com/recipe";
        const string html = "<html><body><h1>Test Recipe</h1></body></html>";
        const string aiResponse = "{\"name\": \"Test Recipe\", \"heroImageUrl\": null}";

        await using var db = RecipeApi.Tests.Infrastructure.TestDbContextFactory.Create();
        using var handler = CreateHandler(html, url);
        using var httpClient = new HttpClient(handler, disposeHandler: false);
        var (agent, storage, _) = CreateSut(db, httpClient, recipeId, aiResponse);

        await agent.ExecuteAsync(MakeTask(recipeId, url), CancellationToken.None);

        var recipeJson = await storage.LoadAsync("recipes", $"{recipeId}/recipe.json");
        Assert.Null(recipeJson);
    }

    [Fact]
    public async Task ProcessUrlAsync_WritesContentHtml()
    {
        var recipeId = Guid.NewGuid();
        const string url = "https://example.com/recipe";
        const string html = "<html><body><h1>Test Recipe</h1></body></html>";
        const string aiResponse = "{\"name\": \"Test Recipe\", \"heroImageUrl\": null}";

        await using var db = RecipeApi.Tests.Infrastructure.TestDbContextFactory.Create();
        using var handler = CreateHandler(html, url);
        using var httpClient = new HttpClient(handler, disposeHandler: false);
        var (agent, storage, _) = CreateSut(db, httpClient, recipeId, aiResponse);

        await agent.ExecuteAsync(MakeTask(recipeId, url), CancellationToken.None);

        var contentHtml = await storage.LoadAsync("recipes", $"{recipeId}/original/content.html");
        Assert.NotNull(contentHtml);
        Assert.Equal(html, Encoding.UTF8.GetString(contentHtml));
    }

    [Fact]
    public async Task ProcessUrlAsync_SetsSourceUrlInRecipeInfo()
    {
        var recipeId = Guid.NewGuid();
        const string url = "https://example.com/recipe";
        const string html = "<html><body><h1>Test Recipe</h1></body></html>";
        const string aiResponse = "{\"name\": \"Test Recipe\", \"heroImageUrl\": null}";

        await using var db = RecipeApi.Tests.Infrastructure.TestDbContextFactory.Create();
        using var handler = CreateHandler(html, url);
        using var httpClient = new HttpClient(handler, disposeHandler: false);
        var (agent, _, repo) = CreateSut(db, httpClient, recipeId, aiResponse);

        await agent.ExecuteAsync(MakeTask(recipeId, url), CancellationToken.None);

        var info = await repo.GetInfoAsync(recipeId, CancellationToken.None);
        Assert.Equal(url, info.SourceUrl);
    }


    [Property(MaxTest = 100)]
    public bool RecipeJson_NeverContainsRawHtml_AfterWebAcquisitionAgent(
        NonNull<string> htmlContent,
        NonEmptyString recipeName)
    {
        var recipeId = Guid.NewGuid();
        const string url = "https://example.com/recipe";

        var aiResponse = JsonSerializer.Serialize(
            new { name = recipeName.Get, heroImageUrl = (string?)null },
            new JsonSerializerOptions
            {
                Encoder = System.Text.Encodings.Web.JavaScriptEncoder.Default
            });

        using var db = RecipeApi.Tests.Infrastructure.TestDbContextFactory.Create();
        using var handler = CreateHandler(htmlContent.Get, url);
        using var httpClient = new HttpClient(handler, disposeHandler: false);
        var (agent, storage, _) = CreateSut(db, httpClient, recipeId, aiResponse);


        agent.ExecuteAsync(MakeTask(recipeId, url), CancellationToken.None).GetAwaiter().GetResult();

        var recipeJsonBytes = storage.LoadAsync("recipes", $"{recipeId}/recipe.json").GetAwaiter().GetResult();
        if (recipeJsonBytes == null)
        {
            return true;
        }

        var recipeJsonStr = Encoding.UTF8.GetString(recipeJsonBytes);
        try
        {
            using var doc = JsonDocument.Parse(recipeJsonStr);
            return !doc.RootElement.TryGetProperty("rawHtml", out _);
        }
        catch (JsonException)
        {
            return true;
        }
    }
}
