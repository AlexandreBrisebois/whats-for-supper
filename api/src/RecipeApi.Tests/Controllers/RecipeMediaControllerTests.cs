using System.Net;
using System.Net.Http.Headers;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Infrastructure;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public sealed class RecipeMediaControllerTests : IAsyncLifetime
{
    private static readonly byte[] CurrentHero = [1, 2, 3, 4];
    private static readonly byte[] ReplacementHero = [4, 3, 2, 1];

    private readonly Guid _recipeId = Guid.NewGuid();
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task Hero_IsServedWithAnEntityTagThatBrowsersMustRevalidate()
    {
        await SaveHeroAsync(CurrentHero);

        using var response = await GetHeroAsync();

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("image/webp", response.Content.Headers.ContentType?.MediaType);
        Assert.Equal(CurrentHero, await response.Content.ReadAsByteArrayAsync());
        AssertRevalidatable(response);
    }

    [Fact]
    public async Task UnchangedHero_IsNotSentAgain()
    {
        await SaveHeroAsync(CurrentHero);
        using var first = await GetHeroAsync();

        using var second = await GetHeroAsync(first.Headers.ETag);

        Assert.Equal(HttpStatusCode.NotModified, second.StatusCode);
        Assert.Empty(await second.Content.ReadAsByteArrayAsync());
        Assert.Equal(first.Headers.ETag, second.Headers.ETag);
        AssertRevalidatable(second);
    }

    [Fact]
    public async Task ReplacedHero_IsSentEvenWhenItHasTheSameLength()
    {
        await SaveHeroAsync(CurrentHero);
        using var first = await GetHeroAsync();
        await SaveHeroAsync(ReplacementHero);

        using var second = await GetHeroAsync(first.Headers.ETag);

        Assert.Equal(HttpStatusCode.OK, second.StatusCode);
        Assert.Equal(ReplacementHero, await second.Content.ReadAsByteArrayAsync());
        Assert.NotEqual(first.Headers.ETag, second.Headers.ETag);
    }

    [Fact]
    public async Task MissingHero_IsNotFoundWhateverTheBrowserHasCached()
    {
        using var response = await GetHeroAsync(new EntityTagHeaderValue("\"cached\""));

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Null(response.Headers.ETag);
    }

    private Task SaveHeroAsync(byte[] hero) =>
        _factory.Services.GetRequiredService<IRecipeStore>().SaveHeroImageAsync(_recipeId, new MemoryStream(hero));

    private async Task<HttpResponseMessage> GetHeroAsync(EntityTagHeaderValue? cached = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, $"/api/recipes/{_recipeId}/hero");
        if (cached is not null) request.Headers.IfNoneMatch.Add(cached);
        return await _client.SendAsync(request);
    }

    private static void AssertRevalidatable(HttpResponseMessage response)
    {
        Assert.NotNull(response.Headers.ETag);
        var cache = response.Headers.CacheControl!;
        Assert.Equal((true, TimeSpan.FromSeconds(60), true), (cache.Public, cache.MaxAge, cache.MustRevalidate));
        Assert.DoesNotContain("immutable", cache.ToString());
    }
}
