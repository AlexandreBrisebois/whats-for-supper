using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

internal static class TestRecipeSearchService
{
    public static RecipeSearchService Create(
        IClock clock,
        HistoricalInterestService historicalInterest,
        RecipeDbContext db,
        DeploymentCalendar deploymentCalendar,
        ISearchTelemetry? telemetry = null,
        RecipeSearchContinuationStore? continuationStore = null,
        GoToService? goToService = null,
        IEmbeddingProvider? embeddingProvider = null,
        RecipeLexicalSearchRepository? lexicalRepository = null,
        RecipeSemanticSearchRepository? semanticRepository = null,
        RecipeSearchRolloutOptions? rolloutOptions = null,
        RecipeSearchFilterOptions? filterOptions = null,
        DemoModeOptions? demoMode = null)
    {
        var store = continuationStore ?? new RecipeSearchContinuationStore(clock);
        var browse = new RecipeSearchBrowseService(
            clock,
            historicalInterest,
            TestAgentSuggestions.Create(db, clock),
            db,
            store,
            deploymentCalendar,
            filterOptions);
        var retrieval = new RecipeSearchRetrievalService(
            db,
            embeddingProvider,
            lexicalRepository ?? new RecipeLexicalSearchRepository(db, clock),
            semanticRepository,
            rolloutOptions,
            demoMode);
        return new RecipeSearchService(
            clock,
            db,
            telemetry ?? new LoggingSearchTelemetry(NullLogger<LoggingSearchTelemetry>.Instance),
            goToService ?? new GoToService(clock, db, NullLogger<GoToService>.Instance),
            browse,
            retrieval);
    }
}
