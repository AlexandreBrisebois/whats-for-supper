using RecipeApi.Data;
using RecipeApi.Services;

namespace RecipeApi.Infrastructure.DependencyInjection;

/// <summary>
/// Registers recipe search, filter materialization, indexing, and search telemetry services.
/// </summary>
public static class SearchServiceCollectionExtensions
{
    public static IServiceCollection AddSearchServices(
        this IServiceCollection services,
        IConfiguration configuration,
        bool registerPostgresRepositories = true)
    {
        services.AddScoped<RecipeSearchBrowseService>(sp => new RecipeSearchBrowseService(
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<HistoricalInterestService>(),
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<RecipeSearchContinuationStore>(),
            sp.GetRequiredService<DeploymentCalendar>(),
            sp.GetService<RecipeSearchFilterOptions>()));
        services.AddScoped<RecipeSearchRetrievalService>(sp => new RecipeSearchRetrievalService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetService<IEmbeddingProvider>(),
            sp.GetRequiredService<RecipeLexicalSearchRepository>(),
            sp.GetService<RecipeSemanticSearchRepository>(),
            sp.GetService<RecipeSearchRolloutOptions>(),
            sp.GetService<DemoModeOptions>()));
        services.AddScoped<RecipeSearchService>();
        services.AddScoped<RecipeSearchFilterService>();
        services.AddScoped<RecipeSearchFilterMaterializer>();
        services.AddScoped<RecipeSearchFilterBackfillService>();
        services.AddSingleton<RecipeSearchContinuationStore>();
        services.AddSingleton(sp => new RecipeSearchFilterOptions(
            configuration,
            sp.GetRequiredService<ILogger<RecipeSearchFilterOptions>>()));
        services.AddSingleton<IRecipeSearchDocumentBuilder, RecipeSearchDocumentBuilder>();
        services.AddScoped<SearchIndexWorkflow>();
        services.AddScoped<SearchReconciliationWorkflow>();
        services.AddSingleton<ISearchTelemetry, LoggingSearchTelemetry>();

        if (registerPostgresRepositories)
        {
            services.AddScoped<RecipeLexicalSearchRepository>();
            services.AddScoped<RecipeSemanticSearchRepository>();
        }

        return services;
    }
}
