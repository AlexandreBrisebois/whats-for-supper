using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Utils;

namespace RecipeApi.Services;

/// <summary>
/// Recomputes the pre-aggregated grocery list stored in <c>weekly_plans.grocery_items</c>
/// whenever the recipe assignments for a week change.
/// </summary>
public partial class GroceryRecomputeService(
    RecipeDbContext db,
    AisleMapper aisleMapper,
    ILogger<GroceryRecomputeService> logger,
    IClock clock,
    DeploymentCalendar calendar,
    GroceryCheckCoordinator groceryChecks,
    IScheduleEventPublisher? publisher = null,
    FoodVocabularyStore? vocabulary = null)
{

    /// <summary>
    /// Recomputes <c>grocery_items</c> for the week starting on <paramref name="monday"/>.
    /// Creates the <c>weekly_plans</c> row if it does not yet exist.
    /// </summary>
    public Task RecomputeForWeekAsync(DateOnly monday, CancellationToken ct, DeploymentCalendarContext? context = null, bool presentationChanged = false)
    {
        context ??= calendar.Capture(clock.UtcNow);
        return groceryChecks.ProcessWeekAsync(monday, async fresh =>
        {
            var (plan, groceryState, changedState) = await RecomputeOwnedAsync(fresh, monday, ct);
            GroceryCheckCoordinator.SynchronizeTrackedPlan(db, monday, plan.GroceryState, plan.GroceryItems, plan.GroceryListVersion, plan);
            return (plan, groceryState, changedState);
        }, ct, async result =>
        {
            if ((result.changedState || presentationChanged) && publisher is not null)
                await publisher.PublishGroceryRowsUpdatedAsync(GetWeekOffset(monday, context), GroceryRowState.Snapshot(result.plan, clock.UtcNow));
        });
    }

    private async Task<(WeeklyPlan Plan, Dictionary<string, bool> Checks, bool Changed)> RecomputeOwnedAsync(
        RecipeDbContext db, DateOnly monday, CancellationToken ct)
    {
        var inputs = await SupperProjectionInputs.ReadWeekAsync(db, monday, calendar.Capture(clock.UtcNow).Today, ct);
        // A saved UUID is usable only with its exact retained mapping authority.
        // Validate before any grocery row/check/baseline write; never rematch aliases.
        var savedRecipes = inputs.Select(input => input.EffectiveRecipe).DistinctBy(recipe => recipe.Id).ToArray();
        var presentation = vocabulary is null ? null : await vocabulary.CapturePresentationAsync(savedRecipes.Select(recipe => recipe.FoodMappingEvidence), ct);
        foreach (var recipe in savedRecipes)
        {
            if (StructuredRecipeContentStore.Read(recipe) is not { } content) continue;
            var hasMapping = content.IngredientLines.Any(line => line.Shopping.FoodId is not null);
            var authority = hasMapping
                ? presentation?.Authority ?? throw new InvalidDataException("Mapped groceries require retained vocabulary authority.")
                : new FoodVocabularyAuthority(null, []);
            FoodMappingQualification.Validate(content, recipe.FoodMappingEvidence, authority, recipe.Id);
        }
        var supplyEntries = new List<GrocerySupplyEntry>();
        foreach (var input in inputs)
        {
            var supplies = input.Lines.Select(line => new GrocerySupplyEntry(
                DisplayName: line.Name,
                Quantity: line.Quantity,
                UnitText: line.UnitText,
                RecipeId: input.EffectiveRecipeId,
                // Canonical null is an independently unknown amount, including
                // when it shares a bucket with a measured contribution. Legacy
                // qualitative classification retains its existing compatibility.
                QuantityComplete: line.GroceryObservation.Quantity is not null || line.Status == "unquantified" && line.SavedIngredientLineId is null,
                ExactQuantity: line.GroceryObservation.Quantity,
                Member: $"{input.Event.Id:D}:{input.EffectiveRecipeId:D}:{IngredientNormalizer.Normalize(line.Name)}",
                InputFingerprint: GroceryDemandEvidence.Fingerprint(new
                {
                    input.Event.Id,
                    RecipeId = input.EffectiveRecipeId,
                    input.Basis,
                    input.Target,
                    line.OriginalText,
                    line.Name,
                    line.UnitText,
                    GroceryRecordedNumberToken = (string?)null
                }),
                Contributor: line.SavedIngredientLineId is { } lineId && line.GroceryPurchaseIdentity is { } purchase
                    ? new GroceryContributor(input.Event.Id, input.EffectiveRecipeId, lineId, purchase) : null,
                Package: line.GroceryPackage,
                FoodId: line.GroceryFoodId));
            supplyEntries.AddRange(supplies
                .OrderBy(s => s.DisplayName, StringComparer.Ordinal)
                .ThenBy(s => s.UnitText, StringComparer.Ordinal)
                .ThenBy(s => s.Quantity)
                .ThenBy(s => s.RecipeId));
        }

        if (supplyEntries.Count == 0)
        {
            logger.LogDebug("No supply entries found for week starting {Monday} — writing empty grocery_items", monday);
        }

        // 3. Normalize names and look up sections.
        // Collect all distinct normalized keys so we can batch-query ingredient_categories.
        var normalizedKeys = supplyEntries
            .Select(s => IngredientNormalizer.Normalize(s.DisplayName))
            .Where(k => !string.IsNullOrEmpty(k))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();
        var legacyNormalizedKeys = supplyEntries
            .Select(s => GroceryLineAggregator.LegacyNormalize(s.DisplayName))
            .Where(k => !string.IsNullOrEmpty(k))
            .Distinct(StringComparer.Ordinal)
            .OrderBy(k => k, StringComparer.Ordinal)
            .ToList();
        var categoryLookupKeys = normalizedKeys
            .Concat(legacyNormalizedKeys)
            .Distinct(StringComparer.Ordinal)
            .ToList();

        Dictionary<string, IngredientCategory> categoryMap = new(StringComparer.Ordinal);
        if (categoryLookupKeys.Count > 0)
        {
            var dbCategories = await db.IngredientCategories
                .Where(ic => categoryLookupKeys.Contains(ic.NormalizedKey))
                .OrderBy(ic => ic.NormalizedKey)
                .ToListAsync(ct);

            foreach (var cat in dbCategories)
                categoryMap[cat.NormalizedKey] = cat;
        }

        // 4. Build intermediate items and group compatible counts by name/unit and exact declared purchase.
        var intermediate = GroceryLineAggregator.BuildIntermediateItems(supplyEntries, categoryMap, aisleMapper);
        var grouped = GroceryLineAggregator.AggregateGroups(intermediate, categoryMap, presentation);

        // 6. Persist demand and retained acknowledgements at the same coordinated position.
        var plan = await db.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == monday, ct);
        var initialized = plan is null;
        if (plan == null)
        {
            plan = new WeeklyPlan
            {
                CreatedAt = clock.UtcNow,
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft,
            };
            db.WeeklyPlans.Add(plan);
            logger.LogInformation("Created WeeklyPlan for week starting {Monday} during grocery recompute", monday);
        }

        plan.ServingInputVersion = SupperProjectionInputs.WeekVersion(inputs);
        var previousItems = GroceryRowState.Rows(plan);
        GroceryRowState.RequireCurrent(plan, previousItems);
        var priorChecks = GroceryRowState.Checks(plan);
        var baselines = GroceryCheckedDemand.Read(plan, logger);
        var previousEvidence = GroceryDemandEvidence.Read(plan, logger);
        var nextEvidence = new Dictionary<string, GroceryDemandEvidence>(StringComparer.Ordinal);
        // Keep the exact pre-package JSON bytes when no package is declared.
        // A serialized null member would change existing acknowledgement identity.
        var identities = grouped.Select(group => group.Line.FoodId is { } foodId
            ? group.Package is null
                ? JsonSerializer.Serialize(new { foodId, bucket = group.BucketUnit })
                : JsonSerializer.Serialize(new { foodId, bucket = group.BucketUnit, package = group.Package })
            : group.Package is null
            ? JsonSerializer.Serialize(new { fallback = group.Line.NormalizedKey, bucket = group.BucketUnit })
            : JsonSerializer.Serialize(new { fallback = group.Line.NormalizedKey, bucket = group.BucketUnit, package = group.Package })).ToArray();
        // Exact identity continues unless observed membership demonstrates a split
        // or merge. Legacy Members remain negative-only. A cross-bucket continuation
        // additionally needs exact saved contributor/purchase proof with unique edges.
        var edges = grouped.Select((group, index) => previousItems.Where(row =>
            row.DemandIdentity == identities[index] ||
            (row.NormalizedKey == group.Line.NormalizedKey
                && (!identities.Contains(row.DemandIdentity, StringComparer.Ordinal) || !previousItems.Any(prior => prior.DemandIdentity == identities[index]))
                && previousEvidence.TryGetValue(row.RowId, out var evidence)
                && evidence.Members.Intersect(group.Evidence.Members, StringComparer.Ordinal).Any()
                // Same-name package lines can share a legacy Member while their
                // saved occurrence/recipe/line contributors prove they are disjoint.
                && !(evidence.HasLineage && group.Evidence.HasLineage
                    && !evidence.SharesSavedContributor(group.Evidence)
                    && GroceryLineAggregator.IsKnownPackageTransition(row.DemandIdentity, group.Package)))
            || previousEvidence.TryGetValue(row.RowId, out var lineage) && lineage.SharesSavedContributor(group.Evidence)).ToArray()).ToArray();
        var nextBaselines = new Dictionary<string, GroceryCheckedDemand?>(StringComparer.Ordinal);
        var reset = false;
        var groceryState = new Dictionary<string, bool>(StringComparer.Ordinal);
        for (var index = 0; index < grouped.Count; index++)
        {
            var group = grouped[index];
            var identity = identities[index];
            var candidate = edges[index].Length == 1 ? edges[index][0] : null;
            var priorEvidence = candidate is not null ? previousEvidence.GetValueOrDefault(candidate.RowId) : null;
            var previous = candidate is not null && edges.Count(matches => matches.Contains(candidate)) == 1
                && priorEvidence?.ChangesPurchaseMeaning(group.Evidence) != true
                && (candidate.DemandIdentity == identity || priorEvidence?.SameLineage(group.Evidence) == true) ? candidate : null;
            var rowId = previous?.RowId ?? Guid.NewGuid().ToString("D");
            nextEvidence[rowId] = group.Evidence;
            var comparisonChanged = previous is not null && (previous.ExactQuantity != group.Line.ExactQuantity || previous.QuantityComplete != group.Line.QuantityComplete
                || previous.DemandIdentity != identity || previous.UnitText != group.Line.UnitText);
            grouped[index] = group with
            {
                Line = group.Line with
                {
                    RowId = rowId,
                    RowVersion = previous is null ? "1" : comparisonChanged ? GroceryRowState.Next(previous.RowVersion) : previous.RowVersion,
                    WeekStartDate = monday,
                    DemandIdentity = identity,
                }
            };
            var isChecked = previous is not null && priorChecks.GetValueOrDefault(rowId!);
            if (isChecked)
            {
                var baseline = baselines.GetValueOrDefault(rowId!);
                if (baseline is null || !baseline.IsValid)
                    logger.LogWarning("Missing or invalid checked-demand baseline for grocery row {RowId}", rowId);
                if (baseline?.ProvesIncrease(grouped[index].Line, previous!.RowVersion, group.Evidence.InputFingerprint) == true)
                {
                    isChecked = false;
                    reset = true;
                    if (!comparisonChanged)
                        grouped[index] = grouped[index] with { Line = grouped[index].Line with { RowVersion = GroceryRowState.Next(previous!.RowVersion) } };
                }
                else nextBaselines[rowId!] = baseline;
            }
            groceryState[rowId!] = isChecked;
        }
        var nextItems = JsonSerializer.Serialize(grouped.Select(group => group.Line));
        var nextChecks = JsonSerializer.Serialize(groceryState);
        using var previousRowsJson = JsonDocument.Parse(plan.GroceryItems);
        using var nextRowsJson = JsonDocument.Parse(nextItems);
        using var previousChecksJson = JsonDocument.Parse(plan.GroceryState);
        using var nextChecksJson = JsonDocument.Parse(nextChecks);
        // PostgreSQL jsonb reorders object properties. Storage spelling is not a demand change.
        var changedState = !JsonElement.DeepEquals(previousRowsJson.RootElement, nextRowsJson.RootElement)
            || !JsonElement.DeepEquals(previousChecksJson.RootElement, nextChecksJson.RootElement);
        if (changedState && !initialized) plan.GroceryListVersion = GroceryRowState.Next(plan.GroceryListVersion);
        if (reset) plan.GroceryResetSummaryVersion = Guid.NewGuid().ToString("N");
        else if (changedState) plan.GroceryResetSummaryVersion = null;
        plan.GroceryCheckedDemandBaselines = JsonSerializer.Serialize(nextBaselines);
        plan.GroceryDemandEvidence = JsonSerializer.Serialize(nextEvidence);
        plan.ServingAppliedVersion = plan.ServingInputVersion;
        plan.ServingRefreshStatus = "current";
        plan.GroceryItems = nextItems;
        plan.GroceryState = nextChecks;
        await db.SaveChangesAsync(ct);

        logger.LogInformation(
            "Recomputed grocery_items for week starting {Monday}: {Count} line items",
            monday, grouped.Count);
        return (plan, groceryState, changedState);
    }

    /// <summary>
    /// Finds all weeks whose pre-computed grocery list contains <paramref name="normalizedKey"/>
    /// and recomputes each affected week.
    /// Called after a human reclassification to propagate the corrected section.
    /// </summary>
    public virtual async Task RecomputeForIngredientAsync(string normalizedKey, CancellationToken ct)
    {
        if (string.IsNullOrWhiteSpace(normalizedKey))
        {
            logger.LogDebug("Skipping ingredient recompute because normalizedKey is empty");
            return;
        }

        List<DateOnly> affectedMondays;

        // EF InMemory provider does not support JsonContains. Use string contains fallback in tests.
        if ((db.Database.ProviderName?.Contains("InMemory", StringComparison.OrdinalIgnoreCase)).GetValueOrDefault())
        {
            affectedMondays = await db.WeeklyPlans
                .Where(p => p.GroceryItems != null && p.GroceryItems.Contains(normalizedKey))
                .Select(p => p.WeekStartDate)
                .Distinct()
                .ToListAsync(ct);
        }
        else
        {
            var containsPayload = JsonSerializer.Serialize(new[] { new { normalizedKey } });
            affectedMondays = await db.WeeklyPlans
                .Where(p => p.GroceryItems != null && EF.Functions.JsonContains(p.GroceryItems, containsPayload))
                .Select(p => p.WeekStartDate)
                .Distinct()
                .ToListAsync(ct);
        }

        if (affectedMondays.Count == 0)
        {
            logger.LogDebug(
                "Ingredient '{Key}' is not in any weekly grocery list - no recompute needed",
                normalizedKey);
            return;
        }

        logger.LogInformation(
            "Reclassifying ingredient '{Key}' - recomputing {Count} affected week(s)",
            normalizedKey, affectedMondays.Count);

        foreach (var monday in affectedMondays)
        {
            await RecomputeForWeekAsync(monday, ct);
        }
    }

    public async Task RecomputeForFoodAsync(Guid foodId, CancellationToken ct)
    {
        var recipes = await db.Recipes.AsNoTracking().Where(recipe => recipe.StructuredContent != null).ToArrayAsync(ct);
        var ids = recipes.Where(recipe => StructuredRecipeContentStore.Read(recipe)!.IngredientLines.Any(line => line.Shopping.FoodId == foodId))
            .Select(recipe => recipe.Id).ToArray();
        var dates = await db.SupperDishes.AsNoTracking()
            .Where(dish => ids.Contains(dish.RecipeId) && dish.Occurrence != null)
            .Select(dish => dish.Occurrence!.Date)
            .Distinct()
            .ToArrayAsync(ct);
        var plans = await db.WeeklyPlans.AsNoTracking().ToArrayAsync(ct);
        var weeks = dates.Select(DeploymentCalendar.Monday)
            .Concat(plans.Where(plan => GroceryRowState.Rows(plan).Any(row => row.FoodId == foodId)).Select(plan => plan.WeekStartDate))
            .Distinct().Order().ToArray();
        foreach (var week in weeks) await RecomputeForWeekAsync(week, ct, presentationChanged: true);
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    internal static string[] CategoryKeys(string name) => GroceryLineAggregator.CategoryKeys(name);

    private static int GetWeekOffset(DateOnly monday, DeploymentCalendarContext context) =>
        (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
}
