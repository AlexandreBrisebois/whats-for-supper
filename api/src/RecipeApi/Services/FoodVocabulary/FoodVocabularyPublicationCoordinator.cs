using System.Globalization;
using System.Numerics;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class FoodVocabularyPublicationCoordinator
{
    internal static async Task<FoodVocabularyPublicationOutcome> PublishReviewedAsync(RecipeDbContext db,
        IStorageProvider storage, RecipesRootResolver recipes, RecoveryBoundary boundary, IClock clock,
        byte[] bytes, FoodVocabularyReference? expectedHead, Guid operationId, string adoptionReviewIdentity,
        CancellationToken ct = default)
    {
        FoodVocabularyDefinitions.Require(operationId != Guid.Empty && !string.IsNullOrWhiteSpace(adoptionReviewIdentity));
        var owned = bytes.ToArray();
        var definition = FoodVocabularyDefinitions.Read(owned);
        var reference = new FoodVocabularyReference(definition.Revision, FoodVocabularyDefinitions.Sha256(owned));
        var request = new FoodVocabularyPublicationRequest("publish-reviewed-vocabulary", operationId, 1, expectedHead, reference, adoptionReviewIdentity);
        var hash = FoodVocabularyMembershipCodec.RequestHash(request);
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Publish, ct);
        await using var presentationLock = await FoodVocabularyPresentationCoordinator.EnterPresentationLockAsync(db, write: true, ct);
        _ = recipes.Root;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE family_settings IN SHARE ROW EXCLUSIVE MODE", ct);
        var member = await db.FamilySettings.SingleOrDefaultAsync(x => x.Key == FoodVocabularyMembershipCodec.SettingKey, ct);
        if (member is not null) await db.Entry(member).ReloadAsync(ct);
        var state = member is null ? null : FoodVocabularyMembershipCodec.ReadMembership(member.Value.GetRawText());
        var previous = state?.Operations.SingleOrDefault(x => x.OperationId == operationId);
        if (previous is not null)
        {
            FoodVocabularyDefinitions.Require(previous.InputHash == hash && FoodVocabularyMembershipCodec.RequestHash(previous.Request) == hash);
            if (previous.State == "committed")
            {
                _ = await FoodVocabularyObservationReader.LoadCapturedAsync(storage, recipes, reference, ct);
                return previous.CommittedOutcome!;
            }
        }
        else
        {
            if (state is null) await FoodVocabularyObservationReader.RequireUnreferencedAbsenceAsync(db, storage, recipes, ct);
            FoodVocabularyDefinitions.Require(state?.Active == expectedHead && state?.Operations.Any(x => x.State == "prepared") != true);
        }
        if (state is not null)
            foreach (var retained in state.Retained)
            {
                FoodVocabularyDefinitions.Require(retained.Revision != reference.Revision || retained == reference);
                definition.ValidateCompatible((await FoodVocabularyObservationReader.LoadCapturedAsync(storage, recipes, retained, ct)).Definitions());
            }
        if (previous is null)
        {
            state ??= new(1, null, null, "0", operationId.ToString("D"), [], []);
            state = state with { Operations = [.. state.Operations, new(operationId, 1, hash, request, "prepared", null)] };
            if (member is null) { member = new FamilySetting { Key = FoodVocabularyMembershipCodec.SettingKey }; db.FamilySettings.Add(member); }
            FoodVocabularyMembershipCodec.Set(member, state, clock);
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }
        var path = FoodVocabularyMembershipCodec.PathFor(reference);
        var saved = await storage.LoadAsync("recipes", path);
        if (saved is not null) FoodVocabularyDefinitions.Require(saved.AsSpan().SequenceEqual(owned));
        else await storage.SaveAtomicallyAsync("recipes", path, owned);
        var outcome = new FoodVocabularyPublicationOutcome(expectedHead, reference,
            (BigInteger.Parse(state!.PresentationVersion, CultureInfo.InvariantCulture) + 1).ToString(CultureInfo.InvariantCulture));
        if (transaction is not null) await transaction.DisposeAsync();
        await using var commit = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("LOCK TABLE family_settings IN SHARE ROW EXCLUSIVE MODE", ct);
        state = state with
        {
            ActiveRevision = reference.Revision,
            ActiveSha256 = reference.Sha256,
            PresentationVersion = outcome.PresentationVersion,
            PresentationEpoch = operationId.ToString("D"),
            Retained = state.Retained.Contains(reference) ? state.Retained : [.. state.Retained, reference],
            Operations = state.Operations.Select(x => x.OperationId == operationId ? x with { State = "committed", CommittedOutcome = outcome } : x).ToArray()
        };
        FoodVocabularyMembershipCodec.Set(member!, state, clock);
        await db.SaveChangesAsync(ct);
        if (commit is not null) await commit.CommitAsync(ct);
        return outcome;
    }
}
