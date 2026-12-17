using System.ClientModel;
using System.ClientModel.Primitives;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Options;
using OpenAI;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using Serilog;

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

        var modelId = geminiOptions.ModelId;
        var endpoint = geminiOptions.Endpoint;
        var apiKey = geminiOptions.ApiKey;
        if (string.IsNullOrWhiteSpace(apiKey))
        {
            apiKey = "none";
            Log.Warning("GEMINI_API_KEY is not set. AI features will fail.");
        }

        Log.Information("─── AI CONFIGURATION ───");
        Log.Information("Endpoint:       {Endpoint}", endpoint);
        Log.Information("Model ID:       {Model}", modelId);
        Log.Information("Hero Model ID:  {HeroModel}", geminiOptions.ImageModelId);
        Log.Information("Embedding ID:   {EmbeddingModel} ({Dimensions}d)", geminiOptions.EmbeddingModelId, geminiOptions.EmbeddingDimensions);
        Log.Information("────────────────────────");

        services.AddSingleton(TimeProvider.System);
        services.AddSingleton<EconomyChatClientFactory>();
        services.AddChatClient(new OpenAIClient(
            new ApiKeyCredential(apiKey),
            new OpenAIClientOptions
            {
                Endpoint = new Uri(endpoint),
                NetworkTimeout = TimeSpan.FromMinutes(5),
                RetryPolicy = new ClientRetryPolicy(maxRetries: 3)
            })
            .GetChatClient(modelId)
            .AsIChatClient())
            .Use(inner => new DemoModeChatClient(inner, new DemoModeOptions(configuration)))
            .Use((inner, provider) => provider.GetRequiredService<EconomyChatClientFactory>().RouteByTier(inner));

        services.AddScoped<IEmbeddingProvider, GeminiEmbeddingProvider>();
        return services;
    }
}
