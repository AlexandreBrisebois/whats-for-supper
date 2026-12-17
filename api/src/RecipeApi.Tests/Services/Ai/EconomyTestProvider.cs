using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Workflow;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai.Batch;

namespace RecipeApi.Tests.Services.Ai;

internal sealed class EconomyTestProvider
{
    public const string BusyMessage = "This model is currently experiencing high demand.";

    public List<FlexRequest> FlexRequests { get; } = [];
    public List<string> StandardPrompts { get; } = [];
    public List<HttpClient> HttpClients { get; } = [];
    public ManualTime Time { get; } = new();
    public Func<CancellationToken, Task<HttpStatusCode>> Answer { get; set; } = _ => Task.FromResult(HttpStatusCode.OK);

    public void Register(IServiceCollection services)
    {
        services.Configure<GeminiOptions>(x => x.ApiKey = "test-key");
        services.AddSingleton<TimeProvider>(Time);
        services.AddSingleton<IHttpClientFactory>(new Factory(this));
        services.AddSingleton<EconomyChatClientFactory>();
        services.AddSingleton(provider => provider.GetRequiredService<EconomyChatClientFactory>().RouteByTier(new StandardClient(this)));
    }

    public static async Task<ChatResponse> AskEconomyAsync(AiBatchTestHost host, Guid taskId, string prompt = "Extract the chili.",
        ChatOptions? options = null, CancellationToken ct = default)
    {
        ChatResponse? response = null;
        await WorkflowThrottle.RunEconomyAsync(taskId,
            async () => response = await host.App.Services.GetRequiredService<IChatClient>().GetResponseAsync(prompt, options, ct));
        return response!;
    }

    public async Task RunOutOfRetriesAsync()
    {
        for (var wait = 0; wait < 3; wait++)
        {
            await Time.WaitForTimersAsync(2);
            Time.Advance(TimeSpan.FromMinutes(5));
        }
    }

    private sealed class StandardClient(EconomyTestProvider provider) : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default)
        {
            lock (provider.StandardPrompts) provider.StandardPrompts.Add(messages.Last().Text);
            return Task.FromResult(new ChatResponse(new ChatMessage(ChatRole.Assistant, "standard")));
        }

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(IEnumerable<ChatMessage> messages, ChatOptions? options = null, CancellationToken cancellationToken = default) =>
            throw new NotSupportedException();

        public object? GetService(Type serviceType, object? serviceKey = null) => null;
        public void Dispose() { }
    }

    private sealed class Factory(EconomyTestProvider provider) : IHttpClientFactory
    {
        private readonly HttpMessageHandler _handler = Connect(provider);

        private static HttpMessageHandler Connect(EconomyTestProvider provider) => new Handler(provider);

        public HttpClient CreateClient(string name)
        {
            var client = new HttpClient(_handler, disposeHandler: false);
            provider.HttpClients.Add(client);
            return client;
        }
    }

    private sealed class Handler(EconomyTestProvider provider) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            using var body = JsonDocument.Parse(await request.Content!.ReadAsStringAsync(cancellationToken));
            lock (provider.FlexRequests)
                provider.FlexRequests.Add(new(request.RequestUri!, request.Headers.Authorization?.ToString(), body.RootElement.Clone()));
            var status = await provider.Answer(cancellationToken);
            return new(status)
            {
                Content = new StringContent(status == HttpStatusCode.OK
                    ? """{"id":"1","object":"chat.completion","created":1,"model":"gemini-3.8-flash","choices":[{"index":0,"finish_reason":"stop","message":{"role":"assistant","content":"flex"}}]}"""
                    : JsonSerializer.Serialize(new { error = new { message = BusyMessage, code = (int)status } }), Encoding.UTF8, "application/json")
            };
        }
    }
}

internal sealed record FlexRequest(Uri Uri, string? Authorization, JsonElement Body)
{
    public string? Tier => Body.TryGetProperty("service_tier", out var tier) ? tier.GetString() : null;
    public string? Prompt => Body.GetProperty("messages")[0].GetProperty("content").GetString();
}
