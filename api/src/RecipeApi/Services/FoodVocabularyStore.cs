using RecipeApi.Data;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

// Only this owner publishes live definitions. No controller, provider output or
// first request can implicitly install a vocabulary or infer a current head.
public sealed class FoodVocabularyStore(RecipeDbContext db, IStorageProvider storage,
    RecipesRootResolver recipes, RecoveryBoundary boundary, IClock clock)
{
    internal const string RetainedHistoryPath = FoodVocabularyObservationReader.RetainedHistoryPath;

    internal static string PathFor(FoodVocabularyReference reference) =>
        FoodVocabularyMembershipCodec.PathFor(reference);

    public static FoodVocabularyReference[] MembershipReferences(string raw) =>
        FoodVocabularyMembershipCodec.MembershipReferences(raw);

    public static FoodVocabularyMembershipInspection InspectMembership(string raw) =>
        FoodVocabularyMembershipCodec.InspectMembership(raw);

    public Task<FoodVocabularyCapture> LoadCapturedAsync(FoodVocabularyReference reference, CancellationToken ct = default) =>
        FoodVocabularyObservationReader.LoadCapturedAsync(storage, recipes, reference, ct);

    public Task<FoodVocabularyCapture?> CaptureActiveAsync(CancellationToken ct = default) =>
        FoodVocabularyObservationReader.CaptureActiveAsync(db, storage, recipes, boundary, ct);

    public Task<FoodVocabularyAuthority> CaptureAuthorityAsync(string? priorEvidence, CancellationToken ct = default) =>
        FoodVocabularyObservationReader.CaptureAuthorityAsync(db, storage, recipes, boundary, priorEvidence, ct);

    public Task ValidateLiveAuthorityAsync(FoodVocabularyAuthority authority, CancellationToken ct = default) =>
        FoodVocabularyObservationReader.ValidateLiveAuthorityAsync(storage, recipes, authority, ct);

    public Task<FoodVocabularyPublicationOutcome> PublishReviewedAsync(byte[] bytes, FoodVocabularyReference? expectedHead,
        Guid operationId, string adoptionReviewIdentity, CancellationToken ct = default) =>
        FoodVocabularyPublicationCoordinator.PublishReviewedAsync(db, storage, recipes, boundary, clock,
            bytes, expectedHead, operationId, adoptionReviewIdentity, ct);

    public Task<FoodVocabularyPresentationCapture> CapturePresentationAsync(IEnumerable<string?> evidence, CancellationToken ct = default) =>
        FoodVocabularyPresentationCoordinator.CapturePresentationAsync(db, storage, recipes, boundary, evidence, ct);

    internal Task<FoodVocabularyInventoryFacts> ObserveInventoryFactsAsync(CancellationToken ct) =>
        FoodVocabularyObservationReader.ObserveInventoryFactsAsync(db, storage, recipes, ct);

    internal Task<IAsyncDisposable> EnterPresentationLockAsync(bool write, CancellationToken ct) =>
        FoodVocabularyPresentationCoordinator.EnterPresentationLockAsync(db, write, ct);

    internal Task<FoodVocabularyRecoveryObservation> ObserveRecoveryAsync(string kind, Guid? snapshotId,
        Guid? operationId, CancellationToken ct) =>
        FoodVocabularyObservationReader.ObserveRecoveryAsync(db, storage, recipes, kind, snapshotId, operationId, ct);
}
