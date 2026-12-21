using System.ClientModel;
using System.ClientModel.Primitives;
using System.Net;
using System.Reflection;
using System.Text;
using Google.GenAI;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public sealed class AiCapabilityServiceTests
{
    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    public void InitialState_IsUnconfigured_WhenApiKeyIsBlank(string apiKey)
    {
        var service = CreateService(apiKey);

        Assert.Equal(AiCapabilityStatus.Unconfigured, service.Status);
        Assert.Null(service.PausedReason);
        Assert.False(service.IsActive);
    }

    [Fact]
    public void InitialState_IsActive_WhenApiKeyIsConfigured()
    {
        var service = CreateService("real-api-key");

        Assert.Equal(AiCapabilityStatus.Active, service.Status);
        Assert.Null(service.PausedReason);
        Assert.True(service.IsActive);
    }

    [Theory]
    [InlineData(429, """{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","message":"Resource has been exhausted"}}""")]
    [InlineData(429, """{"error":{"message":"You exceeded your current quota"}}""")]
    [InlineData(429, """{"error":{"message":"Billing account not enabled"}}""")]
    [InlineData(429, """{"error":{"message":"Quota exceeded for quota metric, limit: 0"}}""")]
    [InlineData(403, """{"error":{"code":403,"message":"Billing is disabled"}}""")]
    [InlineData(400, """{"error":{"code":400,"message":"API_KEY_INVALID: API key not valid"}}""")]
    [InlineData(401, """{"error":{"code":401,"message":"API_KEY_INVALID"}}""")]
    public async Task RecordExceptionAsync_TransitionsToPausedAndBroadcasts_ForHardClientResultRejections(int status, string body)
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = CreateService("real-api-key", publisher: publisher.Object);
        var ex = CreateClientResultException(status, body);

        var paused = await service.RecordExceptionAsync(ex);

        Assert.True(paused);
        Assert.Equal(AiCapabilityStatus.Paused, service.Status);
        Assert.Equal(AiPausedReason.LimitReached, service.PausedReason);
        Assert.False(service.IsActive);
        Assert.NotNull(service.CheckedAt);
        publisher.Verify(p => p.PublishAiStatusChangedAsync("paused", "limit_reached", null), Times.Once);
    }

    [Fact]
    public async Task RecordExceptionAsync_TransitionsToPaused_ForGoogleGenAiApiException()
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = CreateService("real-api-key", publisher: publisher.Object);
        var ex = CreateGoogleApiException(429, "RESOURCE_EXHAUSTED: quota limit: 0");

        var paused = await service.RecordExceptionAsync(ex);

        Assert.True(paused);
        Assert.Equal(AiCapabilityStatus.Paused, service.Status);
        Assert.Equal(AiPausedReason.LimitReached, service.PausedReason);
        publisher.Verify(p => p.PublishAiStatusChangedAsync("paused", "limit_reached", null), Times.Once);
    }

    [Fact]
    public async Task RecordExceptionAsync_TransitionsToPaused_ForHardHttpRequestException()
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = CreateService("real-api-key", publisher: publisher.Object);
        var ex = new HttpRequestException("Quota exceeded for billing account", null, HttpStatusCode.TooManyRequests);

        var paused = await service.RecordExceptionAsync(ex);

        Assert.True(paused);
        Assert.Equal(AiCapabilityStatus.Paused, service.Status);
        Assert.Equal(AiPausedReason.LimitReached, service.PausedReason);
    }

    [Theory]
    [InlineData(429, "Too Many Requests: high demand, please slow down")]
    [InlineData(429, "Rate limit exceeded for RPM")]
    [InlineData(503, "Service Unavailable")]
    [InlineData(400, "Invalid JSON schema in prompt")]
    public async Task RecordExceptionAsync_DoesNotPause_ForTransientSpikesOrNonAuthBadRequests(int status, string body)
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = CreateService("real-api-key", publisher: publisher.Object);
        var ex = CreateClientResultException(status, body);

        var paused = await service.RecordExceptionAsync(ex);

        Assert.False(paused);
        Assert.Equal(AiCapabilityStatus.Active, service.Status);
        Assert.True(service.IsActive);
        publisher.Verify(p => p.PublishAiStatusChangedAsync(It.IsAny<string>(), It.IsAny<string?>(), It.IsAny<string?>()), Times.Never);
    }

    [Fact]
    public void AiExceptionHandler_IsTransient_ReturnsFalseForHardQuotaAndTrueForTransientRpmSpike()
    {
        var handler = new AiExceptionHandler(new SystemClock(), NullLogger<AiExceptionHandler>.Instance);

        var hardQuota = CreateClientResultException(429, """{"error":{"status":"RESOURCE_EXHAUSTED","message":"limit: 0"}}""");
        var hardApiEx = CreateGoogleApiException(429, "RESOURCE_EXHAUSTED");
        var transientRpm = CreateClientResultException(429, "429 Too Many Requests: high demand");
        var transientApiEx = CreateGoogleApiException(503, "Service Unavailable");

        Assert.False(handler.IsTransient(hardQuota));
        Assert.False(handler.IsTransient(hardApiEx));
        Assert.True(handler.IsTransient(transientRpm));
        Assert.True(handler.IsTransient(transientApiEx));
    }

    [Fact]
    public async Task CapabilityGuardedChatClient_ShortCircuitsWhenInactive_AndRecordsHardFailures()
    {
        var inner = new Mock<IChatClient>();
        var service = CreateService("real-api-key");
        using var guarded = new CapabilityGuardedChatClient(inner.Object, service);

        inner.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(CreateClientResultException(429, "RESOURCE_EXHAUSTED"));

        await Assert.ThrowsAsync<ClientResultException>(() =>
            guarded.GetResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        Assert.Equal(AiCapabilityStatus.Paused, service.Status);

        inner.Invocations.Clear();

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            guarded.GetResponseAsync([new ChatMessage(ChatRole.User, "hi")]));

        inner.Verify(c => c.GetResponseAsync(
            It.IsAny<IEnumerable<ChatMessage>>(),
            It.IsAny<ChatOptions?>(),
            It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task CheckAgainAsync_RestoresActiveOnSuccess_AndKeepsPausedOnFailure()
    {
        using var handler = new StubHttpMessageHandler();
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = CreateService("real-api-key", handler, publisher.Object);

        await service.RecordExceptionAsync(CreateGoogleApiException(429, "RESOURCE_EXHAUSTED"));
        Assert.Equal(AiCapabilityStatus.Paused, service.Status);

        handler.NextResponse = new HttpResponseMessage(HttpStatusCode.TooManyRequests)
        {
            Content = new StringContent("""{"error":{"status":"RESOURCE_EXHAUSTED"}}""", Encoding.UTF8, "application/json")
        };

        var stillPaused = await service.CheckAgainAsync();
        Assert.Equal(AiCapabilityStatus.Paused, stillPaused);
        Assert.Equal(AiPausedReason.LimitReached, service.PausedReason);

        handler.NextResponse = new HttpResponseMessage(HttpStatusCode.OK)
        {
            Content = new StringContent("""{"models":[]}""", Encoding.UTF8, "application/json")
        };

        var resumed = await service.CheckAgainAsync();
        Assert.Equal(AiCapabilityStatus.Active, resumed);
        Assert.Null(service.PausedReason);
        Assert.True(service.IsActive);
        publisher.Verify(p => p.PublishAiStatusChangedAsync("active", null, null), Times.Once);
    }

    [Fact]
    public async Task GeminiEmbeddingProvider_ShortCircuitsWhenPaused_AndNeverSendsNoneKey()
    {
        using var handler = new StubHttpMessageHandler();
        var service = CreateService(string.Empty, handler);
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["GEMINI_API_KEY"] = "" })
            .Build();
        var provider = new GeminiEmbeddingProvider(
            config,
            new StubHttpClientFactory(handler),
            service,
            Options.Create(new GeminiOptions { ApiKey = "" }));

        await Assert.ThrowsAsync<InvalidOperationException>(() => provider.GenerateAsync("tomato soup"));
        Assert.Equal(0, handler.CallCount);
    }

    [Fact]
    public void AddAiServices_RegistersCapabilityAndGuardedChatClient_WhenKeyIsBlank()
    {
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["GEMINI_API_KEY"] = "" })
            .Build();
        services.AddSingleton<IConfiguration>(config);
        services.AddSingleton<IClock, SystemClock>();
        services.AddHttpClient();
        services.AddLogging();
        services.AddAiServices(config);

        using var provider = services.BuildServiceProvider();
        var capability = provider.GetRequiredService<IAiCapabilityService>();
        var chatClient = provider.GetRequiredService<IChatClient>();

        Assert.Equal(AiCapabilityStatus.Unconfigured, capability.Status);
        Assert.NotNull(chatClient);
    }

    private static AiCapabilityService CreateService(
        string apiKey,
        StubHttpMessageHandler? httpHandler = null,
        IScheduleEventPublisher? publisher = null)
    {
        var services = new ServiceCollection();
        if (publisher is not null)
            services.AddScoped(_ => publisher);
        var provider = services.BuildServiceProvider();
        var scopeFactory = provider.GetRequiredService<IServiceScopeFactory>();
        var options = Options.Create(new GeminiOptions { ApiKey = apiKey });
        using var defaultHandler = new StubHttpMessageHandler();
        return new AiCapabilityService(
            options,
            scopeFactory,
            new StubHttpClientFactory(httpHandler ?? defaultHandler),
            new SystemClock(),
            NullLogger<AiCapabilityService>.Instance);
    }

    private static ApiException CreateGoogleApiException(int statusCode, string message)
    {
        var ex = new ApiException(message);
        var prop = typeof(ApiException).GetProperty(
            nameof(ApiException.StatusCode),
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.DeclaredOnly);
        if (prop?.SetMethod is not null)
        {
            prop.SetValue(ex, statusCode);
        }
        else
        {
            typeof(ApiException)
                .GetField("<StatusCode>k__BackingField", BindingFlags.Instance | BindingFlags.NonPublic)
                ?.SetValue(ex, statusCode);
        }
        return ex;
    }

    private static ClientResultException CreateClientResultException(int status, string body)
    {
        var response = new Mock<PipelineResponse>();
        response.SetupGet(r => r.Status).Returns(status);
        response.SetupGet(r => r.Content).Returns(BinaryData.FromString(body));
        return new ClientResultException(body, response.Object);
    }

    private sealed class StubHttpMessageHandler : HttpMessageHandler
    {
        public HttpResponseMessage NextResponse { get; set; } = new(HttpStatusCode.OK);
        public int CallCount { get; private set; }

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            CallCount++;
            return Task.FromResult(NextResponse);
        }
    }

    private sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }
}
