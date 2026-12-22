using Microsoft.Extensions.AI;
using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Categorization;
using RecipeApi.Services.ImportReports;
using RecipeApi.Services.Processors;
using RecipeApi.Services.Recipes;
using RecipeApi.Services.Workflow;
using RecipeApi.Workflow;

namespace RecipeApi.Infrastructure.DependencyInjection;

public static class WorkflowServiceCollectionExtensions
{
    private static readonly string[] DemoBypassProcessorNames =
    [
        "ExtractRecipe",
        "GenerateDescription",
        "SynthesizeRecipe",
        "WebAcquisition",
        "CategorizeIngredients"
    ];

    private static readonly string[] ManagementProcessorNames =
    [
        "SyncToDisk",
        "SyncFromDisk",
        "ExportRecipes",
        "ImportRecipes",
        "PruneWorkflows",
        "ProcessMaintenanceCommands",
        "PruneMaintenanceCommands",
        "GenerateDreamingReport",
        "CaptureDemoState",
        "RestoreDemoState"
    ];

    public static IServiceCollection AddWorkflowServices(this IServiceCollection services, IConfiguration configuration)
    {
        services.AddScoped<WorkflowRepository>();
        services.AddScoped<WorkflowResumeService>();
        services.AddScoped<IWorkflowOrchestrator, WorkflowOrchestrator>();
        services.AddSingleton<IRecipeStore, LocalRecipeStore>();
        services.AddSingleton<IPdfPageRenderer, PdfProcessRenderer>();
        services.AddScoped<DreamingWorkflowSeeder>();
        services.AddScoped<DemoWorkflowSeeder>();

        if (new DemoModeOptions(configuration).Enabled)
        {
            foreach (var processorName in DemoBypassProcessorNames)
            {
                services.AddScoped<IWorkflowProcessor>(sp => new DemoModeBypassProcessor(
                    processorName,
                    sp.GetRequiredService<DemoModeOptions>()));
            }
        }

        services.AddScoped<IWorkflowProcessor>(sp => new WebAcquisitionAgent(
            sp.GetRequiredService<IChatClient>(),
            sp.GetRequiredService<RecipeRepository>(),
            sp.GetRequiredService<IPromptRepository>(),
            sp.GetRequiredService<HttpClient>(),
            sp.GetRequiredService<ILogger<WebAcquisitionAgent>>(),
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<IClock>()));

        services.AddScoped<IWorkflowProcessor, ExtractRecipeProcessor>();
        services.AddScoped<IWorkflowProcessor, GenerateDescriptionProcessor>();
        services.AddScoped<IWorkflowProcessor, SynthesizeRecipeProcessor>();
        services.AddScoped<IWorkflowProcessor, PdfConversionProcessor>();
        services.AddScoped<IWorkflowProcessor, RecipeHeroAgent>();
        services.AddScoped<IWorkflowProcessor, SyncRecipeProcessor>();
        services.AddScoped<IWorkflowProcessor, CategorizeIngredientsProcessor>();
        services.AddScoped<IWorkflowProcessor>(sp => new CategorizeRecipeProcessor(
            sp.GetRequiredService<RecipeDbContext>(),
            sp.GetRequiredService<RecipeCategorizer>(),
            sp.GetRequiredService<RecipeInfoSyncService>(),
            sp.GetRequiredService<IScheduleEventPublisher>(),
            sp.GetRequiredService<ILogger<CategorizeRecipeProcessor>>()));
        services.AddScoped<IWorkflowProcessor, ClassifyRecipeVegetarianProcessor>();
        services.AddScoped<IWorkflowProcessor, BackfillVegetarianClassificationProcessor>();
        services.AddScoped<IWorkflowProcessor, BackfillRecipeCategorizationProcessor>();
        services.AddScoped<IWorkflowProcessor, VegetarianClassificationStatusProcessor>();
        services.AddScoped<IWorkflowProcessor, CorpusRebuildCoordinatorProcessor>();
        services.AddScoped<IWorkflowProcessor, RecipeReadyProcessor>();
        services.AddScoped<IWorkflowProcessor, FinalizeOverdueMealsProcessor>();
        services.AddScoped<IWorkflowProcessor, CloseExpiredVotingProcessor>();
        services.AddScoped<IWorkflowProcessor, ReconcileRecipeRotationProcessor>();
        services.AddScoped<IWorkflowProcessor, MaterializeRecipeSearchFiltersProcessor>();
        services.AddScoped<DuplicateLibrarySweepService>();
        services.AddScoped<IWorkflowProcessor, DetectDuplicateRecipesProcessor>();
        services.AddScoped<IWorkflowProcessor, RolloverGroceryExtrasProcessor>();
        services.AddScoped<IWorkflowProcessor, CompleteRecipeImportReportProcessor>();
        services.AddScoped<IWorkflowProcessor, QueueRecipeSearchIndexProcessor>();
        services.AddScoped<IWorkflowProcessor>(sp => sp.GetRequiredService<SearchIndexWorkflow>());
        services.AddScoped<IWorkflowProcessor>(sp => sp.GetRequiredService<SearchReconciliationWorkflow>());
        services.AddScoped<IWorkflowProcessor, WorkflowProcessor>();

        foreach (var managementAction in ManagementProcessorNames)
        {
            services.AddScoped<IWorkflowProcessor>(sp => new ManagementProcessor(
                sp.GetRequiredService<ManagementService>(),
                sp.GetRequiredService<RecipeDbContext>(),
                managementAction));
        }

        services.AddHostedService<RecoveryReconciler>();
        services.AddHostedService<DreamingWorkflowSeederHostedService>();
        services.AddHostedService<RecipeSearchFilterBackfillHostedService>();
        services.AddHostedService<DemoWorkflowSeederHostedService>();
        services.AddSingleton<WorkflowFailureNotifier>();
        services.AddSingleton<WorkflowCompletionReconciler>();
        services.AddSingleton<WorkflowZombieReaper>();
        services.AddSingleton<WorkflowTaskExecutor>();
        services.AddHostedService<WorkflowWorker>();
        services.AddAiBatchProcessing();
        services.Configure<WorkflowRetryOptions>(configuration.GetSection("WorkflowRetry"));
        return services;
    }
}
