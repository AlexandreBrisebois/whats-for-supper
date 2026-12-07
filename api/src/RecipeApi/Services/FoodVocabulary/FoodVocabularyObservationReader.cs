using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

internal sealed record FoodVocabularyRecoveryObservation(FoodVocabularyInventoryFacts Live, byte[] HistoryBytes,
    FoodVocabularyCapture[] Documents, FoodVocabularyReferenceOrigin[] Origins);

internal static class FoodVocabularyObservationReader
{
    internal const string RetainedHistoryPath = ".household/food-vocabulary/history-observations.json";

    internal static async Task<FoodVocabularyCapture> LoadCapturedAsync(IStorageProvider storage,
        RecipesRootResolver recipes, FoodVocabularyReference reference, CancellationToken ct = default)
    {
        ct.ThrowIfCancellationRequested();
        _ = recipes.Root; // Validate the selected generation before any file read.
        var bytes = await storage.LoadAsync("recipes", FoodVocabularyMembershipCodec.PathFor(reference))
            ?? throw new InvalidDataException("Referenced vocabulary file is missing.");
        var captured = new FoodVocabularyCapture(reference, 1, bytes);
        _ = captured.Definitions();
        return captured;
    }

    internal static async Task<FoodVocabularyCapture?> CaptureActiveAsync(RecipeDbContext db, IStorageProvider storage,
        RecipesRootResolver recipes, RecoveryBoundary boundary, CancellationToken ct = default)
    {
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Read, ct);
        await using var readConnection = await DatabaseReadConnection.RetainAsync(db, ct);
        var member = await db.FamilySettings.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Key == FoodVocabularyMembershipCodec.SettingKey, ct);
        if (member is null)
        {
            await RequireUnreferencedAbsenceAsync(db, storage, recipes, ct);
            return null;
        }
        var membership = FoodVocabularyMembershipCodec.ReadMembership(member.Value.GetRawText());
        if (membership.Operations.Any(x => x.State == "prepared"))
            throw new InvalidDataException("Vocabulary publication requires explicit reconciliation.");
        foreach (var retained in membership.Retained) _ = await LoadCapturedAsync(storage, recipes, retained, ct);
        return membership.Active is { } active ? await LoadCapturedAsync(storage, recipes, active, ct)
            : throw new InvalidDataException("Vocabulary membership has no committed active head.");
    }

    internal static async Task<FoodVocabularyAuthority> CaptureAuthorityAsync(RecipeDbContext db, IStorageProvider storage,
        RecipesRootResolver recipes, RecoveryBoundary boundary, string? priorEvidence, CancellationToken ct = default)
    {
        var active = await CaptureActiveAsync(db, storage, recipes, boundary, ct);
        var captures = new Dictionary<FoodVocabularyReference, FoodVocabularyCapture>();
        if (active is not null) captures.Add(active.Reference, active);
        if (priorEvidence is not null)
            foreach (var reference in FoodMappingQualification.References(priorEvidence))
                if (!captures.ContainsKey(reference)) captures.Add(reference, await LoadCapturedAsync(storage, recipes, reference, ct));
        var result = new FoodVocabularyAuthority(active?.Reference, captures.Values
            .OrderBy(x => x.Reference.Revision, StringComparer.Ordinal)
            .ThenBy(x => x.Reference.Sha256, StringComparer.Ordinal).ToArray());
        result.Validate();
        return result;
    }

    internal static async Task ValidateLiveAuthorityAsync(IStorageProvider storage, RecipesRootResolver recipes,
        FoodVocabularyAuthority authority, CancellationToken ct = default)
    {
        authority.Validate();
        foreach (var captured in authority.Captures)
        {
            var live = await LoadCapturedAsync(storage, recipes, captured.Reference, ct);
            FoodVocabularyDefinitions.Require(live.RawBytes.AsSpan().SequenceEqual(captured.RawBytes));
        }
    }

    // The caller owns Snapshot/Publish coordination. All retained statuses are
    // observed, including originals whose runtime membership has been retired.
    internal static async Task<FoodVocabularyInventoryFacts> ObserveInventoryFactsAsync(RecipeDbContext db,
        IStorageProvider storage, RecipesRootResolver recipes, CancellationToken ct)
    {
        await using var readConnection = await DatabaseReadConnection.RetainAsync(db, ct);
        var membership = await db.FamilySettings.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Key == FoodVocabularyMembershipCodec.SettingKey, ct);
        var recipeFacts = await db.Recipes.IgnoreQueryFilters().AsNoTracking().Select(x => new FoodVocabularyRecipeObservation(
            x.Id, x.StructuredContent, x.FoodMappingEvidence)).ToArrayAsync(ct);
        var operations = await db.StructuredRecipeOperations.AsNoTracking().ToArrayAsync(ct);
        var publications = await db.RecipeFilePublications.AsNoTracking().ToArrayAsync(ct);
        var history = new FoodVocabularyHistoryFacts(
            await db.WorkflowInstances.AsNoTracking().Include(x => x.Tasks).ToArrayAsync(ct),
            await db.WorkflowLaunchIntents.AsNoTracking().ToArrayAsync(ct),
            await db.WorkflowChildIntents.AsNoTracking().ToArrayAsync(ct),
            await db.WorkflowResetIntents.AsNoTracking().ToArrayAsync(ct),
            await db.WorkflowProcessorAttempts.AsNoTracking().ToArrayAsync(ct),
            await db.WorkflowLifecycleRecords.AsNoTracking().ToArrayAsync(ct),
            await db.RecipeRepairIntents.AsNoTracking().ToArrayAsync(ct),
            await db.RecipePhysicalDeletions.AsNoTracking().ToArrayAsync(ct),
            await db.MaintenanceCommandLifecycleRecords.AsNoTracking().ToArrayAsync(ct),
            await ObserveStagedJournalsAsync(ct),
            await db.MaintenanceCommands.AsNoTracking().Select(x => new MaintenanceCommandObservation(x.Id,
                x.CommandType, x.Status, x.Payload, x.Result, x.Attempts, x.RequestedBy, x.CreatedAt, x.ScheduledFor,
                x.StartedAt, x.CompletedAt, x.LastError)).ToArrayAsync(ct));
        // Observe rows directly. The public presentation feed calls CaptureActive
        // and therefore cannot be called from the absent-membership inventory.
        var overrides = (await db.HouseholdFoodOverrides.AsNoTracking().OrderBy(x => x.Id).ToArrayAsync(ct))
            .Select(HouseholdFoodOverrideSnapshot.From).ToArray();
        var captures = new List<FoodVocabularyCapture>();
        foreach (var reference in overrides.Where(x => x.Document is not null).Select(x => x.Document!).Distinct())
            captures.Add(await LoadCapturedAsync(storage, recipes, reference, ct));
        HouseholdFoodOverrideValidation.Validate(overrides, new(null, captures.ToArray()));
        var overrideFacts = overrides.Select(x => new FoodVocabularyScopedOverrideObservation(x.Id, x.Revision,
            x.FoodId, x.DictionaryRevision, x.Document, x.FallbackKey, x.ShoppingName, x.GrocerySection,
            x.ProtectedFields, x.PresentationSequence, x.CreatedAt, x.UpdatedAt)).ToArray();
        return new(new(membership?.Value.GetRawText()), recipeFacts, operations, publications, history,
            new(FoodVocabularyOverrideCoverage.CapturedV1, overrideFacts));
    }

    internal static async Task RequireUnreferencedAbsenceAsync(RecipeDbContext db, IStorageProvider storage,
        RecipesRootResolver recipes, CancellationToken ct)
    {
        var facts = await ObserveInventoryFactsAsync(db, storage, recipes, ct);
        FoodVocabularyDefinitions.Require(FoodVocabularyInventoryQualification.RequiredReferences(facts).Count == 0);
        await RequireRetainedAbsenceAsync(storage);
    }

    internal static async Task<FoodVocabularyRecoveryObservation> ObserveRecoveryAsync(RecipeDbContext db,
        IStorageProvider storage, RecipesRootResolver recipes, string kind, Guid? snapshotId,
        Guid? operationId, CancellationToken ct)
    {
        var facts = await ObserveInventoryFactsAsync(db, storage, recipes, ct);
        if (facts.Membership.RawJson is { } raw && FoodVocabularyMembershipCodec.InspectMembership(raw).HasPrepared)
            throw new RecoveryBusyException("Reconcile prepared vocabulary publication before recovery.");
        var current = FoodVocabularyInventoryQualification.WriteHistoryObservations(facts, kind, snapshotId, operationId, recipes.Generation);
        var retained = await storage.LoadAsync("recipes", RetainedHistoryPath);
        var history = retained is null ? current : FoodVocabularyInventoryQualification.MergeHistoryObservations(retained, current);
        var contexts = FoodVocabularyInventoryQualification.ReadHistoryObservations(history);
        var origins = contexts.SelectMany(FoodVocabularyInventoryQualification.ContextReferences).Distinct().ToArray();
        if (facts.Membership.RawJson is null && origins.Length != 0)
            throw new InvalidDataException("Absent live vocabulary membership cannot admit retained vocabulary authority.");
        var documents = new List<FoodVocabularyCapture>();
        foreach (var reference in origins.Select(x => x.Reference).Distinct()
            .OrderBy(x => x.Revision, StringComparer.Ordinal).ThenBy(x => x.Sha256, StringComparer.Ordinal))
            documents.Add(await LoadCapturedAsync(storage, recipes, reference, ct));
        _ = FoodVocabularyInventoryQualification.ValidateHistoryAuthority(history, documents);
        return new(facts, history, documents.ToArray(), origins);
    }

    private static async Task RequireRetainedAbsenceAsync(IStorageProvider storage)
    {
        var retained = await storage.LoadAsync("recipes", RetainedHistoryPath);
        if (retained is not null)
            FoodVocabularyDefinitions.Require(FoodVocabularyInventoryQualification.ReadHistoryObservations(retained)
                .SelectMany(FoodVocabularyInventoryQualification.ContextReferences).Any() == false);
    }

    private static Task<IReadOnlyList<FoodVocabularyStagedJournalObservation>> ObserveStagedJournalsAsync(CancellationToken ct)
    {
        ct.ThrowIfCancellationRequested();
        return Task.FromResult<IReadOnlyList<FoodVocabularyStagedJournalObservation>>([]);
    }
}
