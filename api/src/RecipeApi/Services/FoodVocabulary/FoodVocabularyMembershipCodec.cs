using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record FoodVocabularyPublicationOutcome(FoodVocabularyReference? PreviousHead,
    FoodVocabularyReference NewHead, string PresentationVersion);

public sealed record FoodVocabularyPublicationRequest(string Kind, Guid OperationId, int RequestVersion,
    FoodVocabularyReference? ExpectedHead, FoodVocabularyReference NewFile, string AdoptionReviewIdentity);

public sealed record FoodVocabularyMembershipInspection(FoodVocabularyReference? ActiveRef,
    IReadOnlyList<FoodVocabularyReference> References, bool HasPrepared, string PresentationVersion, string PresentationEpoch, string RawSha256);

internal sealed record FoodVocabularyPublicationOperation(Guid OperationId, int RequestVersion, string InputHash,
    FoodVocabularyPublicationRequest Request, string State, FoodVocabularyPublicationOutcome? CommittedOutcome);

internal sealed record FoodVocabularyMembership(int Version, string? ActiveRevision, string? ActiveSha256,
    string PresentationVersion, string PresentationEpoch, FoodVocabularyReference[] Retained,
    FoodVocabularyPublicationOperation[] Operations)
{
    internal FoodVocabularyReference? Active => ActiveRevision is null && ActiveSha256 is null ? null
        : new(ActiveRevision ?? "", ActiveSha256 ?? "");
}

internal static class FoodVocabularyMembershipCodec
{
    internal const string SettingKey = "food_vocabulary_publication";
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    internal static string PathFor(FoodVocabularyReference reference)
    {
        FoodVocabularyDefinitions.ValidateReference(reference);
        return $".household/food-vocabulary/{reference.Revision}-{reference.Sha256}.json";
    }

    internal static void Set(FamilySetting member, FoodVocabularyMembership state, IClock clock)
    {
        member.Value = JsonSerializer.SerializeToElement(state, Json);
        member.UpdatedAt = clock.UtcNow;
    }

    internal static string RequestHash(FoodVocabularyPublicationRequest request) => FoodVocabularyDefinitions.Sha256(
        Encoding.UTF8.GetBytes(StructuredRecipeContentStore.NormalizeJson(JsonSerializer.Serialize(request, Json))));

    internal static FoodVocabularyMembership ReadMembership(string raw)
    {
        var state = FoodVocabularyDefinitions.ReadStrict<FoodVocabularyMembership>(raw);
        var parsedVersion = BigInteger.TryParse(state.PresentationVersion, out var version);
        FoodVocabularyDefinitions.Require(state.Version == 1 && state.Retained is not null && state.Operations is not null
            && parsedVersion && version >= 0
            && version.ToString(CultureInfo.InvariantCulture) == state.PresentationVersion
            && Guid.TryParseExact(state.PresentationEpoch, "D", out var epoch) && epoch != Guid.Empty);
        if (state.Active is not null) FoodVocabularyDefinitions.ValidateReference(state.Active);
        var references = new HashSet<FoodVocabularyReference>();
        foreach (var reference in state.Retained)
        {
            FoodVocabularyDefinitions.ValidateReference(reference);
            FoodVocabularyDefinitions.Require(references.Add(reference));
        }
        FoodVocabularyDefinitions.Require(state.Retained.Select(x => x.Revision).Distinct(StringComparer.Ordinal).Count() == state.Retained.Length);
        if (state.Active is not null) FoodVocabularyDefinitions.Require(references.Contains(state.Active));
        var operations = new HashSet<Guid>();
        foreach (var operation in state.Operations)
        {
            FoodVocabularyDefinitions.Require(operation is not null && operation.OperationId != Guid.Empty && operations.Add(operation.OperationId)
                && operation.RequestVersion == 1 && operation.Request is not null && operation.Request.RequestVersion == 1
                && operation.Request.Kind == "publish-reviewed-vocabulary" && operation.Request.OperationId == operation.OperationId
                && !string.IsNullOrWhiteSpace(operation.Request.AdoptionReviewIdentity) && operation.InputHash == RequestHash(operation.Request)
                && operation.State is "prepared" or "committed");
            FoodVocabularyDefinitions.ValidateReference(operation!.Request.NewFile);
            FoodVocabularyDefinitions.Require(state.Retained.All(reference => reference.Revision != operation.Request.NewFile.Revision
                || reference == operation.Request.NewFile));
            if (operation.Request.ExpectedHead is not null) FoodVocabularyDefinitions.ValidateReference(operation.Request.ExpectedHead);
            if (operation.State == "prepared") FoodVocabularyDefinitions.Require(operation.CommittedOutcome is null);
            else FoodVocabularyDefinitions.Require(operation.CommittedOutcome is { } outcome && outcome.NewHead == operation.Request.NewFile
                && outcome.PreviousHead == operation.Request.ExpectedHead && references.Contains(outcome.NewHead)
                && BigInteger.TryParse(outcome.PresentationVersion, out var outcomeVersion) && outcomeVersion > 0 && outcomeVersion <= version);
        }
        FoodVocabularyDefinitions.Require(state.Operations.Count(x => x.State == "prepared") <= 1);
        var committed = state.Operations.Where(x => x.State == "committed")
            .OrderBy(x => BigInteger.Parse(x.CommittedOutcome!.PresentationVersion, CultureInfo.InvariantCulture)).ToArray();
        FoodVocabularyReference? priorHead = null;
        for (var index = 0; index < committed.Length; index++)
        {
            var operation = committed[index];
            FoodVocabularyDefinitions.Require(operation.CommittedOutcome!.PresentationVersion == (index + 1).ToString(CultureInfo.InvariantCulture)
                && operation.CommittedOutcome.PreviousHead == priorHead);
            priorHead = operation.CommittedOutcome.NewHead;
        }
        FoodVocabularyDefinitions.Require(version == committed.Length && state.Active == priorHead
            && (committed.Length == 0 || state.PresentationEpoch == committed[^1].OperationId.ToString("D"))
            && references.SetEquals(committed.Select(x => x.CommittedOutcome!.NewHead))
            && state.Operations.Where(x => x.State == "prepared").All(x => x.Request.ExpectedHead == state.Active));
        return state;
    }

    internal static FoodVocabularyReference[] MembershipReferences(string raw)
    {
        var state = ReadMembership(raw);
        return state.Retained.Concat(state.Operations.Select(x => x.Request.NewFile))
            .Concat(state.Operations.Where(x => x.Request.ExpectedHead is not null).Select(x => x.Request.ExpectedHead!))
            .Distinct().ToArray();
    }

    internal static FoodVocabularyMembershipInspection InspectMembership(string raw)
    {
        var state = ReadMembership(raw);
        return new(state.Active, Array.AsReadOnly(MembershipReferences(raw)), state.Operations.Any(x => x.State == "prepared"),
            state.PresentationVersion, state.PresentationEpoch, FoodVocabularyDefinitions.Sha256(Encoding.UTF8.GetBytes(raw)));
    }
}
