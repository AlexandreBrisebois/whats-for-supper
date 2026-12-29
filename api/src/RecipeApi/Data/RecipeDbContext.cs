using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using RecipeApi.Models;

namespace RecipeApi.Data;

public class RecipeDbContext(DbContextOptions<RecipeDbContext> options) : DbContext(options)
{
    public DbSet<RecipePhysicalDeletion> RecipePhysicalDeletions => Set<RecipePhysicalDeletion>();
    public DbSet<MaintenanceCommandLifecycleRecord> MaintenanceCommandLifecycleRecords => Set<MaintenanceCommandLifecycleRecord>();
    public DbSet<WorkflowLifecycleRecord> WorkflowLifecycleRecords => Set<WorkflowLifecycleRecord>();
    public DbSet<RecipeFilePublication> RecipeFilePublications => Set<RecipeFilePublication>();
    public DbSet<StructuredRecipeOperation> StructuredRecipeOperations => Set<StructuredRecipeOperation>();
    public DbSet<RecoveryPublication> RecoveryPublications => Set<RecoveryPublication>();
    public DbSet<FamilyMember> FamilyMembers => Set<FamilyMember>();
    public DbSet<Recipe> Recipes => Set<Recipe>();
    public DbSet<WorkflowChildIntent> WorkflowChildIntents => Set<WorkflowChildIntent>();
    public DbSet<WorkflowProcessorAttempt> WorkflowProcessorAttempts => Set<WorkflowProcessorAttempt>();
    public DbSet<WorkflowResetIntent> WorkflowResetIntents => Set<WorkflowResetIntent>();
    public DbSet<WorkflowLaunchIntent> WorkflowLaunchIntents => Set<WorkflowLaunchIntent>();
    public DbSet<RecipeRepairIntent> RecipeRepairIntents => Set<RecipeRepairIntent>();
    public DbSet<RecipeImportReport> RecipeImportReports => Set<RecipeImportReport>();
    public DbSet<DuplicateReviewDismissal> DuplicateReviewDismissals => Set<DuplicateReviewDismissal>();
    public DbSet<WorkflowInstance> WorkflowInstances => Set<WorkflowInstance>();
    public DbSet<WorkflowTask> WorkflowTasks => Set<WorkflowTask>();
    public DbSet<RecipeVote> RecipeVotes => Set<RecipeVote>();
    public DbSet<WeeklyHouseholdInterest> WeeklyHouseholdInterests => Set<WeeklyHouseholdInterest>();
    public DbSet<VotingRoundState> VotingRoundStates => Set<VotingRoundState>();
    public DbSet<RecipeMatch> RecipeMatches => Set<RecipeMatch>();
    public DbSet<DiscoveryRecipe> DiscoveryRecipes => Set<DiscoveryRecipe>();
    public DbSet<CalendarEvent> CalendarEvents => Set<CalendarEvent>();
    public DbSet<SupperDish> SupperDishes => Set<SupperDish>();
    public DbSet<SupperServing> SupperServings => Set<SupperServing>();
    public DbSet<ScheduleRevisionState> ScheduleRevisionStates => Set<ScheduleRevisionState>();
    public DbSet<WeeklyPlan> WeeklyPlans => Set<WeeklyPlan>();
    public DbSet<FamilySetting> FamilySettings => Set<FamilySetting>();
    public DbSet<IngredientCategory> IngredientCategories => Set<IngredientCategory>();
    public DbSet<HouseholdFoodOverride> HouseholdFoodOverrides => Set<HouseholdFoodOverride>();
    public DbSet<RecipeSearchDocument> RecipeSearchDocuments => Set<RecipeSearchDocument>();
    public DbSet<MaintenanceCommand> MaintenanceCommands => Set<MaintenanceCommand>();
    public DbSet<RecipeSearchFilterState> RecipeSearchFilterStates => Set<RecipeSearchFilterState>();
    public DbSet<RecipeSearchAffinityFact> RecipeSearchAffinityFacts => Set<RecipeSearchAffinityFact>();
    public DbSet<FeatureFlagOverride> FeatureFlagOverrides => Set<FeatureFlagOverride>();
    public DbSet<GroceryExtraOccurrence> GroceryExtraOccurrences => Set<GroceryExtraOccurrence>();
    public DbSet<GroceryMutationOutcome> GroceryMutationOutcomes => Set<GroceryMutationOutcome>();
    public DbSet<HostingOccasion> HostingOccasions => Set<HostingOccasion>();
    public DbSet<HostingGuestToken> HostingGuestTokens => Set<HostingGuestToken>();
    public DbSet<HostingMutationOutcome> HostingMutationOutcomes => Set<HostingMutationOutcome>();
    public DbSet<AiBatchJob> AiBatchJobs => Set<AiBatchJob>();
    public DbSet<AiBatchJobItem> AiBatchJobItems => Set<AiBatchJobItem>();
    public DbSet<AgentSuggestion> AgentSuggestions => Set<AgentSuggestion>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.ApplyConfigurationsFromAssembly(typeof(RecipeDbContext).Assembly);
    }

    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        base.OnConfiguring(optionsBuilder);
        optionsBuilder.ConfigureWarnings(w =>
            w.Log(RelationalEventId.PendingModelChangesWarning));
    }
}
