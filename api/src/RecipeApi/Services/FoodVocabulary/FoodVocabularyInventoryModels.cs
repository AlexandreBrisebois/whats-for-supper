using System.Text.Json.Serialization;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record FoodVocabularyMembershipObservation(string? RawJson);
public sealed record FoodVocabularyRecipeObservation(Guid RecipeId,
    [property: JsonPropertyName("canonicalContent")] string? StructuredContent, string? FoodMappingEvidence);
public enum FoodVocabularyOverrideCoverage { LiveOwnerNotImplemented, CapturedV1 }
public sealed record FoodVocabularyScopedOverrideObservation(Guid Id, string Revision, Guid? FoodId,
    string? DictionaryRevision, FoodVocabularyReference? Document, string? FallbackKey, string? ShoppingName,
    string? GrocerySection, string[] ProtectedFields, string PresentationSequence, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);
public sealed record FoodVocabularyOverrideFeed(FoodVocabularyOverrideCoverage Coverage,
    IReadOnlyList<FoodVocabularyScopedOverrideObservation>? Rows);
public sealed record FoodVocabularyStagedJournalObservation(Guid RecipeId, Guid OperationId, string InputHash, byte[] RawBytes);
public sealed record FoodVocabularyHistoryFacts(IReadOnlyList<WorkflowInstance> Instances,
    IReadOnlyList<WorkflowLaunchIntent> Launches, IReadOnlyList<WorkflowChildIntent> Children,
    IReadOnlyList<WorkflowResetIntent> Resets, IReadOnlyList<WorkflowProcessorAttempt> Attempts,
    IReadOnlyList<WorkflowLifecycleRecord> Retirements, IReadOnlyList<RecipeRepairIntent> Repairs,
    IReadOnlyList<RecipePhysicalDeletion> PhysicalRetirements,
    IReadOnlyList<MaintenanceCommandLifecycleRecord> MaintenanceRetirements, IReadOnlyList<FoodVocabularyStagedJournalObservation> StagedJournals,
    IReadOnlyList<MaintenanceCommandObservation> Commands);
public sealed record FoodVocabularyInventoryFacts(FoodVocabularyMembershipObservation Membership,
    IReadOnlyList<FoodVocabularyRecipeObservation> Recipes, IReadOnlyList<StructuredRecipeOperation> StructuredOperations,
    IReadOnlyList<RecipeFilePublication> Publications, FoodVocabularyHistoryFacts History, FoodVocabularyOverrideFeed Overrides);
public sealed record FoodVocabularyReferenceOrigin(FoodVocabularyReference Reference, string OwnerKind, string OwnerKey);

public sealed record FoodVocabularyObservationContext(string ContextId, string Kind, Guid? SnapshotId,
    Guid? RecoveryOperationId, string? Generation);
public sealed record FoodVocabularyRetainedObservation(string OwnerKind, string OwnerKey, string RawSha256,
    string RawJson, FoodVocabularyObservationContext Context);
public sealed record FoodVocabularyHistoryObservationsV1(int Version, FoodVocabularyRetainedObservation[] Observations);
public sealed record FoodVocabularyContextFacts(FoodVocabularyObservationContext Context, FoodVocabularyInventoryFacts Facts);

public sealed record FoodVocabularyRecoveryDocument(FoodVocabularyReference Reference, string Path, long Length);
public sealed record FoodVocabularyRecoveryIndex(int Version, Guid SnapshotId, string? Generation,
    string? MembershipRawJson, string HistorySha256, FoodVocabularyOverrideCoverage OverrideCoverage,
    FoodVocabularyRecoveryDocument[] Documents, FoodVocabularyReferenceOrigin[] Origins);
