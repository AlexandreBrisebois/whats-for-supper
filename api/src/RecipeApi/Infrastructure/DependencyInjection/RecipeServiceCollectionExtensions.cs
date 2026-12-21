using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Captures;
using RecipeApi.Services.Categorization;
using RecipeApi.Services.ImportReports;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Infrastructure.DependencyInjection;

public static class RecipeServiceCollectionExtensions
{
    public static IServiceCollection AddRecipeServices(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddHttpClient();
        services.AddScoped<RecipeRepository>();
        services.AddScoped<RecipeImportAndStatusService>();
        services.AddScoped<ManualRecipeCreationService>();
        services.AddScoped<UserRecipeHeroService>();
        services.AddScoped<ZeroAiUrlRecipeExtractor>();
        services.AddScoped<RecipeAiFillService>();
        services.AddScoped<RecipeQueryService>();
        services.AddScoped<RecipeShareBundleService>();
        services.AddScoped<RecipeMutationService>();
        services.AddScoped<RecipeLifecycleService>();
        services.AddScoped<RecipeMediaService>();
        services.AddScoped<RecipeCategorizer>();
        services.AddScoped<RecipeInfoSyncService>();
        services.AddScoped<StructuredRecipeContentStore>();
        services.AddScoped<PdfCaptureService>();
        services.AddScoped<RecipePurgeService>();
        services.AddScoped<CaptureActivityReader>();
        services.AddScoped<CaptureFailureCommandService>();
        services.AddScoped<CaptureFailureService>(sp => new CaptureFailureService(
            sp.GetRequiredService<CaptureActivityReader>(),
            sp.GetRequiredService<CaptureFailureCommandService>()));
        services.AddScoped<RecipeImportService>();
        services.AddScoped<SuspectedDuplicateReportService>();
        services.AddScoped<RecipeImportReportLifecycleService>();
        services.AddScoped<RecipeImportReportService>(sp => new RecipeImportReportService(
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetService<IWorkflowOrchestrator>(),
            sp.GetService<ILogger<RecipeImportReportService>>(),
            sp.GetRequiredService<SuspectedDuplicateReportService>(),
            sp.GetRequiredService<RecipeImportReportLifecycleService>(),
            sp.GetService<IAiCapabilityService>()));
        services.AddScoped<RecipeImportBulkService>();
        services.AddScoped<FoodVocabularyStore>();
        services.AddScoped<FoodVocabularySeeder>();
        services.AddScoped<HouseholdFoodOverrideStore>();
        services.AddScoped<FamilyService>();
        services.AddScoped<BootstrapService>();
        services.AddScoped<SettingsService>();
        services.AddSingleton<FeatureFlagRegistry>();
        services.AddScoped<FeatureFlagService>();
        services.AddScoped<GoToService>();
        services.AddScoped<IValidationService, ValidationService>();
        services.AddSingleton<IRecipeImageOptimizer, RecipeImageOptimizer>();
        services.AddScoped<ImageService>();
        services.AddAiBatchCoordination();
        services.AddManagementServices();
        services.Configure<VegetarianClassificationOptions>(configuration.GetSection("VegetarianClassification"));
        services.AddSingleton<VegetarianClassificationPolicy>();
        return services;
    }
}
