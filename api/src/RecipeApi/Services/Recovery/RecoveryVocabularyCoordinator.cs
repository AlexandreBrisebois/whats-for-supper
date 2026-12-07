using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

public sealed record FoodVocabularyDestinationBaseline(int Version, string Revision, string? Generation,
    string? MembershipSha256, string OverridesSha256, string HistorySha256, FoodVocabularyReference[] Documents);
public sealed record RecoveryRestorePreflight(Guid SnapshotId, string ManifestSha256,
    FoodVocabularyDestinationBaseline Destination, bool RequiresExpectedDestinationRevision);
[JsonUnmappedMemberHandling(JsonUnmappedMemberHandling.Disallow)]
public sealed record RecoveryRestoreRequest(string? ExpectedDestinationRevision = null);
public sealed class RecoveryDestinationConflictException(string message) : Exception(message);

internal sealed record DestinationVocabularyObservation(FoodVocabularyRecoveryObservation Observation,
    FoodVocabularyDestinationBaseline Baseline);

internal static class RecoveryVocabularyCoordinator
{
    internal static readonly string[] VocabularyObservationTables = ["workflow_instances", "workflow_tasks", "workflow_launch_intents",
        "workflow_child_intents", "workflow_reset_intents", "workflow_processor_attempts", "workflow_lifecycle_records",
        "maintenance_command_lifecycle_records", "recipe_physical_deletions", "household_food_overrides", "maintenance_commands"];

    internal static async Task CaptureVocabularyAsync(FoodVocabularyStore vocabulary, HouseholdFoodOverrideStore foodOverrides,
        RecipesRootResolver recipes, string stage, Guid snapshotId, bool demo, CancellationToken ct)
    {
        var observation = await vocabulary.ObserveRecoveryAsync(demo ? "demo" : "snapshot", snapshotId, null, ct);
        var overrides = await foodOverrides.ReadRecoveryRowsAsync(ct);
        var feed = overrides.Select(x => new FoodVocabularyScopedOverrideObservation(x.Id, x.Revision, x.FoodId,
            x.DictionaryRevision, x.Document, x.FallbackKey, x.ShoppingName, x.GrocerySection, x.ProtectedFields,
            x.PresentationSequence, x.CreatedAt, x.UpdatedAt)).ToArray();
        FoodVocabularyDefinitions.Require(JsonSerializer.Serialize(feed, RecoverySnapshotService.Json) == JsonSerializer.Serialize(observation.Live.Overrides.Rows, RecoverySnapshotService.Json));
        foreach (var (path, bytes) in VocabularyArtifacts(observation, snapshotId, recipes.Generation, demo ? "demo" : "snapshot"))
        {
            var destination = Path.Combine(stage, path);
            Directory.CreateDirectory(Path.GetDirectoryName(destination)!);
            await File.WriteAllBytesAsync(destination, bytes, ct);
        }
    }

    private static IReadOnlyDictionary<string, byte[]> VocabularyArtifacts(FoodVocabularyRecoveryObservation observation,
        Guid snapshotId, string? generation, string kind)
    {
        var artifacts = new Dictionary<string, byte[]>(StringComparer.Ordinal)
        {
            ["vocabulary/history-observations.json"] = observation.HistoryBytes
        };
        var documents = new List<FoodVocabularyRecoveryDocument>();
        foreach (var capture in observation.Documents)
        {
            var path = "recipes/" + FoodVocabularyStore.PathFor(capture.Reference);
            artifacts.Add(path, capture.RawBytes);
            documents.Add(new(capture.Reference, path, capture.RawBytes.Length));
        }
        var index = new FoodVocabularyRecoveryIndex(1, snapshotId, generation, observation.Live.Membership.RawJson,
            FoodVocabularyDefinitions.Sha256(observation.HistoryBytes), observation.Live.Overrides.Coverage, documents.ToArray(), observation.Origins);
        var indexBytes = FoodVocabularyInventoryQualification.WriteRecoveryIndex(index);
        _ = FoodVocabularyInventoryQualification.ValidateRecoveryArtifacts(indexBytes, observation.HistoryBytes,
            observation.Documents, kind);
        artifacts.Add("vocabulary/index.json", indexBytes);
        return artifacts;
    }

    internal static bool IsDestinationRevision(string value) => value.Length == 64 && value.All(c => c is >= '0' and <= '9' or >= 'a' and <= 'f');

    internal static void RequireLegacyDestination(DestinationVocabularyObservation destination)
    {
        var facts = destination.Observation.Live;
        if (facts.Membership.RawJson is not null || facts.Overrides.Rows!.Count != 0 || destination.Observation.Origins.Length != 0
            || facts.Recipes.Any(x => x.FoodMappingEvidence is not null))
            throw new InvalidDataException("Historical snapshots cannot replace destination food vocabulary authority.");
        foreach (var operation in facts.StructuredOperations)
        {
            if (operation.OriginalRequest is null) continue;
            using var request = JsonDocument.Parse(operation.OriginalRequest);
            if (request.RootElement.GetProperty("version").GetInt32() == 2)
                throw new InvalidDataException("Historical snapshots cannot replace current canonical operation authority.");
        }
    }

