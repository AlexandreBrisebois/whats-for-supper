using System.Text;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Management;

internal sealed class ManagementRestoreService(
    RecipeDbContext db,
    IRecipeStore recipeStore,
    DataRootResolver dataRoot,
    IClock clock,
    DemoModeOptions demoMode,
    FoodVocabularyStore? vocabulary,
    ManagementMemberRecoveryService memberRecoveryService,
    ManagementSeedService seedService,
    ManagementSearchService searchService,
    ManagementArtifactRestoreService artifactRestoreService,
    ILogger logger)
{
    private const int StreamBufferSize = 16384;
    private static readonly UTF8Encoding Utf8NoBom = new(encoderShouldEmitUTF8Identifier: false);
    private string DataRoot => dataRoot.Root;

    public async Task<SeedResult> RestoreAsync(
        Func<CancellationToken, Task> readSupperServingsAsync,
        Func<CancellationToken, Task> restoreSupperServingsAsync,
        Func<string, bool, CancellationToken, Task> restoreInterestAsync,
        Func<string, CancellationToken, Task<List<CalendarEvent>>> readCalendarEventsAsync,
        CancellationToken ct = default)
    {
        demoMode.EnsureManagementAvailable();
        _ = readCalendarEventsAsync;
        SyncBundlePublisher.EnsurePublishedOrRecover(DataRoot);
        var result = new SeedResult();
        FoodVocabularyAuthority? vocabularyAuthority = null;
        if (vocabulary is not null)
        {
            try { vocabularyAuthority = await vocabulary.CaptureAuthorityAsync(null, ct); }
            catch (Exception ex) { logger.LogWarning(ex, "Food vocabulary unavailable during restore; restoring without food IDs."); }
        }
        try { await readSupperServingsAsync(ct); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException or UnauthorizedAccessException or FormatException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid supper-servings backup artifact: {Reason}", ex.Message);
        }
        GroceryExtraBackup? groceryExtraBackup = null;
        try { groceryExtraBackup = await artifactRestoreService.ReadGroceryExtraBackupAsync(ct); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException or UnauthorizedAccessException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid grocery-extras backup artifact: {Reason}", ex.Message);
        }

        logger.LogInformation("Starting restore");
        await memberRecoveryService.RestoreFamilyMembersAsync(result, ct);
        var batch = await seedService.LoadRecipesFromStoreAsync(vocabularyAuthority, result, ct);
        await memberRecoveryService.CreatePlaceholderMembersAsync(batch.MissingMemberIds, result, ct);
        await seedService.SaveRestoredRecipesAsync(batch, result, ct);
        await artifactRestoreService.RestoreRecipeImportReportsAsync(ct);
        await searchService.RestoreSidecarsAsync(batch.RecipesToRestore, ct, SyncBundlePublisher.SearchEmbeddingsPath(DataRoot));
        await RestoreWeeklyPlansAsync(result, ct);
        await RestoreCalendarEventsAndHostingAsync(result, ct);
        await InitializeMissingWeeklyPlansAsync(ct);
        await artifactRestoreService.RestoreIngredientCategoriesAsync(ct);
        result.FinishedDishIndicesBackfilled = await BackfillFinishedDishIndicesAsync(ct);
        await restoreInterestAsync(SyncBundlePublisher.WeeklyHouseholdInterestPath(DataRoot), false, ct);
        if (groceryExtraBackup is not null)
        {
            try { await artifactRestoreService.MergeGroceryExtraBackupAsync(groceryExtraBackup, ct); }
            catch (InvalidDataException ex)
            {
                result.Errors++;
                logger.LogWarning("Skipping incompatible grocery-extras backup artifact: {Reason}", ex.Message);
            }
        }
        await restoreSupperServingsAsync(ct);

        logger.LogInformation(
            "Restore complete - Added: {Added}, Updated: {Updated}, Skipped: {Skipped}, WeeklyPlans: {WeeklyPlans}, CalendarEvents: {CalendarEvents}, Backfilled: {Backfilled}, Errors: {Errors}",
            result.RecipesAdded,
            result.RecipesUpdated,
            result.RecipesSkipped,
            result.WeeklyPlansRestored,
            result.CalendarEventsRestored,
            result.FinishedDishIndicesBackfilled,
            result.Errors);
        return result;
    }

    private async Task RestoreWeeklyPlansAsync(SeedResult result, CancellationToken ct)
    {
        var plansPath = SyncBundlePublisher.WeeklyPlansPath(DataRoot);
        if (!File.Exists(plansPath)) return;

        await using var stream = new FileStream(plansPath, FileMode.Open, FileAccess.Read, FileShare.Read, StreamBufferSize, useAsync: true);
        using var reader = new StreamReader(stream, Utf8NoBom, detectEncodingFromByteOrderMarks: true, StreamBufferSize);
        string? line;
        while ((line = await reader.ReadLineAsync(ct)) is not null)
        {
            if (ct.IsCancellationRequested) break;
            if (string.IsNullOrWhiteSpace(line)) continue;
            var plan = JsonSerializer.Deserialize<WeeklyPlan>(line, JsonDefaults.CamelCase);
            if (plan is null) continue;
            if (plan.CreatedAt == default) plan.CreatedAt = clock.UtcNow;
            var existing = await db.WeeklyPlans.FindAsync([plan.Id], ct);
            if (existing == null) db.WeeklyPlans.Add(plan);
            else db.Entry(existing).CurrentValues.SetValues(plan);
            result.WeeklyPlansRestored++;
        }
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} weekly plans.", result.WeeklyPlansRestored);
    }

    private async Task RestoreCalendarEventsAndHostingAsync(SeedResult result, CancellationToken ct)
    {
        HouseholdStateDocument? stateDoc;
        try { stateDoc = await SyncBundlePublisher.TryReadHouseholdStateAsync(DataRoot, ct); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid household-state.json: {Reason}", ex.Message);
            return;
        }
        if (stateDoc is null) return;
        using var _ = stateDoc;

        await RestoreCalendarEventsFromElementAsync(stateDoc.Root, result, ct);
        await RestoreHostingOccasionsFromElementAsync(stateDoc.Root, result, ct);
    }

    private async Task RestoreCalendarEventsFromElementAsync(JsonElement root, SeedResult result, CancellationToken ct)
    {
        List<CalendarEvent> events;
        Dictionary<Guid, List<SupperDishBackupDto>> dishesByOccurrence;
        try { (events, dishesByOccurrence) = ManagementCalendarBackupReader.ParseCalendarEventsAndDishes(root); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid calendarEvents section: {Reason}", ex.Message);
            return;
        }

        foreach (var @event in events)
        {
            if (ct.IsCancellationRequested) break;
            if (dishesByOccurrence.TryGetValue(@event.Id, out var rawDishes) && rawDishes.Count > 0)
            {
                if (await RestoreCalendarEventWithDishesAsync(@event, rawDishes, ct))
                    result.CalendarEventsRestored++;
                continue;
            }
            await UpsertCalendarEventAsync(@event, ct);
            await ReplaceOccurrenceDishesAsync(@event.Id, [], ct);
            result.CalendarEventsRestored++;
        }
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} calendar events.", result.CalendarEventsRestored);
    }

    private async Task<bool> RestoreCalendarEventWithDishesAsync(
        CalendarEvent @event,
        List<SupperDishBackupDto> rawDishes,
        CancellationToken ct)
    {
        var validDishes = new List<SupperDishBackupDto>(rawDishes.Count);
        var seenRecipes = new HashSet<Guid>();
        foreach (var dish in rawDishes.OrderBy(d => d.Position).ThenBy(d => d.RecipeId))
        {
            if (!seenRecipes.Add(dish.RecipeId)) continue;
            if (!await db.Recipes.AnyAsync(r => r.Id == dish.RecipeId, ct))
            {
                logger.LogWarning("Skipping supper dish for event {EventId} because recipe {RecipeId} is missing.", @event.Id, dish.RecipeId);
                continue;
            }
            validDishes.Add(dish);
        }

        if (validDishes.Count == 0)
        {
            logger.LogWarning("Skipping calendar event {EventId} because all of its dish recipes are missing.", @event.Id);
            return false;
        }

        var needsHeadlinePromotion = validDishes.All(d => d.Position != 0);
        await UpsertCalendarEventAsync(@event, ct);
        await ReplaceOccurrenceDishesAsync(
            @event.Id,
            validDishes.Select((dish, index) => new SupperDish
            {
                OccurrenceId = @event.Id,
                RecipeId = dish.RecipeId,
                Role = dish.Role,
                Position = needsHeadlinePromotion ? (short)index : dish.Position,
                PreparedOn = dish.PreparedOn,
                PreparedAtUtc = dish.PreparedAtUtc
            }),
            ct);
        return true;
    }

    private async Task UpsertCalendarEventAsync(CalendarEvent @event, CancellationToken ct)
    {
        var existing = await db.CalendarEvents.FindAsync([@event.Id], ct);
        if (existing == null) db.CalendarEvents.Add(@event);
        else db.Entry(existing).CurrentValues.SetValues(@event);
    }

    private async Task ReplaceOccurrenceDishesAsync(Guid occurrenceId, IEnumerable<SupperDish> dishes, CancellationToken ct)
    {
        var existing = await db.SupperDishes.Where(d => d.OccurrenceId == occurrenceId).ToListAsync(ct);
        if (existing.Count > 0) db.SupperDishes.RemoveRange(existing);
        db.SupperDishes.AddRange(dishes);
    }

    private async Task RestoreHostingOccasionsFromElementAsync(JsonElement root, SeedResult result, CancellationToken ct)
    {
        List<HostingOccasionBackupDto> occasions;
        List<HostingGuestTokenBackupDto> tokens;
        try { (occasions, tokens) = ManagementCalendarBackupReader.ParseHostingOccasionsAndTokens(root); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid hostingOccasions section: {Reason}", ex.Message);
            return;
        }
        if (occasions.Count == 0 && tokens.Count == 0) return;

        var calendarEventIds = await db.CalendarEvents.AsNoTracking().Select(e => e.Id).ToHashSetAsync(ct);
        var backupIds = occasions.Select(o => o.Id).ToHashSet();
        var claimedEntryIds = await db.HostingOccasions
            .AsNoTracking()
            .Where(o => o.ScheduleEntryId != null && !backupIds.Contains(o.Id))
            .Select(o => o.ScheduleEntryId!.Value)
            .ToHashSetAsync(ct);

        var restoredOccasionIds = new HashSet<Guid>();
        foreach (var dto in occasions)
        {
            if (ct.IsCancellationRequested) break;
            if (!restoredOccasionIds.Add(dto.Id)) continue;

            var status = dto.Status;
            var entryId = status == "cancelled" ? null : dto.ScheduleEntryId;
            if (status != "cancelled" && (entryId is null || !calendarEventIds.Contains(entryId.Value) || !claimedEntryIds.Add(entryId.Value)))
            {
                logger.LogWarning(
                    "Downgrading hosting occasion {OccasionId} to cancelled because schedule entry {EntryId} is missing or already claimed.",
                    dto.Id,
                    entryId);
                status = "cancelled";
                entryId = null;
            }

            var entity = new HostingOccasion
            {
                Id = dto.Id,
                ScheduleEntryId = entryId,
                SupperDate = dto.SupperDate,
                Status = status,
                Version = dto.Version,
                Document = dto.Document,
                CreatedAt = dto.CreatedAt == default ? clock.UtcNow : dto.CreatedAt,
                UpdatedAt = dto.UpdatedAt == default ? clock.UtcNow : dto.UpdatedAt,
            };

            var existing = await db.HostingOccasions.FindAsync([entity.Id], ct);
            if (existing is null) db.HostingOccasions.Add(entity);
            else db.Entry(existing).CurrentValues.SetValues(entity);
        }

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} hosting occasions.", restoredOccasionIds.Count);

        var knownOccasionIds = await db.HostingOccasions.AsNoTracking().Select(o => o.Id).ToHashSetAsync(ct);
        var validTokens = tokens
            .Where(t => knownOccasionIds.Contains(t.OccasionId))
            .DistinctBy(t => t.TokenSha256, StringComparer.Ordinal)
            .ToList();
        var incomingTokenHashes = validTokens.Select(t => t.TokenSha256).ToHashSet(StringComparer.Ordinal);

        if (restoredOccasionIds.Count > 0)
        {
            var staleTokens = await db.HostingGuestTokens
                .Where(t => restoredOccasionIds.Contains(t.OccasionId) && !incomingTokenHashes.Contains(t.TokenSha256))
                .ToListAsync(ct);
            if (staleTokens.Count > 0)
                db.HostingGuestTokens.RemoveRange(staleTokens);
        }

        foreach (var dto in validTokens)
        {
            if (ct.IsCancellationRequested) break;
            var entity = new HostingGuestToken
            {
                TokenSha256 = dto.TokenSha256,
                OccasionId = dto.OccasionId,
                ParticipantId = dto.ParticipantId,
            };
            var existing = await db.HostingGuestTokens.FindAsync([entity.TokenSha256], ct);
            if (existing is null) db.HostingGuestTokens.Add(entity);
            else db.Entry(existing).CurrentValues.SetValues(entity);
        }

        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} hosting guest tokens.", validTokens.Count);
    }

    private async Task InitializeMissingWeeklyPlansAsync(CancellationToken ct)
    {
        var allEvents = await db.CalendarEvents.AsNoTracking().ToListAsync(ct);
        var uniqueMondays = allEvents.Select(e => GetMonday(e.Date)).Distinct().ToList();
        int initializedPlans = 0;
        foreach (var monday in uniqueMondays)
        {
            if (!await db.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday, ct))
            {
                db.WeeklyPlans.Add(new WeeklyPlan
                {
                    Id = Guid.NewGuid(),
                    WeekStartDate = monday,
                    Status = WeeklyPlanStatus.Locked,
                    CreatedAt = clock.UtcNow
                });
                initializedPlans++;
            }
        }
        if (initializedPlans > 0)
        {
            await db.SaveChangesAsync(ct);
            logger.LogInformation("Initialized {Count} missing weekly plans for forward compatibility.", initializedPlans);
        }
    }

    private async Task<int> BackfillFinishedDishIndicesAsync(CancellationToken ct)
    {
        try
        {
            var recipes = await db.Recipes.IgnoreQueryFilters().Where(x => x.StructuredContent == null).ToListAsync(ct);
            int updated = 0;
            foreach (var recipe in recipes)
            {
                if (ct.IsCancellationRequested) break;
                var info = await recipeStore.ReadInfoAsync(recipe.Id, ct);
                if (info != null && info.FinishedDishImageIndex >= 0)
                {
                    recipe.FinishedDishIndex = info.FinishedDishImageIndex;
                    updated++;
                }
            }
            if (updated > 0) await db.SaveChangesAsync(ct);
            logger.LogInformation("Successfully backfilled finished_dish_index for {Count} recipes.", updated);
            return updated;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Finished dish backfill failed.");
            return 0;
        }
    }

    private static DateOnly GetMonday(DateOnly date)
    {
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        return date.AddDays(-daysToMonday);
    }
}
