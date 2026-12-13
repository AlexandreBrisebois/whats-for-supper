using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Infrastructure;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class StreamControllerIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
    }

    public async Task DisposeAsync()
    {
        await _factory.DisposeAsync();
    }


    [Fact]
    public async Task Stream_WithValidCookie_ReceivesConnectedEventWithSchedule()
    {
        using var client = _factory.CreateClient();
        var memberId = _factory.DefaultFamilyMemberId;

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/stream");
        request.Headers.Add("Cookie", $"x-family-member-id={memberId}");

        using var cts = new CancellationTokenSource(TimeSpan.FromSeconds(5));

        var response = await client.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cts.Token);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/event-stream", response.Content.Headers.ContentType?.MediaType);

        await using var stream = await response.Content.ReadAsStreamAsync(cts.Token);
        using var reader = new StreamReader(stream);

        var eventLine = await reader.ReadLineAsync(cts.Token);
        var dataLine = await reader.ReadLineAsync(cts.Token);

        Assert.NotNull(eventLine);
        Assert.Equal("event: connected", eventLine);

        Assert.NotNull(dataLine);
        Assert.StartsWith("data: ", dataLine);

        var json = dataLine!["data: ".Length..];
        using var doc = JsonDocument.Parse(json);
        var root = doc.RootElement;

        Assert.True(root.TryGetProperty("type", out var typeProp));
        Assert.Equal("connected", typeProp.GetString());

        Assert.True(root.TryGetProperty("schedule", out var scheduleProp));
        Assert.True(scheduleProp.TryGetProperty("weekOffset", out _),
            "schedule snapshot must include weekOffset");
        Assert.True(scheduleProp.TryGetProperty("days", out _),
            "schedule snapshot must include days array");
    }


    [Fact]
    public async Task Stream_WithoutCookie_Returns400()
    {
        using var client = _factory.CreateClient();

        var response = await client.GetAsync("/api/stream");

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);

        var body = await response.Content.ReadAsStringAsync();
        Assert.Contains("x-family-member-id", body);
    }


    [Fact]
    public async Task Stream_OnDisconnect_RemovesConnectionFromManager()
    {
        using var client = _factory.CreateClient();
        var memberId = _factory.DefaultFamilyMemberId;

        var manager = _factory.Services.GetRequiredService<SseConnectionManager>();
        var countBefore = manager.ConnectionCount;

        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/stream");
        request.Headers.Add("Cookie", $"x-family-member-id={memberId}");

        using var cts = new CancellationTokenSource();

        var responseTask = client.SendAsync(
            request,
            HttpCompletionOption.ResponseHeadersRead,
            cts.Token);

        var response = await responseTask;
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        await using var stream = await response.Content.ReadAsStreamAsync();
        using var reader = new StreamReader(stream);

        await reader.ReadLineAsync();
        await reader.ReadLineAsync();
        await reader.ReadLineAsync();

        Assert.Equal(countBefore + 1, manager.ConnectionCount);

        cts.Cancel();
        response.Dispose();
        client.Dispose();

        await Task.Delay(200);

        Assert.Equal(countBefore, manager.ConnectionCount);
    }
}