    internal static async Task<DestinationVocabularyObservation> ObserveDestinationVocabularyAsync(FoodVocabularyStore vocabulary,
        RecipesRootResolver recipes, CancellationToken ct, bool demo = false)
    {
        var observed = await vocabulary.ObserveRecoveryAsync(demo ? "demo-destination" : "destination", null, null, ct);
        var membershipHash = observed.Live.Membership.RawJson is { } raw ? FoodVocabularyDefinitions.Sha256(Encoding.UTF8.GetBytes(raw)) : null;
        var overridesHash = FoodVocabularyDefinitions.Sha256(JsonSerializer.SerializeToUtf8Bytes(observed.Live.Overrides.Rows, RecoverySnapshotService.Json));
        var historyHash = FoodVocabularyDefinitions.Sha256(observed.HistoryBytes);
        var documents = observed.Documents.Select(x => x.Reference).OrderBy(x => x.Revision, StringComparer.Ordinal)
            .ThenBy(x => x.Sha256, StringComparer.Ordinal).ToArray();
        var generation = recipes.Generation;
        var revision = FoodVocabularyDefinitions.Sha256(JsonSerializer.SerializeToUtf8Bytes(new
        { version = 1, generation, membershipSha256 = membershipHash, overridesSha256 = overridesHash, historySha256 = historyHash, documents }, RecoverySnapshotService.Json));
        return new(observed, new(1, revision, generation, membershipHash, overridesHash, historyHash, documents));
    }

    private static FoodVocabularyReference? Head(string? membership) => membership is null ? null : FoodVocabularyStore.InspectMembership(membership).ActiveRef;
    internal static bool RequiresExpectedDestinationRevision(CurrentSnapshotSource source, DestinationVocabularyObservation destination) =>
        Head(source.Index.MembershipRawJson) is { } sourceHead && Head(destination.Observation.Live.Membership.RawJson) is { } destinationHead
        && sourceHead != destinationHead;

    internal static (byte[] History, FoodVocabularyCapture[] Documents) MergeRecoveryVocabulary(CurrentSnapshotSource source,
        DestinationVocabularyObservation destination)
    {
        if (source.Index.MembershipRawJson is null && (destination.Observation.Origins.Length != 0 || destination.Observation.Live.Overrides.Rows!.Count != 0))
            throw new InvalidDataException("An absent source vocabulary head cannot replace retained destination food authority.");
        var history = FoodVocabularyInventoryQualification.MergeHistoryObservations(source.HistoryBytes, destination.Observation.HistoryBytes);
        var documents = new List<FoodVocabularyCapture>();
        foreach (var group in source.Documents.Concat(destination.Observation.Documents).GroupBy(x => x.Reference)
            .OrderBy(x => x.Key.Revision, StringComparer.Ordinal).ThenBy(x => x.Key.Sha256, StringComparer.Ordinal))
        {
            var captured = group.ToArray();
            FoodVocabularyDefinitions.Require(captured.All(x => x.RawBytes.AsSpan().SequenceEqual(captured[0].RawBytes)));
            documents.Add(captured[0]);
        }
        _ = FoodVocabularyInventoryQualification.ValidateHistoryAuthority(history, documents);
        return (history, documents.ToArray());
    }

    internal static async Task<RecoveryManifest> StageCurrentSnapshotAsync(CurrentSnapshotSource source, string stage,
        DestinationVocabularyObservation? destination, CancellationToken ct)
    {
        var merged = destination is null ? (History: source.HistoryBytes, Documents: source.Documents) : MergeRecoveryVocabulary(source, destination);
        foreach (var file in source.Manifest.Files)
        {
            var copied = Path.Combine(stage, file.Path.StartsWith("recipes/", StringComparison.Ordinal) ? file.Path[8..] : ".snapshot/" + file.Path);
            Directory.CreateDirectory(Path.GetDirectoryName(copied)!);
            if (source.Artifacts.TryGetValue(file.Path, out var bytes)) await File.WriteAllBytesAsync(copied, bytes, ct);
            else
            {
                var original = Path.Combine(source.Root, file.Path);
                RecoverySnapshotService.RejectLinks(original);
                await RecoverySnapshotService.CopyFileAsync(original, copied, ct);
            }
            var inventory = await RecoverySnapshotService.InventoryAsync(stage, copied, ct);
            FoodVocabularyDefinitions.Require(inventory.Length == file.Length && inventory.Sha256 == file.Sha256);
        }
        foreach (var document in merged.Documents)
        {
            var path = Path.Combine(stage, FoodVocabularyStore.PathFor(document.Reference));
            if (File.Exists(path)) FoodVocabularyDefinitions.Require((await File.ReadAllBytesAsync(path, ct)).AsSpan().SequenceEqual(document.RawBytes));
            else
            {
                Directory.CreateDirectory(Path.GetDirectoryName(path)!);
                await File.WriteAllBytesAsync(path, document.RawBytes, ct);
            }
        }
        var registry = Path.Combine(stage, FoodVocabularyStore.RetainedHistoryPath);
        Directory.CreateDirectory(Path.GetDirectoryName(registry)!);
        await File.WriteAllBytesAsync(registry, merged.History, ct);
        using var rows = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(stage, ".snapshot", "tables", "recipes.json"), ct));
        foreach (var row in rows.RootElement.EnumerateArray())
            await RecoverySnapshotService.WriteRecipeMetadataAsync(row, Path.Combine(stage, row.GetProperty("id").GetGuid().ToString("D")), ct);
        return source.Manifest;
    }
}
