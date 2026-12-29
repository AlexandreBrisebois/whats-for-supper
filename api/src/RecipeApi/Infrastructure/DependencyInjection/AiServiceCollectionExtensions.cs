using System.ClientModel;
using System.ClientModel.Primitives;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Options;
using OpenAI;
using RecipeApi.Services;
using RecipeApi.Services.Ai;

namespace RecipeApi.Infrastructure.DependencyInjection;

public static class AiServiceCollectionExtensions
{
    public static IServiceCollection AddAiServices(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddSingleton<IValidateOptions<GeminiOptions>, GeminiOptionsValidator>();
        services
            .AddOptions<GeminiOptions>()
            .Configure<IConfiguration>((opts, cfg) => opts.ApplyFrom(GeminiOptions.FromConfiguration(cfg)))
            .ValidateOnStart();

        var geminiOptions = GeminiOptions.FromConfiguration(configuration);
        var geminiValidation = new GeminiOptionsValidator().Validate(Options.DefaultName, geminiOptions);
        if (geminiValidation.Failed)
        {
            throw new OptionsValidationException(Options.DefaultName, typeof(GeminiOptions), geminiValidation.Failures ?? []);
        }

        services.AddSingleton(new RecipeSearchRolloutOptions
        {
            ConfigurationVersion = configuration["WFS_SEARCH_CONFIGURATION_VERSION"] ?? "hybrid-search-v1",
            Semantic = new RecipeSemanticSearchOptions
            {
                Enabled = configuration.GetValue<bool?>("WFS_ENABLE_SEMANTIC_RETRIEVAL") ?? true,
                CandidateLimit = configuration.GetValue<int?>("WFS_SEMANTIC_CANDIDATE_LIMIT") ?? 50,
                EmbeddingDimensions = geminiOptions.EmbeddingDimensions,
                EmbeddingModel = geminiOptions.EmbeddingModelId,
                EmbeddingVersion = geminiOptions.EmbeddingModelVersion
            }
        });

        services.AddSingleton<AiExceptionHandler>();
        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<IAiCapabilityService, AiCapabilityService>();

        var modelId = geminiOptions.ModelId;
        var liteModelId = geminiOptions.LiteModelId;
        var endpoint = geminiOptions.Endpoint;
        var apiKey = geminiOptions.ApiKey;
        var hasApiKey = !string.IsNullOrWhiteSpace(apiKey);
        var demoMode = new DemoModeOptions(configuration);

        services.AddSingleton<EconomyChatClientFactory>();
        services.AddChatClient(_ => CreateBaseChatClient(hasApiKey, apiKey, endpoint, modelId))
            .Use(inner => new DemoModeChatClient(inner, demoMode))
            .Use((inner, provider) => new CapabilityGuardedChatClient(inner, provider.GetRequiredService<IAiCapabilityService>()))
            .Use((inner, provider) => provider.GetRequiredService<EconomyChatClientFactory>().RouteByTier(inner, modelId))
            .UseLogging();

        services.AddKeyedChatClient(AiChatClients.Lite, _ => CreateBaseChatClient(hasApiKey, apiKey, endpoint, liteModelId))
            .Use(inner => new DemoModeChatClient(inner, demoMode))
            .Use((inner, provider) => new CapabilityGuardedChatClient(inner, provider.GetRequiredService<IAiCapabilityService>()))
            .Use((inner, provider) => provider.GetRequiredService<EconomyChatClientFactory>().RouteByTier(inner, liteModelId))
            .UseLogging();

        services.AddScoped<IEmbeddingProvider, GeminiEmbeddingProvider>();
        return services;
    }

    private static IChatClient CreateBaseChatClient(bool hasApiKey, string apiKey, string endpoint, string modelId) =>
        hasApiKey
            ? new OpenAIClient(
                new ApiKeyCredential(apiKey),
                new OpenAIClientOptions
                {
                    Endpoint = new Uri(endpoint),
                    NetworkTimeout = TimeSpan.FromMinutes(5),
                    RetryPolicy = new ClientRetryPolicy(maxRetries: 3)
                })
                .GetChatClient(modelId)
                .AsIChatClient()
            : new UnconfiguredChatClient();

    private sealed class UnconfiguredChatClient : IChatClient
    {
        public Task<ChatResponse> GetResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("GEMINI_API_KEY is not configured.");

        public IAsyncEnumerable<ChatResponseUpdate> GetStreamingResponseAsync(
            IEnumerable<ChatMessage> messages,
            ChatOptions? options = null,
            CancellationToken cancellationToken = default) =>
            throw new InvalidOperationException("GEMINI_API_KEY is not configured.");

        public object? GetService(Type serviceType, object? serviceKey = null) => null;

        public void Dispose()
        {
        }
    }
}
