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


    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);
        modelBuilder.Entity<HouseholdFoodOverride>().HasIndex(x => x.FoodId).IsUnique().HasFilter("food_id IS NOT NULL").HasDatabaseName("household_food_overrides_food_idx");
        modelBuilder.Entity<HouseholdFoodOverride>().HasIndex(x => x.FallbackKey).IsUnique().HasFilter("fallback_key IS NOT NULL").HasDatabaseName("household_food_overrides_fallback_idx");
        modelBuilder.Entity<HouseholdFoodOverride>().HasIndex(x => x.PresentationSequence).IsUnique().HasDatabaseName("household_food_overrides_sequence_idx");
        modelBuilder.Entity<HouseholdFoodOverride>().ToTable("household_food_overrides", table =>
        {
            table.HasCheckConstraint("household_food_overrides_target_check", "(food_id IS NOT NULL AND food_id <> '00000000-0000-0000-0000-000000000000'::uuid AND fallback_key IS NULL AND dictionary_revision IS NOT NULL AND document_revision IS NOT NULL AND document_sha256 IS NOT NULL AND document_sha256 ~ '^[a-f0-9]{64}$') OR (food_id IS NULL AND fallback_key IS NOT NULL AND btrim(fallback_key) <> '' AND dictionary_revision IS NULL AND document_revision IS NULL AND document_sha256 IS NULL)");
            table.HasCheckConstraint("household_food_overrides_sequence_check", "presentation_sequence ~ '^[1-9][0-9]*$'");
            table.HasCheckConstraint("household_food_overrides_protection_check", "cardinality(protected_fields) > 0 AND protected_fields <@ ARRAY['shoppingName','grocerySection']::text[]");
            table.HasCheckConstraint("household_food_overrides_chronology_check", "updated_at >= created_at AND btrim(revision) <> ''");
        });
        modelBuilder.Entity<WorkflowProcessorAttempt>().HasIndex(x => new { x.TaskId, x.CreatedAt, x.Id })
            .HasDatabaseName("workflow_processor_attempts_task_idx");
        modelBuilder.Entity<WorkflowProcessorAttempt>().ToTable("workflow_processor_attempts", table =>
            table.HasCheckConstraint("workflow_processor_attempts_outcome_check", "(outcome IS NULL AND outcome_hash IS NULL AND observed_at IS NULL) OR (outcome IS NOT NULL AND outcome_hash IS NOT NULL AND observed_at IS NOT NULL)"));
        modelBuilder.Entity<WorkflowResetIntent>().HasIndex(x => x.TaskId).IsUnique()
            .HasFilter("applied_at IS NULL").HasDatabaseName("workflow_reset_intents_pending_task_idx");
        modelBuilder.Entity<WorkflowResetIntent>().HasIndex(x => new { x.CreatedAt, x.Id })
            .HasFilter("applied_at IS NULL").HasDatabaseName("workflow_reset_intents_pending_order_idx");
        modelBuilder.Entity<RecipePhysicalDeletion>().HasIndex(x => x.OperationId).IsUnique().HasDatabaseName("recipe_physical_deletions_operation_id_idx");
        modelBuilder.Entity<RecipePhysicalDeletion>().ToTable("recipe_physical_deletions", table =>
        {
            table.HasCheckConstraint("recipe_physical_deletions_kind_check", "kind IN ('purge', 'delete', 'failed-capture')");
            table.HasCheckConstraint("recipe_physical_deletions_receipt_check", "(files_delivered_at IS NOT NULL OR files_removed IS NULL) AND (completed_at IS NULL OR files_delivered_at IS NOT NULL)");
        });
        modelBuilder.Entity<MaintenanceCommandLifecycleRecord>().HasKey(x => new { x.Id, x.Disposition });
        modelBuilder.Entity<MaintenanceCommandLifecycleRecord>().ToTable("maintenance_command_lifecycle_records", table =>
            table.HasCheckConstraint("maintenance_command_lifecycle_records_disposition_check", "disposition IN ('retention-started', 'pruned')"));
        modelBuilder.Entity<WorkflowLifecycleRecord>().ToTable("workflow_lifecycle_records", table =>
            table.HasCheckConstraint("workflow_lifecycle_records_disposition_check", "disposition IN ('cleared', 'pruned')"));
        modelBuilder.Entity<RecipeFilePublication>().HasKey(x => new { x.RecipeId, x.OperationId });
        modelBuilder.Entity<RecipeFilePublication>().HasOne<Recipe>().WithMany().HasForeignKey(x => x.RecipeId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<StructuredRecipeOperation>().HasKey(x => new { x.RecipeId, x.OperationId });
        modelBuilder.Entity<StructuredRecipeOperation>().HasOne<Recipe>().WithMany().HasForeignKey(x => x.RecipeId).OnDelete(DeleteBehavior.Cascade);
        modelBuilder.Entity<RecoveryPublication>().ToTable("recovery_publication", t => t.HasCheckConstraint("recovery_publication_singleton", "id = 1"));
        modelBuilder.Entity<VotingRoundState>().HasKey(x => x.Id);
        modelBuilder.Entity<WeeklyHouseholdInterest>(entity =>
        {
            entity.HasKey(x => new { x.WeekStartDate, x.RecipeId });
            entity.HasOne<Recipe>().WithMany().HasForeignKey(x => x.RecipeId).OnDelete(DeleteBehavior.Cascade);
            entity.ToTable("weekly_household_interest", table =>
            {
                table.HasCheckConstraint("weekly_interest_positive", "positive_count > 0");
                table.HasCheckConstraint("weekly_interest_monday", "EXTRACT(ISODOW FROM week_start_date) = 1");
            });
        });

        modelBuilder.Entity<SupperServing>().ToTable("supper_servings", t =>
        {
            t.HasCheckConstraint("supper_servings_override_positive", "override_servings IS NULL OR override_servings > 0");
            t.HasCheckConstraint("supper_servings_inherited_positive", "inherited_servings IS NULL OR inherited_servings > 0");
        });
        modelBuilder.Entity<SupperServing>().Property(x => x.Version).IsConcurrencyToken();
        modelBuilder.Entity<ScheduleRevisionState>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").HasDefaultValue((short)1);
            entity.Property(e => e.Revision).HasColumnName("revision").HasDefaultValue(0L);
            entity.ToTable("schedule_revision_state", t =>
                t.HasCheckConstraint("schedule_revision_state_id_check", "id = 1"));
        });
        modelBuilder.Entity<FamilyMember>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.BrowseViewMode)
                  .HasDefaultValue("list");
            entity.Property(e => e.BrowseSortMode)
                  .HasDefaultValue("alphabetical");
            entity.Property(e => e.CookingViewMode);
            entity.Property(e => e.ContrastMode)
                  .HasColumnName("contrast_mode");
            entity.Property(e => e.CreatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.ToTable("family_members", t =>
            {
                t.HasCheckConstraint(
                    "CK_family_members_browse_view_mode",
                    "browse_view_mode IN ('stack', 'list')");
                t.HasCheckConstraint(
                    "CK_family_members_browse_sort_mode",
                    "browse_sort_mode IN ('alphabetical', 'smart')");
                t.HasCheckConstraint(
                    "CK_family_members_cooking_view_mode",
                    "cooking_view_mode IS NULL OR cooking_view_mode IN ('step-by-step', 'all-steps')");
                t.HasCheckConstraint(
                    "CK_family_members_contrast_mode",
                    "contrast_mode IS NULL OR contrast_mode IN ('standard', 'high')");
            });
        });

        modelBuilder.Entity<FeatureFlagOverride>(entity =>
        {
            entity.HasKey(value => new { value.MemberId, value.FlagKey });
            entity.Property(value => value.UpdatedAt).HasDefaultValueSql("NOW()");
            entity.HasOne(value => value.Member)
                  .WithMany()
                  .HasForeignKey(value => value.MemberId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.ToTable("feature_flag_overrides");
        });

        modelBuilder.Entity<Recipe>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Rating)
                  .HasConversion<short>();
            entity.ToTable("recipes", t =>
            {
                t.HasCheckConstraint("CK_recipes_rating", "rating >= 0 AND rating <= 3");
                t.HasCheckConstraint("recipes_servings_check", "servings IS NULL OR servings > 0");
            });
            entity.Property(e => e.ImageCount)
                  .HasDefaultValue(0);
            entity.Property(e => e.RawMetadata)
                  .HasColumnType("jsonb");
            entity.Property(e => e.Ingredients)
                  .HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.HasOne(e => e.AddedByMember)
                  .WithMany(m => m.Recipes)
                  .HasForeignKey(e => e.AddedBy)
                  .OnDelete(DeleteBehavior.SetNull);

            entity.HasQueryFilter(e => e.DeletedAt == null);

            // Indexes
            entity.HasIndex(e => e.CreatedAt)
                  .IsDescending(true)
                  .HasDatabaseName("idx_recipes_created_at_desc");
            entity.HasIndex(e => e.AddedBy)
                  .HasDatabaseName("idx_recipes_added_by")
                  .HasFilter("added_by IS NOT NULL");
        });

        modelBuilder.Entity<RecipeRepairIntent>().HasKey(e => e.Id);

        modelBuilder.Entity<RecipeImportReport>(entity =>
        {
            entity.HasKey(e => e.RecipeId);
            entity.Property(e => e.Reasons).HasColumnType("text[]");
            entity.Property(e => e.Status)
                  .HasConversion(
                      status => ToDatabaseStatus(status),
                      value => FromDatabaseStatus(value));
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
            entity.HasOne(e => e.Recipe)
                  .WithOne()
                  .HasForeignKey<RecipeImportReport>(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Reporter)
                  .WithMany()
                  .HasForeignKey(e => e.ReportedBy)
                  .OnDelete(DeleteBehavior.SetNull);
            entity.HasOne(e => e.Updater)
                  .WithMany()
                  .HasForeignKey(e => e.UpdatedBy)
                  .OnDelete(DeleteBehavior.SetNull);
            entity.HasIndex(e => e.Status)
                  .HasDatabaseName("idx_recipe_import_reports_status");
            entity.ToTable("recipe_import_reports", table =>
            {
                table.HasCheckConstraint(
                    "CK_recipe_import_reports_reasons_nonempty",
                    "cardinality(reasons) > 0");
                table.HasCheckConstraint(
                    "CK_recipe_import_reports_reasons_allowed_unique",
                    "reasons <@ ARRAY['ingredients', 'steps', 'duplicate']::text[] AND cardinality(reasons) = (CASE WHEN reasons @> ARRAY['ingredients']::text[] THEN 1 ELSE 0 END + CASE WHEN reasons @> ARRAY['steps']::text[] THEN 1 ELSE 0 END + CASE WHEN reasons @> ARRAY['duplicate']::text[] THEN 1 ELSE 0 END)");
                table.HasCheckConstraint(
                    "CK_recipe_import_reports_status",
                    "status IN ('reported', 'reimporting', 'reimport_failed', 'ready_to_review')");
            });
        });

        modelBuilder.Entity<RecipeVote>(entity =>
        {
            entity.HasKey(e => new { e.RecipeId, e.FamilyMemberId });

            entity.Property(e => e.Vote)
                  .HasConversion<short>();

            entity.ToTable("recipe_votes", t =>
                t.HasCheckConstraint("CK_recipe_votes_vote", "vote >= 1 AND vote <= 2"));

            entity.HasOne(e => e.Recipe)
                  .WithMany()
                  .HasForeignKey(e => e.RecipeId)
                  .IsRequired(false)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(e => e.FamilyMember)
                  .WithMany()
                  .HasForeignKey(e => e.FamilyMemberId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.Property(e => e.VotedAt)
                  .HasDefaultValueSql("NOW()");

            entity.HasIndex(e => e.RecipeId)
                  .HasDatabaseName("idx_recipe_votes_recipe_id");
            entity.HasIndex(e => e.FamilyMemberId)
                  .HasDatabaseName("idx_recipe_votes_family_member_id");
        });

        modelBuilder.Entity<WorkflowInstance>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Status)
                  .HasConversion<short>();
            entity.Property(e => e.Parameters)
                  .HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt)
                  .HasDefaultValueSql("NOW()");

            entity.HasMany(e => e.Tasks)
                  .WithOne(t => t.Instance)
                  .HasForeignKey(t => t.InstanceId)
                  .OnDelete(DeleteBehavior.Cascade);

            entity.ToTable("workflow_instances");
        });

        modelBuilder.Entity<WorkflowTask>(entity =>
        {
            entity.HasKey(e => e.TaskId);
            entity.Property(e => e.Status)
                  .HasConversion<short>();
            entity.Property(e => e.Payload)
                  .HasColumnType("jsonb");
            entity.Property(e => e.DependsOn)
                  .HasColumnType("text[]");
            entity.Property(e => e.RetryCount)
                  .HasDefaultValue(0);
            entity.Property(e => e.ErrorMessage)
                  .HasColumnName("error_message");
            entity.Property(e => e.StackTrace)
                  .HasColumnName("stack_trace");
            entity.Property(e => e.CreatedAt)
                  .HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt)
                  .HasDefaultValueSql("NOW()");

            entity.ToTable("workflow_tasks");
        });

        modelBuilder.Entity<RecipeMatch>(entity =>
        {
            entity.HasKey(v => v.RecipeId);
            entity.ToView("vw_recipe_matches");
        });

        modelBuilder.Entity<DiscoveryRecipe>(entity =>
        {
            entity.ToView("vw_discovery_recipes");
        });

        modelBuilder.Entity<CalendarEvent>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Status).HasConversion<short>();
            entity.Property(e => e.MealSlot).HasConversion<short>();
            entity.Property(e => e.CandidateIds).HasColumnType("uuid[]");

            entity.ToTable("calendar_events", t =>
            {
                t.HasCheckConstraint("CK_calendar_events_status", "status >= 0 AND status <= 4");
                t.HasCheckConstraint("calendar_events_non_cooking_check", "((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out', 'mystery') AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))))");
            });

            entity.HasIndex(e => e.Date).HasDatabaseName("idx_calendar_events_date");
            entity.HasIndex(e => new { e.Date, e.MealSlot })
                  .IsUnique()
                  .HasDatabaseName("calendar_events_date_slot_unique");
        });

        modelBuilder.Entity<SupperDish>(entity =>
        {
            entity.HasKey(e => new { e.OccurrenceId, e.RecipeId });
            entity.HasOne(e => e.Occurrence)
                  .WithMany(c => c.Dishes)
                  .HasForeignKey(e => e.OccurrenceId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(e => e.Recipe)
                  .WithMany()
                  .HasForeignKey(e => e.RecipeId)
                  .IsRequired(false);
            entity.HasIndex(e => e.RecipeId)
                  .HasDatabaseName("supper_dishes_recipe_id_idx");
            entity.ToTable("supper_dishes", table =>
            {
                table.HasCheckConstraint("supper_dishes_role_check", "role IN ('main','side','dessert','appetizer','beverage')");
                table.HasCheckConstraint("supper_dishes_prepared_pair_check", "(prepared_on IS NULL AND prepared_at_utc IS NULL) OR (prepared_on IS NOT NULL AND prepared_at_utc IS NOT NULL)");
            });
        });

        modelBuilder.Entity<WeeklyPlan>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Status).HasConversion<short>();
            entity.HasIndex(e => e.WeekStartDate).IsUnique();
            entity.ToTable("weekly_plans");
        });

        modelBuilder.Entity<GroceryExtraOccurrence>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            entity.Property(e => e.LineageId).HasColumnName("lineage_id");
            entity.Property(e => e.PredecessorId).HasColumnName("predecessor_id");
            entity.Property(e => e.WeekStartDate).HasColumnName("week_start_date");
            entity.Property(e => e.Name).HasColumnName("name");
            entity.Property(e => e.CreationName).HasColumnName("creation_name");
            entity.Property(e => e.NormalizedKey).HasColumnName("normalized_key");
            entity.Property(e => e.GrocerySection).HasColumnName("grocery_section");
            entity.Property(e => e.Checked).HasColumnName("checked");
            entity.Property(e => e.RemovedAt).HasColumnName("removed_at");
            entity.Property(e => e.Version).HasColumnName("version").HasDefaultValue(1).IsConcurrencyToken();
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("NOW()");
            entity.HasIndex(e => new { e.LineageId, e.WeekStartDate }).IsUnique();
            entity.HasIndex(e => e.PredecessorId).IsUnique().HasFilter("predecessor_id IS NOT NULL");
            entity.HasOne<GroceryExtraOccurrence>().WithMany().HasForeignKey(e => e.PredecessorId)
                .OnDelete(DeleteBehavior.Restrict);
            entity.ToTable("grocery_extra_occurrences", table =>
            {
                table.HasCheckConstraint("grocery_extra_occurrences_monday", "EXTRACT(ISODOW FROM week_start_date) = 1");
                table.HasCheckConstraint("grocery_extra_occurrences_version", "version >= 1");
                table.HasCheckConstraint("grocery_extra_occurrences_name", "char_length(btrim(name)) >= 1 AND char_length(btrim(name)) <= 200");
                table.HasCheckConstraint("grocery_extra_occurrences_section", "grocery_section IN ('Produce','Meat','Seafood','Dairy & Eggs','Frozen','Bakery','Pantry','Beverages','Deli','Grocery')");
            });
        });

        modelBuilder.Entity<FamilySetting>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasDefaultValueSql("gen_random_uuid()");
            entity.Property(e => e.Value).HasColumnType("jsonb");
            entity.Property(e => e.UpdatedAt).HasDefaultValueSql("NOW()");
            entity.HasIndex(e => e.Key).IsUnique().HasDatabaseName("idx_family_settings_key");
            entity.ToTable("family_settings");
        });

        modelBuilder.Entity<RecipeSearchDocument>(entity =>
        {
            entity.HasKey(e => e.RecipeId);
            entity.Property(e => e.SearchMetadata).HasColumnType("jsonb");
            entity.Property(e => e.IndexStatus).HasDefaultValue("pending");
            entity.Property(e => e.EmbeddingStatus).HasDefaultValue("pending");
            entity.HasIndex(e => e.DocumentText)
                  .HasDatabaseName("idx_recipe_search_documents_document_trgm")
                  .HasMethod("gin")
                  .HasFilter("index_status = 'ready'")
                  .HasOperators("gin_trgm_ops");
            entity.HasOne(e => e.Recipe)
                  .WithOne()
                  .HasForeignKey<RecipeSearchDocument>(e => e.RecipeId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.ToTable("recipe_search_documents", table =>
            {
                table.HasCheckConstraint("CK_recipe_search_documents_index_status", "index_status IN ('pending', 'indexing', 'ready', 'failed')");
                table.HasCheckConstraint("CK_recipe_search_documents_embedding_status", "embedding_status IN ('pending', 'indexing', 'ready', 'failed')");
            });
        });

        modelBuilder.Entity<MaintenanceCommand>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Payload).HasColumnType("jsonb");
            entity.Property(e => e.Result).HasColumnType("jsonb");
            entity.Property(e => e.Attempts).HasDefaultValue(0);
            entity.Property(e => e.CreatedAt).HasDefaultValueSql("NOW()");
            entity.ToTable("maintenance_commands", t =>
                t.HasCheckConstraint("CK_maintenance_commands_status", "status IN ('pending', 'processing', 'completed', 'failed', 'skipped')"));
            entity.HasIndex(e => new { e.Status, e.ScheduledFor, e.CreatedAt })
                  .HasDatabaseName("idx_maintenance_commands_status_scheduled");
            entity.HasIndex(e => new { e.CompletedAt, e.Id })
                  .HasDatabaseName("idx_maintenance_commands_terminal_completed")
                  .HasFilter("status IN ('completed', 'skipped')");
        });

        modelBuilder.Entity<RecipeSearchFilterState>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.CuisinePayload).HasColumnType("jsonb");
            entity.ToTable("recipe_search_filter_state", table =>
                table.HasCheckConstraint("CK_recipe_search_filter_state_singleton", "id = 1"));
        });

        modelBuilder.Entity<RecipeSearchAffinityFact>(entity =>
        {
            entity.HasKey(e => e.RecipeId);
            entity.HasOne(e => e.Recipe)
                .WithOne()
                .HasForeignKey<RecipeSearchAffinityFact>(e => e.RecipeId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.HasIndex(e => e.GeneratedAt).HasDatabaseName("idx_recipe_search_affinity_facts_generated_at");
            entity.ToTable("recipe_search_affinity_facts");
        });

        modelBuilder.Entity<HostingOccasion>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            entity.Property(e => e.ScheduleEntryId).HasColumnName("schedule_entry_id");
            entity.Property(e => e.SupperDate).HasColumnName("supper_date");
            entity.Property(e => e.Status).HasColumnName("status");
            entity.Property(e => e.Version).HasColumnName("version").HasDefaultValue(1).IsConcurrencyToken();
            entity.Property(e => e.Document).HasColumnName("document").HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
            entity.Property(e => e.UpdatedAt).HasColumnName("updated_at").HasDefaultValueSql("NOW()");
            entity.HasOne<CalendarEvent>()
                .WithMany()
                .HasForeignKey(e => e.ScheduleEntryId)
                .OnDelete(DeleteBehavior.SetNull);
            entity.HasIndex(e => e.ScheduleEntryId)
                .IsUnique()
                .HasFilter("schedule_entry_id IS NOT NULL")
                .HasDatabaseName("hosting_occasions_active_entry_idx");
            entity.HasIndex(e => new { e.SupperDate, e.CreatedAt })
                .IsDescending(true, true)
                .HasDatabaseName("hosting_occasions_supper_date_idx");
            entity.ToTable("hosting_occasions", table =>
            {
                table.HasCheckConstraint("hosting_occasions_status_check", "status IN ('open','chosen','cancelled')");
                table.HasCheckConstraint("hosting_occasions_version_check", "version >= 1");
            });
        });

        modelBuilder.Entity<HostingGuestToken>(entity =>
        {
            entity.HasKey(e => e.TokenSha256);
            entity.Property(e => e.TokenSha256).HasColumnName("token_sha256");
            entity.Property(e => e.OccasionId).HasColumnName("occasion_id");
            entity.Property(e => e.ParticipantId).HasColumnName("participant_id");
            entity.HasOne<HostingOccasion>()
                .WithMany()
                .HasForeignKey(e => e.OccasionId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.ToTable("hosting_guest_tokens");
        });

        modelBuilder.Entity<HostingMutationOutcome>(entity =>
        {
            entity.HasKey(e => e.Id);
            entity.Property(e => e.Id).HasColumnName("id").ValueGeneratedNever();
            entity.Property(e => e.OccasionId).HasColumnName("occasion_id");
            entity.Property(e => e.InputHash).HasColumnName("input_hash");
            entity.Property(e => e.Outcome).HasColumnName("outcome").HasColumnType("jsonb");
            entity.Property(e => e.CreatedAt).HasColumnName("created_at").HasDefaultValueSql("NOW()");
            entity.HasOne<HostingOccasion>()
                .WithMany()
                .HasForeignKey(e => e.OccasionId)
                .OnDelete(DeleteBehavior.Cascade);
            entity.ToTable("hosting_mutation_outcomes");
        });
    }


    protected override void OnConfiguring(DbContextOptionsBuilder optionsBuilder)
    {
        base.OnConfiguring(optionsBuilder);
        optionsBuilder.ConfigureWarnings(w =>
            w.Log(RelationalEventId.PendingModelChangesWarning));
    }

    private static string ToDatabaseStatus(RecipeImportReportStatus status) => status switch
    {
        RecipeImportReportStatus.Reported => "reported",
        RecipeImportReportStatus.Reimporting => "reimporting",
        RecipeImportReportStatus.ReimportFailed => "reimport_failed",
        RecipeImportReportStatus.ReadyToReview => "ready_to_review",
        _ => throw new ArgumentOutOfRangeException(nameof(status), status, null)
    };

    private static RecipeImportReportStatus FromDatabaseStatus(string value) => value switch
    {
        "reported" => RecipeImportReportStatus.Reported,
        "reimporting" => RecipeImportReportStatus.Reimporting,
        "reimport_failed" => RecipeImportReportStatus.ReimportFailed,
        "ready_to_review" => RecipeImportReportStatus.ReadyToReview,
        _ => throw new ArgumentOutOfRangeException(nameof(value), value, null)
    };
}
