using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Family;

public sealed class CapturePaceSettingTests : IAsyncLifetime
{
    private const string Route = "/api/settings/capture-pace";
    private TestWebApplicationFactory _app = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _app = await TestWebApplicationFactory.CreateWithAuthAsync();
        _client = _app.CreateAuthenticatedClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _app.DisposeAsync();
    }

    [Fact]
    public async Task UnsetPace_IsEconomy()
    {
        Assert.Equal("economy", await ReadPaceAsync(_client));
    }

    [Fact]
    public async Task SavedPace_IsReadBackAndReplacesTheSameRow()
    {
        foreach (var pace in new[] { "economy", "fast", "economy" })
        {
            var saved = await _client.PutAsJsonAsync(Route, new { pace });
            Assert.Equal(HttpStatusCode.OK, saved.StatusCode);
            Assert.Equal(pace, (await saved.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("pace").GetString());
            Assert.Equal(pace, await ReadPaceAsync(_client));
        }

        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Equal(1, await db.FamilySettings.CountAsync(x => x.Key == "capture_pace"));
    }

    [Theory]
    [InlineData("""{"pace":"turbo"}""")]
    [InlineData("""{"pace":"FAST"}""")]
    [InlineData("""{"pace":null}""")]
    [InlineData("""{}""")]
    [InlineData("""{"pace":"economy","tier":"flex"}""")]
    public async Task InvalidPace_IsRejectedWithoutChangingTheSavedChoice(string body)
    {
        await _client.PutAsJsonAsync(Route, new { pace = "economy" });

        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        var response = await _client.PutAsync(Route, content);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("economy", await ReadPaceAsync(_client));
    }

    [Fact]
    public async Task GenericSettingWrite_CannotBypassTheTypedOperation()
    {
        var response = await _client.PostAsJsonAsync("/api/settings/capture_pace", new { value = new { pace = "turbo" } });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Equal("economy", await ReadPaceAsync(_client));

        using var scope = _app.Services.CreateScope();
        var settings = scope.ServiceProvider.GetRequiredService<SettingsService>();
        await Assert.ThrowsAsync<ArgumentException>(() =>
            settings.UpsertSettingAsync("capture_pace", JsonSerializer.SerializeToElement(new { pace = "economy" })));
    }

    [Fact]
    public async Task DemoMode_SavesTheChoice()
    {
        await using var demo = await TestWebApplicationFactory.CreateWithAuthAsync(
            configurationOverrides: new() { ["DEMO_MODE"] = "true" });
        using var client = demo.CreateAuthenticatedClient();

        var response = await client.PutAsJsonAsync(Route, new { pace = "economy" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("economy", await ReadPaceAsync(client));
    }

    private static async Task<string?> ReadPaceAsync(HttpClient client)
    {
        var response = await client.GetAsync(Route);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("pace").GetString();
    }
}
