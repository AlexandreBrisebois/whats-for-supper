using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementBackupService(
    RecipeDbContext db,
    IRecipeStore recipeStore,
    DataRootResolver dataRoot,
    ManagementSearchService searchService,
    ILogger logger)
{
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);

    private string DataRoot => dataRoot.Root;

    public async Task<object> BackupAsync(
        Func<CancellationToken, Task> exportSupperServingsAsync,
        Func<string, CancellationToken, bool, Task> exportInterestAsync)
    {
        await using var snapshotTransaction = await VotingBoundary.BeginAsync(db);
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE recipes IN EXCLUSIVE MODE");
        if (await db.RecipePhysicalDeletions.AsNoTracking().AnyAsync(x => x.CompletedAt == null))
            throw new RecoveryBusyException("Complete or reconcile pending recipe physical retirement before backing up live recipe files.");

        var dbMembers = await db.FamilyMembers.AsNoTracking().ToListAsync();

        var historyRecipeIds = await db.WeeklyHouseholdInterests.Select(h => h.RecipeId).Distinct().ToArrayAsync();
        var recipes = await db.Recipes.IgnoreQueryFilters().AsNoTracking().Where(r => r.DeletedAt == null || historyRecipeIds.Contains(r.Id)).ToListAsync();
        int backedUpCount = 0;
        int recipesWritten = 0;
        int recipesUnchangedSkipped = 0;
        var recipesRoot = Path.Combine(DataRoot, "recipes");
        var isLocalStore = recipeStore is LocalRecipeStore;

        foreach (var recipe in recipes)
        {
            await using var pdfSource = await recipeStore.ReadSourcePdfAsync(recipe.Id);
            var isReady = (!string.IsNullOrEmpty(recipe.Name) && recipe.ImageCount > 0)
                       || (!string.IsNullOrEmpty(recipe.Name) && recipe.IsSynthesized);
            if (!historyRecipeIds.Contains(recipe.Id) && pdfSource is null && !isReady &&
                string.IsNullOrEmpty(recipe.RawMetadata) &&
                recipe.StructuredContent is null &&
                string.IsNullOrEmpty(recipe.Notes) &&
                recipe.Rating == RecipeRating.Unknown)
            {
                continue;
            }

            var existing = await recipeStore.ReadInfoAsync(recipe.Id);
            RecipeInfo info;
            if (existing != null)
            {
                if (recipe.StructuredContent is not null)
                {
                    existing.AddedBy = recipe.AddedBy;
                    existing.CreatedAt = recipe.CreatedAt;
                    existing.ImageCount = recipe.ImageCount;
                    existing.FinishedDishImageIndex = recipe.FinishedDishIndex;
                    existing.IsReady = recipe.IsReady;
                }
                existing.RotationVersion = 1;
                if (pdfSource is not null || historyRecipeIds.Contains(recipe.Id)) existing.IsReady = recipe.IsReady;
                existing.DeletedAt = recipe.DeletedAt;
                existing.Notes = recipe.Notes;
                existing.Rating = recipe.Rating;
                existing.Description = recipe.Description;
                existing.Name = recipe.Name;
                existing.IsDiscoverable = recipe.IsDiscoverable;
                existing.RotationHumanOff = recipe.RotationHumanOff;
                existing.RotationSource = recipe.RotationSource;
                existing.CookedSuppressed = recipe.CookedSuppressed;
                existing.SupperSuitable = recipe.SupperSuitable;
                existing.IsVegetarian = recipe.IsVegetarian;
                existing.TotalTime = recipe.TotalTime;
                existing.LastCookedDate = recipe.LastCookedDate;
                existing.IsSynthesized = recipe.IsSynthesized;
                existing.SourceUrl = recipe.SourceUrl;
                existing.CuisineType = recipe.CuisineType;
                existing.MealTypes = recipe.MealTypes;
                existing.Focuses = recipe.Focuses;
                info = existing;
            }
            else
            {
                info = new RecipeInfo
                {
                    IsReady = recipe.StructuredContent is not null || pdfSource is not null || historyRecipeIds.Contains(recipe.Id) ? recipe.IsReady : null,
                    DeletedAt = recipe.DeletedAt,
                    Id = recipe.Id,
                    Notes = recipe.Notes,
                    Rating = recipe.Rating,
                    Description = recipe.Description,
                    Name = recipe.Name,
                    AddedBy = recipe.AddedBy,
                    ImageCount = recipe.ImageCount,
                    FinishedDishImageIndex = recipe.FinishedDishIndex,
                    IsSynthesized = recipe.IsSynthesized,
                    CreatedAt = recipe.CreatedAt,
                    IsDiscoverable = recipe.IsDiscoverable,
                    RotationVersion = 1,
                    RotationHumanOff = recipe.RotationHumanOff,
                    RotationSource = recipe.RotationSource,
                    CookedSuppressed = recipe.CookedSuppressed,
                    SupperSuitable = recipe.SupperSuitable,
                    IsVegetarian = recipe.IsVegetarian,
                    TotalTime = recipe.TotalTime,
                    LastCookedDate = recipe.LastCookedDate,
                    SourceUrl = recipe.SourceUrl,
                    CuisineType = recipe.CuisineType,
                    MealTypes = recipe.MealTypes,
                    Focuses = recipe.Focuses
                };
            }

            var recipeJson = ManagementSharedHelpers.SerializeRecipeBackup(recipe);
            if (isLocalStore)
            {
                var recipeDir = Path.Combine(recipesRoot, recipe.Id.ToString());
                var infoJson = JsonSerializer.Serialize(info, JsonDefaults.CamelCase);
                var infoChanged = await ManagementSharedHelpers.WriteIfChangedAtomicallyAsync(
                    Path.Combine(recipeDir, "recipe.info"), infoJson, CancellationToken.None);
                var jsonChanged = await ManagementSharedHelpers.WriteIfChangedAtomicallyAsync(
                    Path.Combine(recipeDir, "recipe.json"), recipeJson, CancellationToken.None);
                if (infoChanged || jsonChanged) recipesWritten++;
                else recipesUnchangedSkipped++;
            }
            else
            {
                await recipeStore.WriteInfoAsync(info);
                await recipeStore.WriteRecipeJsonAsync(recipe.Id, recipeJson);
                recipesWritten++;
            }

            backedUpCount++;
        }

        var weeklyPlans = await db.WeeklyPlans.AsNoTracking().OrderBy(p => p.WeekStartDate).ThenBy(p => p.Id).ToListAsync();
        foreach (var plan in weeklyPlans)
        {
            plan.VotingRoundId = null;
            plan.LastClosedRoundId = null;
        }

        var calendarEvents = await db.CalendarEvents.AsNoTracking().OrderBy(e => e.Date).ThenBy(e => e.MealSlot).ThenBy(e => e.Id).ToListAsync();
        var supperDishes = (await db.SupperDishes
                .AsNoTracking()
                .OrderBy(d => d.OccurrenceId)
                .ThenBy(d => d.Position)
                .ThenBy(d => d.RecipeId)
                .ToListAsync())
            .Select(SupperDishBackupDto.FromEntity)
            .GroupBy(d => d.OccurrenceId)
            .ToDictionary(g => g.Key, g => g.ToList());
        var nestedCalendarEvents = calendarEvents
            .Select(e => CalendarEventWithDishesBackupDto.FromEntity(
                e,
                supperDishes.TryGetValue(e.Id, out var list) ? list : []))
            .ToList();

        var hostingOccasions = await db.HostingOccasions
            .AsNoTracking()
            .OrderBy(o => o.SupperDate)
            .ThenBy(o => o.CreatedAt)
            .ThenBy(o => o.Id)
            .ToListAsync();
        var hostingGuestTokens = (await db.HostingGuestTokens
                .AsNoTracking()
                .OrderBy(t => t.OccasionId)
                .ThenBy(t => t.ParticipantId)
                .ThenBy(t => t.TokenSha256)
                .ToListAsync())
            .Select(HostingGuestTokenBackupDto.FromEntity)
            .GroupBy(t => t.OccasionId)
            .ToDictionary(g => g.Key, g => g.ToList());
        var nestedHostingOccasions = hostingOccasions
            .Select(o => HostingOccasionWithTokensBackupDto.FromEntity(
                o,
                hostingGuestTokens.TryGetValue(o.Id, out var tokens) ? tokens : []))
            .ToList();

        var ingredientCategories = await db.IngredientCategories.AsNoTracking().OrderBy(c => c.NormalizedKey).ToListAsync();

        var importReports = (await db.RecipeImportReports
                .AsNoTracking()
                .OrderBy(report => report.RecipeId)
                .ToListAsync())
            .Select(RecipeImportReportBackup.FromEntity)
            .ToList();

        var groceryExtras = await db.GroceryExtraOccurrences.AsNoTracking()
            .OrderBy(extra => extra.WeekStartDate)
            .ThenBy(extra => extra.Id)
            .ToListAsync();

        var pendingDir = SyncBundlePublisher.BeginStage(DataRoot);
        try
        {
            SupperServingsBackup? servingsSnapshot = null;
            using (SyncBundlePublisher.EnterStageScope(pendingDir))
            {
                await exportSupperServingsAsync(CancellationToken.None);
                var stagedServingsPath = Path.Combine(pendingDir, ".supper-servings.stage.json");
                if (File.Exists(stagedServingsPath))
                {
                    servingsSnapshot = await ManagementSharedHelpers.ReadJsonAsync<SupperServingsBackup>(stagedServingsPath, CancellationToken.None);
                    File.Delete(stagedServingsPath);
                }
            }

            var householdState = new HouseholdStateEnvelope(
                SyncBundlePublisher.HouseholdStateSchemaVersion,
                DateTimeOffset.UtcNow,
                dbMembers,
                servingsSnapshot,
                nestedCalendarEvents,
                nestedHostingOccasions,
                new GroceryExtraBackup(1, groceryExtras),
                importReports);
            await ManagementSharedHelpers.WriteJsonAsync(
                Path.Combine(pendingDir, SyncBundlePublisher.HouseholdStateFileName),
                householdState,
                CancellationToken.None);

            await WriteWeeklyPlansJsonlAsync(
                Path.Combine(pendingDir, SyncBundlePublisher.WeeklyPlansFileName),
                weeklyPlans,
                CancellationToken.None);

            await StreamingCsvCodec.WriteIngredientCategoriesAsync(
                Path.Combine(pendingDir, SyncBundlePublisher.IngredientCategoriesFileName),
                ingredientCategories,
                CancellationToken.None);

            await searchService.ExportReadySidecarsAsync(
                Path.Combine(pendingDir, SyncBundlePublisher.SearchEmbeddingsFileName),
                CancellationToken.None);

            await exportInterestAsync(
                Path.Combine(pendingDir, SyncBundlePublisher.WeeklyHouseholdInterestFileName),
                CancellationToken.None,
                true);

            SyncBundlePublisher.Publish(DataRoot, pendingDir, CancellationToken.None);
        }
        catch
        {
            SyncBundlePublisher.DiscardStage(pendingDir);
            throw;
        }

        if (snapshotTransaction is not null) await snapshotTransaction.CommitAsync();

        SyncBundlePublisher.CleanupLegacyArtifacts(
            DataRoot,
            recipesRoot,
            Environment.GetEnvironmentVariable("WORKFLOWS_ROOT"));

        logger.LogInformation(
            "Backed up {Count} recipes (written={Written}, unchangedSkipped={Skipped}), {Plans} weekly plans, {Events} calendar events, {Categories} categories to sync bundle",
            backedUpCount,
            recipesWritten,
            recipesUnchangedSkipped,
            weeklyPlans.Count,
            nestedCalendarEvents.Count,
            ingredientCategories.Count);

        return new
        {
            Message = $"Updated/Created {backedUpCount} metadata files. Weekly plans and calendar events also backed up.",
            FilesProcessed = backedUpCount,
            RecipesWritten = recipesWritten,
            RecipesUnchangedSkipped = recipesUnchangedSkipped
        };
    }

    private static async Task WriteWeeklyPlansJsonlAsync(string path, List<WeeklyPlan> weeklyPlans, CancellationToken ct)
    {
        await using var stream = new FileStream(path, FileMode.Create, FileAccess.Write, FileShare.None, StreamBufferSize, useAsync: true);
        await using var writer = new StreamWriter(stream, Utf8NoBom, StreamBufferSize);
        foreach (var plan in weeklyPlans)
        {
            ct.ThrowIfCancellationRequested();
            var line = JsonSerializer.Serialize(plan, ManagementSharedHelpers.CompactCamelCase);
            await writer.WriteLineAsync(line.AsMemory(), ct);
        }
        await writer.FlushAsync(ct);
    }
}

