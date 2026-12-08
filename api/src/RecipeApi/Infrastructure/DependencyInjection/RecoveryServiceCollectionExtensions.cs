using RecipeApi.Services;

namespace RecipeApi.Infrastructure.DependencyInjection;

/// <summary>
/// Registers recovery, storage, clock, calendar, and prompt infrastructure services.
/// </summary>
public static class RecoveryServiceCollectionExtensions
{
    public static IServiceCollection AddRecoveryAndStorageServices(this IServiceCollection services)
    {
        services.AddSingleton<DataRootResolver>();
        services.AddSingleton<RecipesRootResolver>();
        services.AddSingleton<WorkflowRootResolver>();
        services.AddSingleton<IStorageProvider, LocalStorageProvider>();
        services.AddSingleton<IPromptRepository, EmbeddedPromptRepository>();
        services.AddScoped<RecoverySnapshotService>();
        services.AddScoped<RecoveryBoundary>();
        services.AddSingleton<IRecoveryCheckpoint, NoOpRecoveryCheckpoint>();
        services.AddSingleton<IClock, SystemClock>();
        services.AddSingleton<DeploymentCalendar>();
        services.AddSingleton<CronScheduleCalculator>();
        services.AddSingleton<DemoModeOptions>();
        return services;
    }
}
