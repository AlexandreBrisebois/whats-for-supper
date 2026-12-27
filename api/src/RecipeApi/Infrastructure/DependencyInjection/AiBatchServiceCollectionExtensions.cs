using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Infrastructure.DependencyInjection;

public static class AiBatchServiceCollectionExtensions
{
    public static IServiceCollection AddAiBatchCoordination(this IServiceCollection services)
    {
        services.AddSingleton<AiBatchSignal>();
        services.AddScoped<AiBatchCoordinatorService>();
        return services;
    }

    public static IServiceCollection AddAiBatchProcessing(this IServiceCollection services)
    {
        services.AddSingleton<IGeminiBatchClient, GeminiBatchClient>();
        services.AddScoped<AiBatchSubmitter>();
        services.AddScoped<IBatchResultHandler, EmbeddingBatchResultHandler>();
        services.AddScoped<IBatchResultHandler, HeroImageBatchResultHandler>();
        services.AddScoped<IBatchResultHandler, FocusClassificationBatchResultHandler>();
        services.AddScoped<AiBatchResultIngestor>();
        services.AddScoped<AiBatchProcessor>();
        services.AddHostedService<AiBatchPollerHostedService>();
        return services;
    }
}