internal sealed record SupperDishBackupDto(
    Guid OccurrenceId,
    Guid RecipeId,
    string Role,
    short Position,
    DateOnly? PreparedOn,
    DateTimeOffset? PreparedAtUtc)
{
    public static SupperDishBackupDto FromEntity(SupperDish dish) => new(
        dish.OccurrenceId,
        dish.RecipeId,
        dish.Role,
        dish.Position,
        dish.PreparedOn,
        dish.PreparedAtUtc);
}

internal sealed record HostingOccasionBackupDto(
    Guid Id,
    Guid? ScheduleEntryId,
    DateOnly SupperDate,
    string Status,
    int Version,
    string Document,
    DateTimeOffset CreatedAt,
    DateTimeOffset UpdatedAt)
{
    public static HostingOccasionBackupDto FromEntity(HostingOccasion occasion) => new(
        occasion.Id,
        occasion.ScheduleEntryId,
        occasion.SupperDate,
        occasion.Status,
        occasion.Version,
        occasion.Document,
        occasion.CreatedAt,
        occasion.UpdatedAt);
}

internal sealed record HostingGuestTokenBackupDto(
    string TokenSha256,
    Guid OccasionId,
    Guid ParticipantId)
{
    public static HostingGuestTokenBackupDto FromEntity(HostingGuestToken token) => new(
        token.TokenSha256,
        token.OccasionId,
        token.ParticipantId);
}
