using RecipeApi.Services;

namespace RecipeApi.Infrastructure.DependencyInjection;

/// <summary>
/// Registers recipe, vocabulary, import, family, and settings domain services.
/// </summary>
public static class RecipeServiceCollectionExtensions
{
    public static IServiceCollection AddRecipeServices(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<RecipeRepository>();
        services.AddScoped<RecipeService>();
        services.AddScoped<StructuredRecipeContentStore>();
        services.AddScoped<PdfCaptureService>();
        services.AddScoped<RecipePurgeService>();
        services.AddScoped<CaptureFailureService>();
        services.AddScoped<RecipeImportService>();
        services.AddScoped<RecipeImportReportService>();
        services.AddScoped<RecipeImportBulkService>();
        services.AddScoped<FoodVocabularyStore>();
        services.AddScoped<FoodVocabularySeeder>();
        services.AddScoped<RecipeStartupMigrator>();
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
        services.AddScoped<ManagementService>();
        services.Configure<VegetarianClassificationOptions>(configuration.GetSection("VegetarianClassification"));
        services.AddSingleton<VegetarianClassificationPolicy>();
        return services;
    }
}
