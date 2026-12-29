using System.Collections.Concurrent;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using RecipeApi.Data;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Workflow;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public sealed class EconomyRegistrationTests : IAsyncLifetime
{
    private readonly ConcurrentQueue<JsonElement> _requests = new();
    private WebApplication _gemini = null!;

    public async Task InitializeAsync()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        _gemini = builder.Build();
        _gemini.MapPost("/v1beta/openai/chat/completions", async (HttpRequest request) =>
        {
            using var body = await JsonDocument.ParseAsync(request.Body);
            _requests.Enqueue(body.RootElement.Clone());
            return Results.Text("""{"id":"1","object":"chat.completion","created":1,"model":"m","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"chili"}}]}""", "application/json");
        });
        await _gemini.StartAsync();
    }

    public async Task DisposeAsync() => await _gemini.DisposeAsync();

    [Fact]
    public async Task ProductionChatClient_SendsOnlyEconomyWorkToFlex()
    {
        await using var app = Production(demo: false);
        var chat = app.Services.GetRequiredService<IChatClient>();

        Assert.Equal("chili", (await chat.GetResponseAsync("Tonight's dinner")).Text);
        await WorkflowThrottle.RunEconomyAsync(Guid.NewGuid(), () => chat.GetResponseAsync("Overnight rebuild"));

        Assert.Equal([null, "flex"], _requests.Select(x => x.TryGetProperty("service_tier", out var tier) ? tier.GetString() : null));
    }

    [Fact]
    public async Task ProductionLiteChatClient_UsesLiteModelInBothStandardAndFlexTiers()
    {
        await using var app = Production(demo: false);
        var lite = app.Services.GetRequiredKeyedService<IChatClient>(AiChatClients.Lite);

        Assert.Equal("chili", (await lite.GetResponseAsync("Categorize chili")).Text);
        await WorkflowThrottle.RunEconomyAsync(Guid.NewGuid(), () => lite.GetResponseAsync("Categorize chili in economy"));

        var requests = _requests.ToArray();
        Assert.Equal([GeminiOptions.DefaultLiteModelId, GeminiOptions.DefaultLiteModelId],
            requests.Select(x => x.GetProperty("model").GetString()));
        Assert.Equal([null, "flex"],
            requests.Select(x => x.TryGetProperty("service_tier", out var tier) ? tier.GetString() : null));
    }

    [Fact]
    public async Task DemoMode_AsksNeitherTier()
    {
        await using var app = Production(demo: true);
        var chat = app.Services.GetRequiredService<IChatClient>();

        await Assert.ThrowsAsync<InvalidOperationException>(() => chat.GetResponseAsync("Tonight's dinner"));
        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            WorkflowThrottle.RunEconomyAsync(Guid.NewGuid(), () => chat.GetResponseAsync("Overnight rebuild")));

        Assert.Empty(_requests);
    }

    private WebApplication Production(bool demo)
    {
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.AddInMemoryCollection([
            new("DataRoot", Path.GetTempPath()),
            new("GEMINI_API_KEY", "test-key"),
            new("GEMINI_ENDPOINT", $"{_gemini.Urls.Single()}/v1beta/openai/"),
            new("DEMO_MODE", demo.ToString())
        ]);
        builder.Services.AddHttpClient();
        builder.Services.AddRecoveryAndStorageServices().AddAiServices(builder.Configuration);
        builder.Services.AddDbContext<RecipeDbContext>(options => options.UseTestDatabase(nameof(EconomyRegistrationTests)));
        return builder.Build();
    }
}
