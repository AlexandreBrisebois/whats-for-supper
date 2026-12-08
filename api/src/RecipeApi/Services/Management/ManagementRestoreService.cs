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
    private string DataRoot => dataRoot.Root;

    public async Task<SeedResult> RestoreAsync(
        Func<CancellationToken, Task> readSupperServingsAsync,
        Func<CancellationToken, Task> restoreSupperServingsAsync,
        Func<string, bool, CancellationToken, Task> restoreInterestAsync,
        Func<string, CancellationToken, Task<List<CalendarEventBackupEntry>>> readCalendarEventsAsync,
        CancellationToken ct = default)
    {
        demoMode.EnsureManagementAvailable();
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
        try
        {
            groceryExtraBackup = await artifactRestoreService.ReadGroceryExtraBackupAsync(ct);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or IOException or UnauthorizedAccessException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid grocery-extras backup artifact: {Reason}", ex.Message);
        }

        logger.LogInformation("Starting restore");

        // 1. Restore Family Members
        await memberRecoveryService.RestoreFamilyMembersAsync(result, ct);

        // 2. Scan Recipes for missing family members and restore recipes
        var batch = await seedService.LoadRecipesFromStoreAsync(vocabularyAuthority, result, ct);

        // 3. Create placeholder family members for referential integrity
        await memberRecoveryService.CreatePlaceholderMembersAsync(batch.MissingMemberIds, result, ct);

        // 4. Save Recipes
        await seedService.SaveRestoredRecipesAsync(batch, result, ct);

        // 4a. Restore active recipe import reports after their recipe and member
        // dependencies exist. Workflow rows are intentionally not backed up, so an
        // interrupted re-import returns to the actionable Reported state.
        await artifactRestoreService.RestoreRecipeImportReportsAsync(ct);

        // 4b. Restore search index sidecars
        await searchService.RestoreSidecarsAsync(batch.RecipesToRestore, ct);

        // 5. Restore Weekly Plans
        await RestoreWeeklyPlansAsync(result, ct);

        // 6. Restore Calendar Events
        await RestoreCalendarEventsAsync(result, readCalendarEventsAsync, ct);

        // 6a. Restore Hosting Occasions and Guest Tokens
        await RestoreHostingOccasionsAsync(result, ct);

        // 7. Forward compatibility - initialize WeeklyPlans if missing
        await InitializeMissingWeeklyPlansAsync(ct);

        // 8. Restore Ingredient Categories
        await artifactRestoreService.RestoreIngredientCategoriesAsync(ct);

        // 9. Backfill Finished Dish Indices from disk metadata
        result.FinishedDishIndicesBackfilled = await BackfillFinishedDishIndicesAsync(ct);
        await restoreInterestAsync(Path.Combine(DataRoot, "weekly-household-interest.json"), false, ct);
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
        var plansPath = Path.Combine(DataRoot, "weekly-plans.json");
        if (!File.Exists(plansPath)) return;

        var plansJson = await File.ReadAllTextAsync(plansPath, ct);
        var plans = JsonSerializer.Deserialize<List<WeeklyPlan>>(plansJson, JsonDefaults.CamelCase) ?? [];
        foreach (var plan in plans)
        {
            if (ct.IsCancellationRequested) break;
            if (plan.CreatedAt == default) plan.CreatedAt = clock.UtcNow;
            var existing = await db.WeeklyPlans.FindAsync(new object[] { plan.Id }, ct);
            if (existing == null) db.WeeklyPlans.Add(plan);
            else db.Entry(existing).CurrentValues.SetValues(plan);
            result.WeeklyPlansRestored++;
        }
        await db.SaveChangesAsync(ct);
        logger.LogInformation("Restored {Count} weekly plans.", result.WeeklyPlansRestored);
    }

    private static readonly HashSet<string> ValidDishRoles = ["main", "side", "dessert", "appetizer", "beverage"];
    private static readonly HashSet<string> ValidHostingStatuses = ["open", "chosen", "cancelled"];

    private async Task RestoreCalendarEventsAsync(
        SeedResult result,
        Func<string, CancellationToken, Task<List<CalendarEventBackupEntry>>> readCalendarEventsAsync,
        CancellationToken ct)
    {
        var eventsPath = Path.Combine(DataRoot, "calendar-events.json");
        if (File.Exists(eventsPath))
        {
            var (events, dishesByOccurrence) = await LoadCalendarEventsAndDishesAsync(
                eventsPath, result, readCalendarEventsAsync, ct);

            foreach (var entry in events)
            {
                if (ct.IsCancellationRequested) break;
                var @event = entry.Event;

                if (dishesByOccurrence.TryGetValue(@event.Id, out var rawDishes) && rawDishes.Count > 0)
                {
                    if (await RestoreCalendarEventWithDishesAsync(@event, rawDishes, ct))
                        result.CalendarEventsRestored++;
                    continue;
                }

                if (entry.LegacyRecipeId is { } legacyRecipeId && legacyRecipeId != Guid.Empty)
                {
                    // Legacy pre-dish backup fallback: restore recipe-bearing event as a single main dish.
                    var recipeExists = await db.Recipes.AnyAsync(r => r.Id == legacyRecipeId, ct);
                    if (!recipeExists)
                    {
                        logger.LogWarning("Skipping calendar event {EventId} because recipe {RecipeId} is missing.", @event.Id, legacyRecipeId);
                        continue;
                    }

                    await UpsertCalendarEventAsync(@event, ct);
                    await ReplaceOccurrenceDishesAsync(
                        @event.Id,
                        [
                            new SupperDish
                            {
                                OccurrenceId = @event.Id,
                                RecipeId = legacyRecipeId,
                                Role = "main",
                                Position = 0,
                                PreparedOn = @event.PreparedOn,
                                PreparedAtUtc = @event.PreparedAtUtc
                            }
                        ],
                        ct);
                    result.CalendarEventsRestored++;
                    continue;
                }

                // Recipe-free / non-cooking event
                await UpsertCalendarEventAsync(@event, ct);
                await ReplaceOccurrenceDishesAsync(@event.Id, [], ct);
                result.CalendarEventsRestored++;
            }
            await db.SaveChangesAsync(ct);
        }

        logger.LogInformation("Restored {Count} calendar events.", result.CalendarEventsRestored);
    }

    private async Task<(List<CalendarEventBackupEntry> Events, Dictionary<Guid, List<SupperDishBackupDto>> DishesByOccurrence)> LoadCalendarEventsAndDishesAsync(
        string eventsPath,
        SeedResult result,
        Func<string, CancellationToken, Task<List<CalendarEventBackupEntry>>> readCalendarEventsAsync,
        CancellationToken ct)
    {
        List<CalendarEventBackupEntry> events;
        try { events = await readCalendarEventsAsync(eventsPath, ct); }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid calendar preparation artifact: {Reason}", ex.Message);
            return ([], []);
        }

        Dictionary<Guid, List<SupperDishBackupDto>> dishesByOccurrence = [];
        var dishesPath = Path.Combine(DataRoot, "supper-dishes.json");
        if (events.Count > 0 && File.Exists(dishesPath))
        {
            try
            {
                var dishDtos = await ReadSupperDishesAsync(dishesPath, ct);
                dishesByOccurrence = dishDtos
                    .GroupBy(d => d.OccurrenceId)
                    .ToDictionary(g => g.Key, g => g.ToList());
                foreach (var entry in events)
                {
                    if (entry.Event.PreparedOn is not null
                        && !dishesByOccurrence.ContainsKey(entry.Event.Id)
                        && (entry.LegacyRecipeId is null || entry.LegacyRecipeId == Guid.Empty))
                    {
                        throw new InvalidDataException("Prepared calendar event has no dishes in supper-dishes.json.");
                    }
                }
            }
            catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException)
            {
                result.Errors++;
                logger.LogWarning("Skipping invalid supper-dishes artifact: {Reason}", ex.Message);
                return ([], []);
            }
        }

        return (events, dishesByOccurrence);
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
            var recipeExists = await db.Recipes.AnyAsync(r => r.Id == dish.RecipeId, ct);
            if (!recipeExists)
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
        var existing = await db.CalendarEvents.FindAsync(new object[] { @event.Id }, ct);
        if (existing == null) db.CalendarEvents.Add(@event);
        else db.Entry(existing).CurrentValues.SetValues(@event);
    }

    private async Task ReplaceOccurrenceDishesAsync(Guid occurrenceId, IEnumerable<SupperDish> dishes, CancellationToken ct)
    {
        var existing = await db.SupperDishes.Where(d => d.OccurrenceId == occurrenceId).ToListAsync(ct);
        if (existing.Count > 0) db.SupperDishes.RemoveRange(existing);
        foreach (var dish in dishes)
        {
            db.SupperDishes.Add(dish);
        }
    }

    private static async Task<List<SupperDishBackupDto>> ReadSupperDishesAsync(string path, CancellationToken ct)
    {
        using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path, ct));
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        if (document.RootElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("supper-dishes.json must be a JSON array.");
        var dishes = document.RootElement.Deserialize<List<SupperDishBackupDto>>(JsonDefaults.CamelCase) ?? [];
        foreach (var dish in dishes)
        {
            if (dish.OccurrenceId == Guid.Empty
                || dish.RecipeId == Guid.Empty
                || string.IsNullOrWhiteSpace(dish.Role)
                || !ValidDishRoles.Contains(dish.Role)
                || dish.Position < 0
                || (dish.PreparedOn is null) != (dish.PreparedAtUtc is null))
            {
                throw new InvalidDataException("supper-dishes.json contains an invalid dish entry.");
            }
        }
        return dishes;
    }

    private async Task RestoreHostingOccasionsAsync(SeedResult result, CancellationToken ct)
    {
        var occasionsPath = Path.Combine(DataRoot, "hosting-occasions.json");
        if (!File.Exists(occasionsPath)) return;

        List<HostingOccasionBackupDto> occasions;
        try
        {
            occasions = await ReadHostingOccasionsAsync(occasionsPath, ct);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException or IOException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid hosting-occasions artifact: {Reason}", ex.Message);
            return;
        }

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

        await RestoreHostingGuestTokensAsync(restoredOccasionIds, result, ct);
    }

    private async Task RestoreHostingGuestTokensAsync(
        HashSet<Guid> restoredOccasionIds,
        SeedResult result,
        CancellationToken ct)
    {
        var tokensPath = Path.Combine(DataRoot, "hosting-guest-tokens.json");
        if (!File.Exists(tokensPath)) return;

        List<HostingGuestTokenBackupDto> tokens;
        try
        {
            tokens = await ReadHostingGuestTokensAsync(tokensPath, ct);
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException or FormatException or IOException)
        {
            result.Errors++;
            logger.LogWarning("Skipping invalid hosting-guest-tokens artifact: {Reason}", ex.Message);
            return;
        }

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

    private static async Task<List<HostingOccasionBackupDto>> ReadHostingOccasionsAsync(string path, CancellationToken ct)
    {
        using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path, ct));
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        if (document.RootElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("hosting-occasions.json must be a JSON array.");

        var occasions = document.RootElement.Deserialize<List<HostingOccasionBackupDto>>(JsonDefaults.CamelCase) ?? [];
        foreach (var occasion in occasions)
        {
            if (occasion.Id == Guid.Empty
                || string.IsNullOrWhiteSpace(occasion.Status)
                || !ValidHostingStatuses.Contains(occasion.Status)
                || occasion.Version < 1
                || string.IsNullOrWhiteSpace(occasion.Document))
            {
                throw new InvalidDataException("hosting-occasions.json contains an invalid occasion entry.");
            }

            using var parsedDoc = JsonDocument.Parse(occasion.Document);
            if (parsedDoc.RootElement.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("hosting-occasions.json contains a non-object document.");
        }

        return occasions;
    }

    private static async Task<List<HostingGuestTokenBackupDto>> ReadHostingGuestTokensAsync(string path, CancellationToken ct)
    {
        using var document = JsonDocument.Parse(await File.ReadAllTextAsync(path, ct));
        if (document.RootElement.ValueKind == JsonValueKind.Null) return [];
        if (document.RootElement.ValueKind != JsonValueKind.Array)
            throw new InvalidDataException("hosting-guest-tokens.json must be a JSON array.");

        var tokens = document.RootElement.Deserialize<List<HostingGuestTokenBackupDto>>(JsonDefaults.CamelCase) ?? [];
        foreach (var token in tokens)
        {
            if (string.IsNullOrWhiteSpace(token.TokenSha256)
                || token.OccasionId == Guid.Empty
                || token.ParticipantId == Guid.Empty)
            {
                throw new InvalidDataException("hosting-guest-tokens.json contains an invalid token entry.");
            }
        }

        return tokens;
    }

    private async Task InitializeMissingWeeklyPlansAsync(CancellationToken ct)
    {
        var allEvents = await db.CalendarEvents.AsNoTracking().ToListAsync(ct);
        var uniqueMondays = allEvents.Select(e => GetMonday(e.Date)).Distinct().ToList();

        int initializedPlans = 0;
        foreach (var monday in uniqueMondays)
        {
            var exists = await db.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday, ct);
            if (!exists)
            {
                db.WeeklyPlans.Add(new WeeklyPlan
                {
                    Id = Guid.NewGuid(),
                    WeekStartDate = monday,
                    Status = WeeklyPlanStatus.Locked, // Historical data is assumed Locked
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
            // Canonical metadata was already staged with its recipe. This legacy
            // repair must not reapply old disk choices after a guarded seed defers.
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
            if (updated > 0)
            {
                await db.SaveChangesAsync(ct);
            }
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
