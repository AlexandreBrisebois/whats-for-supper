using System.Net;
using System.Text.Json;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Controllers;

public class FamilyControllerTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client  = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    // ── GET /api/family ───────────────────────────────────────────────────────

    [Fact]
    public async Task GetAll_Returns_Ok_With_Array()
    {
        var response = await _client.GetAsync("/api/family");

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(JsonValueKind.Array, doc.RootElement.GetProperty("data").ValueKind);
    }

    // ── POST /api/family ──────────────────────────────────────────────────────

    [Fact]
    public async Task Create_Returns_Created_With_Member()
    {
        var response = await _client.PostAsJsonAsync("/api/family", new { name = " Test Member " });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);

        var json = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal("Test Member", data.GetProperty("name").GetString());
        Assert.Equal("list", data.GetProperty("browseViewMode").GetString());
        Assert.NotEqual(Guid.Empty, data.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, data.GetProperty("preferredLanguage").ValueKind);
        Assert.Equal(JsonValueKind.Null, data.GetProperty("cookingViewMode").ValueKind);
        Assert.True(data.GetProperty("createdAt").TryGetDateTimeOffset(out _));
        Assert.True(data.GetProperty("updatedAt").TryGetDateTimeOffset(out _));
    }

    [Fact]
    public async Task Create_Appears_In_Subsequent_GetAll()
    {
        var uniqueName = $"Member_{Guid.NewGuid():N}";

        var createdResponse = await _client.PostAsJsonAsync("/api/family", new { name = uniqueName });
        Assert.Equal(HttpStatusCode.Created, createdResponse.StatusCode);
        using var created = JsonDocument.Parse(await createdResponse.Content.ReadAsStringAsync());
        var createdId = created.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var listResponse = await _client.GetAsync("/api/family");
        var json = await listResponse.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);

        var names = doc.RootElement.GetProperty("data").EnumerateArray()
            .Select(e => e.GetProperty("name").GetString())
            .ToList();
        Assert.Contains(uniqueName, names);
        Assert.Contains(doc.RootElement.GetProperty("data").EnumerateArray(),
            member => member.GetProperty("id").GetGuid() == createdId
                && member.GetProperty("name").GetString() == uniqueName);
    }

    [Fact]
    public async Task Create_Returns_Forbidden_When_DemoMode_Enabled()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["DEMO_MODE"] = "true"
        });
        using var client = factory.CreateClient();

        var response = await client.PostAsJsonAsync("/api/family", new { name = "Demo Visitor" });

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        var json = await response.Content.ReadAsStringAsync();
        Assert.Contains("New user creation is restricted in Demo Mode.", json);
    }

    [Fact]
    public async Task Create_Duplicate_Exact_Returns_Conflict_With_Envelope()
    {
        var name = $"Dupe_{Guid.NewGuid():N}";
        var first = await _client.PostAsJsonAsync("/api/family", new { name });
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);

        var second = await _client.PostAsJsonAsync("/api/family", new { name });
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);

        var json = await second.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(json);
        Assert.Equal(409, doc.RootElement.GetProperty("status").GetInt32());
        Assert.False(string.IsNullOrWhiteSpace(doc.RootElement.GetProperty("message").GetString()));

        // Verify existing list count is unchanged
        var listResponse = await _client.GetAsync("/api/family");
        using var listDoc = JsonDocument.Parse(await listResponse.Content.ReadAsStringAsync());
        var matches = listDoc.RootElement.GetProperty("data").EnumerateArray()
            .Count(m => m.GetProperty("name").GetString() == name);
        Assert.Equal(1, matches);
    }

    [Fact]
    public async Task Create_Duplicate_CasingVariant_Returns_Conflict()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var first = await _client.PostAsJsonAsync("/api/family", new { name = $"Alex_{suffix}" });
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);

        var second = await _client.PostAsJsonAsync("/api/family", new { name = $"alex_{suffix}" });
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
    }

    [Fact]
    public async Task Create_Duplicate_WhitespaceVariant_Returns_Conflict()
    {
        var suffix = Guid.NewGuid().ToString("N")[..8];
        var first = await _client.PostAsJsonAsync("/api/family", new { name = $"Jordan_{suffix}" });
        Assert.Equal(HttpStatusCode.Created, first.StatusCode);

        var second = await _client.PostAsJsonAsync("/api/family", new { name = $"  Jordan_{suffix}  " });
        Assert.Equal(HttpStatusCode.Conflict, second.StatusCode);
    }

    // ── PUT /api/family/{id} ──────────────────────────────────────────────────
    
    [Fact]
    public async Task Update_Returns_Ok_With_Updated_Name()
    {
        // Arrange
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = "Initial Name" });
        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        // Act
        var updateResponse = await _client.PutAsJsonAsync($"/api/family/{id}", new { name = "Updated Name" });

        // Assert
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        var updateJson = await updateResponse.Content.ReadAsStringAsync();
        using var updateDoc = JsonDocument.Parse(updateJson);
        Assert.Equal("Updated Name", updateDoc.RootElement.GetProperty("data").GetProperty("name").GetString());
        Assert.Equal("list", updateDoc.RootElement.GetProperty("data").GetProperty("browseViewMode").GetString());
    }

    [Fact]
    public async Task Update_Empty_Name_Returns_BadRequest()
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = "Valid Name" });
        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var response = await _client.PutAsJsonAsync($"/api/family/{id}", new { name = "" });
        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Update_NonExistent_Returns_NotFound()
    {
        var response = await _client.PutAsJsonAsync($"/api/family/{Guid.NewGuid()}", new { name = "Anyone" });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    // ── PUT /api/family/{id}/preferences ─────────────────────────────────────

    [Theory]
    [InlineData("stack")]
    [InlineData("list")]
    public async Task UpdatePreferences_Persists_BrowseViewMode_And_Preserves_Name(string browseViewMode)
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = "Alex" });
        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var updateResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { browseViewMode });

        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);
        var updateJson = await updateResponse.Content.ReadAsStringAsync();
        using var updateDoc = JsonDocument.Parse(updateJson);
        var data = updateDoc.RootElement.GetProperty("data");
        Assert.Equal("Alex", data.GetProperty("name").GetString());
        Assert.Equal(browseViewMode, data.GetProperty("browseViewMode").GetString());

        var listResponse = await _client.GetAsync("/api/family");
        var listJson = await listResponse.Content.ReadAsStringAsync();
        using var listDoc = JsonDocument.Parse(listJson);
        var member = listDoc.RootElement.GetProperty("data").EnumerateArray()
            .Single(e => e.GetProperty("id").GetGuid() == id);
        Assert.Equal("Alex", member.GetProperty("name").GetString());
        Assert.Equal(browseViewMode, member.GetProperty("browseViewMode").GetString());
    }

    [Fact]
    public async Task UpdatePreferences_Invalid_BrowseViewMode_Returns_BadRequest()
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = "Alex" });
        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var response = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { browseViewMode = "carousel" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Theory]
    [InlineData("step-by-step")]
    [InlineData("all-steps")]
    public async Task UpdatePreferences_Persists_CookingView_Without_Changing_Other_Fields(string cookingViewMode)
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = $"Cook_{Guid.NewGuid():N}" });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var created = createDoc.RootElement.GetProperty("data");
        var id = created.GetProperty("id").GetGuid();

        var response = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { cookingViewMode });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = document.RootElement.GetProperty("data");
        Assert.Equal(cookingViewMode, data.GetProperty("cookingViewMode").GetString());
        Assert.Equal("list", data.GetProperty("browseViewMode").GetString());
        Assert.Equal(created.GetProperty("name").GetString(), data.GetProperty("name").GetString());
    }

    [Fact]
    public async Task UpdatePreferences_Invalid_CookingView_Returns_BadRequest()
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = $"Cook_{Guid.NewGuid():N}" });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var response = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { cookingViewMode = "carousel" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task UpdatePreferences_NonExistent_Returns_NotFound()
    {
        var response = await _client.PutAsJsonAsync(
            $"/api/family/{Guid.NewGuid()}/preferences",
            new { browseViewMode = "list" });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }

    [Fact]
    public async Task Create_Defaults_ContrastMode_To_Null()
    {
        var response = await _client.PostAsJsonAsync("/api/family", new { name = $"Contrast_{Guid.NewGuid():N}" });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.True(data.TryGetProperty("contrastMode", out var contrastElement));
        Assert.Equal(JsonValueKind.Null, contrastElement.ValueKind);
    }

    [Theory]
    [InlineData("standard")]
    [InlineData("high")]
    public async Task UpdatePreferences_Persists_ContrastMode_Without_Changing_Other_Fields(string contrastMode)
    {
        var memberName = $"Contrast_{Guid.NewGuid():N}";
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = memberName });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var seedResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { browseViewMode = "stack", preferredLanguage = "fr", cookingViewMode = "step-by-step" });
        Assert.Equal(HttpStatusCode.OK, seedResponse.StatusCode);

        var updateResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { contrastMode });
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);

        using var updateDoc = JsonDocument.Parse(await updateResponse.Content.ReadAsStringAsync());
        var data = updateDoc.RootElement.GetProperty("data");
        Assert.Equal(contrastMode, data.GetProperty("contrastMode").GetString());
        Assert.Equal("stack", data.GetProperty("browseViewMode").GetString());
        Assert.Equal("fr", data.GetProperty("preferredLanguage").GetString());
        Assert.Equal("step-by-step", data.GetProperty("cookingViewMode").GetString());
        Assert.Equal(memberName, data.GetProperty("name").GetString());

        var listResponse = await _client.GetAsync("/api/family");
        using var listDoc = JsonDocument.Parse(await listResponse.Content.ReadAsStringAsync());
        var listed = listDoc.RootElement.GetProperty("data").EnumerateArray()
            .Single(e => e.GetProperty("id").GetGuid() == id);
        Assert.Equal(contrastMode, listed.GetProperty("contrastMode").GetString());

        using var meRequest = new HttpRequestMessage(HttpMethod.Get, "/api/family/me");
        meRequest.Headers.Add("X-Family-Member-Id", id.ToString());
        var meResponse = await _client.SendAsync(meRequest);
        Assert.Equal(HttpStatusCode.OK, meResponse.StatusCode);
        using var meDoc = JsonDocument.Parse(await meResponse.Content.ReadAsStringAsync());
        Assert.Equal(contrastMode, meDoc.RootElement.GetProperty("data").GetProperty("contrastMode").GetString());
    }

    [Fact]
    public async Task UpdatePreferences_Invalid_ContrastMode_Returns_BadRequest_Without_Mutating()
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = $"ContrastInvalid_{Guid.NewGuid():N}" });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var validResponse = await _client.PutAsJsonAsync($"/api/family/{id}/preferences", new { contrastMode = "standard" });
        Assert.Equal(HttpStatusCode.OK, validResponse.StatusCode);

        var invalidResponse = await _client.PutAsJsonAsync($"/api/family/{id}/preferences", new { contrastMode = "ultra" });
        Assert.Equal(HttpStatusCode.BadRequest, invalidResponse.StatusCode);

        using var meRequest = new HttpRequestMessage(HttpMethod.Get, "/api/family/me");
        meRequest.Headers.Add("X-Family-Member-Id", id.ToString());
        var meResponse = await _client.SendAsync(meRequest);
        using var meDoc = JsonDocument.Parse(await meResponse.Content.ReadAsStringAsync());
        Assert.Equal("standard", meDoc.RootElement.GetProperty("data").GetProperty("contrastMode").GetString());
    }

    [Fact]
    public async Task Create_Defaults_BrowseSortMode_To_Alphabetical()
    {
        var response = await _client.PostAsJsonAsync("/api/family", new { name = $"SortDefault_{Guid.NewGuid():N}" });

        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal("alphabetical", data.GetProperty("browseSortMode").GetString());
    }

    [Theory]
    [InlineData("smart")]
    [InlineData("alphabetical")]
    public async Task UpdatePreferences_Persists_BrowseSortMode_Without_Changing_Other_Fields(string browseSortMode)
    {
        var memberName = $"Sort_{Guid.NewGuid():N}";
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = memberName });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var seedResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { browseViewMode = "stack", preferredLanguage = "fr", cookingViewMode = "step-by-step", contrastMode = "high" });
        Assert.Equal(HttpStatusCode.OK, seedResponse.StatusCode);

        var updateResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { browseSortMode });
        Assert.Equal(HttpStatusCode.OK, updateResponse.StatusCode);

        using var updateDoc = JsonDocument.Parse(await updateResponse.Content.ReadAsStringAsync());
        var data = updateDoc.RootElement.GetProperty("data");
        Assert.Equal(browseSortMode, data.GetProperty("browseSortMode").GetString());
        Assert.Equal("stack", data.GetProperty("browseViewMode").GetString());
        Assert.Equal("fr", data.GetProperty("preferredLanguage").GetString());
        Assert.Equal("step-by-step", data.GetProperty("cookingViewMode").GetString());
        Assert.Equal("high", data.GetProperty("contrastMode").GetString());
        Assert.Equal(memberName, data.GetProperty("name").GetString());

        // Partial update omitting browseSortMode preserves existing value
        var partialResponse = await _client.PutAsJsonAsync(
            $"/api/family/{id}/preferences",
            new { preferredLanguage = "en" });
        Assert.Equal(HttpStatusCode.OK, partialResponse.StatusCode);
        using var partialDoc = JsonDocument.Parse(await partialResponse.Content.ReadAsStringAsync());
        Assert.Equal(browseSortMode, partialDoc.RootElement.GetProperty("data").GetProperty("browseSortMode").GetString());

        var listResponse = await _client.GetAsync("/api/family");
        using var listDoc = JsonDocument.Parse(await listResponse.Content.ReadAsStringAsync());
        var listed = listDoc.RootElement.GetProperty("data").EnumerateArray()
            .Single(e => e.GetProperty("id").GetGuid() == id);
        Assert.Equal(browseSortMode, listed.GetProperty("browseSortMode").GetString());
    }

    [Fact]
    public async Task UpdatePreferences_Invalid_BrowseSortMode_Returns_BadRequest_Without_Mutating()
    {
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = $"SortInvalid_{Guid.NewGuid():N}" });
        using var createDoc = JsonDocument.Parse(await createResponse.Content.ReadAsStringAsync());
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        var validResponse = await _client.PutAsJsonAsync($"/api/family/{id}/preferences", new { browseSortMode = "smart" });
        Assert.Equal(HttpStatusCode.OK, validResponse.StatusCode);

        var invalidResponse = await _client.PutAsJsonAsync($"/api/family/{id}/preferences", new { browseSortMode = "random" });
        Assert.Equal(HttpStatusCode.BadRequest, invalidResponse.StatusCode);

        using var meRequest = new HttpRequestMessage(HttpMethod.Get, "/api/family/me");
        meRequest.Headers.Add("X-Family-Member-Id", id.ToString());
        var meResponse = await _client.SendAsync(meRequest);
        using var meDoc = JsonDocument.Parse(await meResponse.Content.ReadAsStringAsync());
        Assert.Equal("smart", meDoc.RootElement.GetProperty("data").GetProperty("browseSortMode").GetString());
    }

    // ── DELETE /api/family/{id} ───────────────────────────────────────────────

    [Fact]
    public async Task Delete_Returns_NoContent_And_Member_Is_Gone()
    {
        // Arrange: create a member to delete
        var createResponse = await _client.PostAsJsonAsync("/api/family", new { name = "ToDelete" });
        var createJson = await createResponse.Content.ReadAsStringAsync();
        using var createDoc = JsonDocument.Parse(createJson);
        var id = createDoc.RootElement.GetProperty("data").GetProperty("id").GetGuid();

        // Act
        var deleteResponse = await _client.DeleteAsync($"/api/family/{id}");

        // Assert
        Assert.Equal(HttpStatusCode.NoContent, deleteResponse.StatusCode);

        var listResponse = await _client.GetAsync("/api/family");
        var listJson = await listResponse.Content.ReadAsStringAsync();
        using var listDoc = JsonDocument.Parse(listJson);
        var ids = listDoc.RootElement.GetProperty("data").EnumerateArray()
            .Select(e => e.GetProperty("id").GetGuid())
            .ToList();
        Assert.DoesNotContain(id, ids);
    }

    [Fact]
    public async Task Delete_NonExistent_Returns_NotFound()
    {
        var response = await _client.DeleteAsync($"/api/family/{Guid.NewGuid()}");

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
    }
}
