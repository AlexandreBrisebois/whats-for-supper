using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services;

/// <summary>
/// Reconciles aggregated weekly grocery groups against persisted <see cref="WeeklyPlan"/>
/// rows, lineage continuations, checked-demand baselines, and saves the updated plan.
/// </summary>
public sealed class GroceryWeekPlanReconciler(
    GroceryWeekSupplyCollector supplyCollector,
    IClock clock,
    ILogger<GroceryWeekPlanReconciler> logger)
{
    internal async Task<(WeeklyPlan Plan, Dictionary<string, bool> Checks, bool Changed)> RecomputeAndSaveAsync(
        RecipeDbContext db, DateOnly monday, CancellationToken ct)
    {
        var snapshot = await supplyCollector.CollectAsync(db, monday, ct);
        var inputs = snapshot.Inputs;
        var grouped = snapshot.Grouped;

        // Persist demand and retained acknowledgements at the same coordinated position.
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
}
