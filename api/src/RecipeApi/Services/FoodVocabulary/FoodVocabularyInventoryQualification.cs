namespace RecipeApi.Services;

// Thin static facade delegating to cohesive FoodVocabulary domain modules.
// No database, storage, identity allocation or current-head lookup belongs here.
public static class FoodVocabularyInventoryQualification
{
    internal static IReadOnlyList<FoodVocabularyReferenceOrigin> ContextReferences(FoodVocabularyContextFacts context) =>
        FoodVocabularyReferenceQualifier.ContextReferences(context);

    internal static IReadOnlyList<FoodVocabularyReferenceOrigin> RequiredReferencesForDemoInvalidation(FoodVocabularyInventoryFacts facts) =>
        FoodVocabularyReferenceQualifier.RequiredReferencesForDemoInvalidation(facts);

    public static IReadOnlyList<FoodVocabularyReferenceOrigin> RequiredReferences(FoodVocabularyInventoryFacts facts) =>
        FoodVocabularyReferenceQualifier.RequiredReferences(facts);

    internal static FoodVocabularyReference[] RecipeReferences(FoodVocabularyRecipeObservation recipe) =>
        FoodVocabularyReferenceQualifier.RecipeReferences(recipe);

    public static byte[] WriteHistoryObservations(FoodVocabularyInventoryFacts facts, string kind, Guid? snapshotId,
        Guid? recoveryOperationId, string? generation) =>
        FoodVocabularyHistoryObservationCodec.WriteHistoryObservations(facts, kind, snapshotId, recoveryOperationId, generation);

    public static IReadOnlyList<FoodVocabularyContextFacts> ReadHistoryObservations(byte[] rawBytes) =>
        FoodVocabularyHistoryObservationCodec.ReadHistoryObservations(rawBytes);

    public static byte[] MergeHistoryObservations(params byte[][] packages) =>
        FoodVocabularyHistoryObservationMerger.MergeHistoryObservations(packages);

    internal static byte[] WriteRecoveryIndex(FoodVocabularyRecoveryIndex index) =>
        FoodVocabularyRecoveryIndexValidator.WriteRecoveryIndex(index);

    public static IReadOnlyList<FoodVocabularyContextFacts> ValidateRecoveryArtifacts(byte[] indexBytes, byte[] historyBytes,
        IReadOnlyList<FoodVocabularyCapture> captures, string kind) =>
        FoodVocabularyRecoveryIndexValidator.ValidateRecoveryArtifacts(indexBytes, historyBytes, captures, kind);

    internal static IReadOnlyList<FoodVocabularyContextFacts> ValidateHistoryAuthority(byte[] historyBytes,
        IReadOnlyList<FoodVocabularyCapture> captures) =>
        FoodVocabularyRecoveryIndexValidator.ValidateHistoryAuthority(historyBytes, captures);

    public static FoodVocabularyRecoveryIndex ReadRecoveryIndex(byte[] bytes) =>
        FoodVocabularyRecoveryIndexValidator.ReadRecoveryIndex(bytes);
}
