using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Services.Management;

namespace RecipeApi.Infrastructure.DependencyInjection;

/// <summary>
/// Registers household management, backup/restore, demo snapshot, library export/import,
/// and maintenance collaborators.
/// </summary>
public static class ManagementServiceCollectionExtensions
{
    public static IServiceCollection AddManagementServices(this IServiceCollection services)
    {
        services.AddScoped<ManagementQueryService>();

        services.AddScoped(sp => new ManagementSearchService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<RecipesRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementMemberRecoveryService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementSeedService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IRecipeStore>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementArtifactRestoreService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementBackupService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IRecipeStore>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<ManagementSearchService>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementRestoreService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IRecipeStore>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<DemoModeOptions>(),
            sp.GetRequiredService<FoodVocabularyStore>(),
            sp.GetRequiredService<ManagementMemberRecoveryService>(),
            sp.GetRequiredService<ManagementSeedService>(),
            sp.GetRequiredService<ManagementSearchService>(),
            sp.GetRequiredService<ManagementArtifactRestoreService>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementInterestBackupService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<IScheduleEventPublisher>()));
        services.AddScoped(sp => new ManagementSupperServingsBackupService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<DeploymentCalendar>()));
        services.AddScoped(sp => new ManagementBackupRestoreCoordinator(
            sp.GetRequiredService<ManagementBackupService>(),
            sp.GetRequiredService<ManagementRestoreService>(),
            sp.GetRequiredService<ManagementInterestBackupService>(),
            sp.GetRequiredService<ManagementSupperServingsBackupService>()));

        services.AddScoped(sp => new RecipeLibraryExportService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IRecipeStore>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<RecipesRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new RecipeLibraryImportService(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<DataRootResolver>(),
            sp.GetRequiredService<RecipesRootResolver>(),
            sp.GetRequiredService<IClock>(),
            sp.GetRequiredService<DemoModeOptions>(),
            sp.GetRequiredService<FoodVocabularyStore>(),
            sp.GetRequiredService<ManagementArtifactRestoreService>(),
            sp.GetRequiredService<IWorkflowOrchestrator>(),
            sp.GetRequiredService<ILogger<ManagementService>>()));

        services.AddScoped(sp => new ManagementRecipeLibraryCoordinator(
            sp.GetRequiredService<RecipeLibraryExportService>(),
            sp.GetRequiredService<RecipeLibraryImportService>()));

        services.AddScoped<DemoManagementService>();

        services.AddScoped<ManagementMaintenanceCoordinator>();

        services.AddScoped<ManagementService>();
        return services;
    }
}
