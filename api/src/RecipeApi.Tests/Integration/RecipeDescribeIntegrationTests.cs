using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class RecipeDescribeIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["Tests:LocalRecipeStore"] = "true" });
        _client = _factory.CreateClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }


    [Fact]
    public async Task Describe_ValidBody_Returns200WithRecipeId()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/describe")
        {
            Content = JsonContent.Create(new { name = "Our family spaghetti", description = "Homemade tomato sauce with meatballs, slow-cooked for two hours" })
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var data = body.GetProperty("data");

        var id = data.GetProperty("id").GetString();
        Assert.True(Guid.TryParse(id, out _), $"Expected a valid GUID but got: {id}");
        Assert.Equal("Our family spaghetti", data.GetProperty("name").GetString());
    }

    [Fact]
    public async Task Describe_MissingName_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/recipes/describe", new
        {
            description = "No name provided"
        });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Describe_MissingDescription_Returns200()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/describe")
        {
            Content = JsonContent.Create(new { name = "No description provided" })
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
    }


    [Fact]
    public async Task GetStatus_StubRecipe_ReturnsPending()
    {
        using var createRequest = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/describe")
        {
            Content = JsonContent.Create(new { name = "Pending GOTO recipe", description = "A recipe that has not been synthesised yet" })
        };
        createRequest.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());
        var createResponse = await _client.SendAsync(createRequest);
        Assert.Equal(HttpStatusCode.OK, createResponse.StatusCode);

        var createBody = await createResponse.Content.ReadFromJsonAsync<JsonElement>();
        var recipeId = createBody.GetProperty("data").GetProperty("id").GetString();
        Assert.NotNull(recipeId);

        var statusResponse = await _client.GetAsync($"/api/recipes/{recipeId}/status");
        Assert.Equal(HttpStatusCode.OK, statusResponse.StatusCode);

        var statusBody = await statusResponse.Content.ReadFromJsonAsync<JsonElement>();
        var data = statusBody.GetProperty("data");

        Assert.Equal(recipeId, data.GetProperty("id").GetString());
        Assert.Equal("pending", data.GetProperty("status").GetString());
        Assert.Equal(0, data.GetProperty("imageCount").GetInt32());
        Assert.False(data.GetProperty("isSynthesized").GetBoolean());
    }

    [Fact]
    public async Task GetStatus_UnknownId_Returns404()
    {
        var unknownId = Guid.NewGuid();
        var response = await _client.GetAsync($"/api/recipes/{unknownId}/status");
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }


    [Fact]
    public async Task Describe_WithFamilyMemberHeader_PopulatesAddedByAndWritesRecipeInfo()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/describe")
        {
            Content = JsonContent.Create(new { name = "Our family spaghetti", description = "Homemade tomato sauce with meatballs" })
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());

        var response = await _client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var idStr = body.GetProperty("data").GetProperty("id").GetString();
        Assert.True(Guid.TryParse(idStr, out var recipeId));

        var recipe = await _db.Recipes.FindAsync(recipeId);
        Assert.NotNull(recipe);
        Assert.Equal(_factory.DefaultFamilyMemberId, recipe.AddedBy);
        Assert.NotEqual(default, recipe.CreatedAt);

        var store = _factory.Services.GetRequiredService<IRecipeStore>();
        Assert.True(await store.InfoExistsAsync(recipeId), $"recipe.info not found in store for {recipeId}");
        var info = await store.ReadInfoAsync(recipeId);
        Assert.NotNull(info);
        Assert.Equal(_factory.DefaultFamilyMemberId, info.AddedBy);
        Assert.Equal(0, info.ImageCount);
        Assert.Equal("Our family spaghetti", info.Name);
    }

    [Fact]
    public async Task Describe_WithoutFamilyMemberHeader_Returns400()
    {
        var response = await _client.PostAsJsonAsync("/api/recipes/describe", new
        {
            name = "Anonymous recipe",
            description = "No family member context"
        });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }
}
