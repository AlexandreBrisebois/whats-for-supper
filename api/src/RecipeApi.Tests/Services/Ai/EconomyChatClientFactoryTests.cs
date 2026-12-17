using System.ClientModel;
using System.Net;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Services.Ai;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow.Exceptions;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public sealed class EconomyChatClientFactoryTests : IAsyncLifetime
{
    private static readonly TimeSpan Heartbeat = TimeSpan.FromMinutes(5);

    private readonly EconomyTestProvider _provider = new();
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await AiBatchTestHost.CreateAsync(_provider.Register);

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task EconomyWork_UsesFlexWhileEverythingElseStaysStandard()
    {
        var standard = await _host.App.Services.GetRequiredService<IChatClient>().GetResponseAsync("Tonight's dinner");
        var economy = await AskAsync("Overnight rebuild");

        Assert.Equal(("standard", "flex"), (standard.Text, economy.Text));
        Assert.Equal(["Tonight's dinner"], _provider.StandardPrompts);
        Assert.Equal("Overnight rebuild", Assert.Single(_provider.FlexRequests).Prompt);
    }

    [Fact]
    public async Task FlexRequest_AsksForTheFlexTierWithoutChangingTheRest()
    {
        await AskAsync("Extract the chili.", new() { Temperature = 0.2f, ResponseFormat = ChatResponseFormat.Json });

        var request = Assert.Single(_provider.FlexRequests);
        Assert.Equal("flex", request.Tier);
        Assert.Equal("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", request.Uri.ToString());
        Assert.Equal("Bearer test-key", request.Authorization);
        Assert.Equal(GeminiOptions.DefaultModelId, request.Body.GetProperty("model").GetString());
        Assert.Equal("Extract the chili.", request.Prompt);
        Assert.Equal(0.2, request.Body.GetProperty("temperature").GetDouble(), 3);
        Assert.Equal("json_object", request.Body.GetProperty("response_format").GetProperty("type").GetString());
    }

    [Fact]
    public async Task FlexRequest_MayTakeFifteenMinutes()
    {
        await AskAsync();

        Assert.Equal(TimeSpan.FromMinutes(15), _host.App.Services.GetRequiredService<EconomyChatClientFactory>().ClientOptions().NetworkTimeout);
        Assert.All(_provider.HttpClients, client => Assert.Equal(Timeout.InfiniteTimeSpan, client.Timeout));
    }

    [Fact]
    public async Task BusyFlex_IsAskedAgainAfterLongerAndLongerWaits()
    {
        _provider.Answer = _ => Task.FromResult(_provider.FlexRequests.Count < 4 ? HttpStatusCode.ServiceUnavailable : HttpStatusCode.OK);

        var asking = AskAsync();
        foreach (var (wait, sent) in new[] { (TimeSpan.FromSeconds(30), 1), (TimeSpan.FromMinutes(2), 2), (TimeSpan.FromMinutes(5), 3) })
        {
            Assert.Equal(new[] { wait, Heartbeat }.Order(), await _provider.Time.WaitForTimersAsync(2));
            Assert.Equal(sent, _provider.FlexRequests.Count);
            _provider.Time.Advance(wait);
        }

        Assert.Equal("flex", (await asking).Text);
        Assert.Equal(4, _provider.FlexRequests.Count);
        Assert.Empty(_provider.StandardPrompts);
    }

    [Fact]
    public async Task FlexWithoutCapacity_IsTransientAndNeverFallsBackToTheStandardTier()
    {
        var error = await Assert.ThrowsAsync<TransientWorkflowException>(() => AskUntilRefusedAsync(HttpStatusCode.ServiceUnavailable));

        Assert.Equal(503, Assert.IsType<ClientResultException>(error.InnerException).Status);
        Assert.Equal(4, _provider.FlexRequests.Count);
        Assert.Empty(_provider.StandardPrompts);
    }

    [Fact]
    public async Task RateLimitedFlex_IsReportedAsARateLimitAndNeverFallsBackToTheStandardTier()
    {
        var error = await Assert.ThrowsAsync<ClientResultException>(() => AskUntilRefusedAsync(HttpStatusCode.TooManyRequests));

        Assert.Equal(429, error.Status);
        Assert.Equal(4, _provider.FlexRequests.Count);
        Assert.Empty(_provider.StandardPrompts);
    }

    [Fact]
    public async Task RejectedFlexRequest_IsReportedAtOnce()
    {
        _provider.Answer = _ => Task.FromResult(HttpStatusCode.BadRequest);

        var error = await Assert.ThrowsAsync<ClientResultException>(() => AskAsync());

        Assert.Equal(400, error.Status);
        Assert.Single(_provider.FlexRequests);
    }

    private async Task AskUntilRefusedAsync(HttpStatusCode status)
    {
        _provider.Answer = _ => Task.FromResult(status);
        var asking = AskAsync();
        await _provider.RunOutOfRetriesAsync();
        await asking;
    }

    private Task<ChatResponse> AskAsync(string prompt = "Extract the chili.", ChatOptions? options = null) =>
        EconomyTestProvider.AskEconomyAsync(_host, Guid.NewGuid(), prompt, options);
}
