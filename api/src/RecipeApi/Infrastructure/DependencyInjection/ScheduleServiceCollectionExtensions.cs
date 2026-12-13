using RecipeApi.Services;
using RecipeApi.Services.Hosting;
using RecipeApi.Services.Processors;
using RecipeApi.Workflow;

namespace RecipeApi.Infrastructure.DependencyInjection;

/// <summary>
/// Registers schedule, hosting, voting, grocery, and supper projection services.
/// </summary>
public static class ScheduleServiceCollectionExtensions
{
    public static IServiceCollection AddScheduleAndGroceryServices(this IServiceCollection services)
    {
        services.AddSingleton<AisleMapper>();
        services.AddSingleton<SseConnectionManager>();
        services.AddScoped<IScheduleEventPublisher, SseEventPublisher>();
        services.AddSingleton<VotingSession>();
        services.AddScoped<DiscoveryService>();
        services.AddScoped<ScheduleReadService>();
        services.AddScoped<ScheduleVotingService>();
        services.AddScoped<ScheduleMovementService>();
        services.AddScoped<ScheduleAssignmentService>();
        services.AddScoped<SchedulePreparationService>();
        services.AddScoped<SupperDishService>();
        services.AddScoped<ScheduleGapFillService>();
        services.AddScoped<ScheduleWeekRefreshService>();
        services.AddScoped<ScheduleLifecycleService>();
        services.AddScoped<GroceryMutationService>();
        services.AddSingleton<HostingWriteCoordinator>();
        services.AddScoped<HostingCommitNotifier>();
        services.AddScoped<HostingSharedContext>();
        services.AddScoped<HostingOccasionService>();
        services.AddScoped<HostingParticipantService>();
        services.AddScoped<HostingVotingService>();
        services.AddScoped<HostingGuestAccessService>();
        services.AddSingleton<GroceryCheckCoordinator>();
        services.AddScoped<GroceryWeekSupplyCollector>();
        services.AddScoped<GroceryWeekPlanReconciler>();
        services.AddScoped<GroceryRecomputeService>();
        services.AddScoped<SupperServingsService>();
        services.AddScoped<IngredientProjectionService>();
        services.AddScoped<SupperProjectionInvalidation>();
        services.AddScoped<ISupperProjectionPublisher, SupperProjectionPublisher>();
        services.AddScoped<IWorkflowProcessor, RefreshSupperGroceriesProcessor>();
        services.AddScoped<GroceryExtraService>();
        services.AddScoped<GroceryExtraRolloverService>();
        services.AddScoped<IngredientCategoryService>();
        services.AddScoped<GroceryPresentationService>();
        services.AddSingleton<HistoricalInterestOptions>();
        services.AddScoped<HistoricalInterestService>();
        services.AddSingleton<RecipeRotationOptions>();
        return services;
    }
}
