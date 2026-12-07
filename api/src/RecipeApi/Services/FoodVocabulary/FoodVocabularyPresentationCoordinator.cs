using System.Globalization;
using System.Numerics;
using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;

namespace RecipeApi.Services;

public sealed record FoodVocabularyPresentationCapture(FoodVocabularyAuthority Authority, string Version, Guid Epoch,
    IReadOnlyList<HouseholdFoodOverrideSnapshot> Overrides);

internal static class FoodVocabularyPresentationCoordinator
{
    private static readonly SemaphoreSlim PresentationGate = new(1, 1);

    internal static async Task<FoodVocabularyPresentationCapture> CapturePresentationAsync(RecipeDbContext db,
        IStorageProvider storage, RecipesRootResolver recipes, RecoveryBoundary boundary,
        IEnumerable<string?> evidence, CancellationToken ct = default)
    {
        // Keep current-head/absence/prepared-publication policy with the existing
        // owner. The outer shared lease fixes membership across the entire capture.
        await using var lease = await boundary.EnterAsync(RecoveryAccess.Read, ct);
        await using var presentationLock = await EnterPresentationLockAsync(db, write: false, ct);
        await using var readConnection = await DatabaseReadConnection.RetainAsync(db, ct);
        _ = recipes.Root; // Validate the actual selected generation while publication is excluded.
        var generation = recipes.Generation;
        var active = await FoodVocabularyObservationReader.CaptureActiveAsync(db, storage, recipes, boundary, ct);
        var membership = await db.FamilySettings.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Key == FoodVocabularyMembershipCodec.SettingKey, ct);
        var state = membership is null ? null : FoodVocabularyMembershipCodec.ReadMembership(membership.Value.GetRawText());
        var captures = new Dictionary<FoodVocabularyReference, FoodVocabularyCapture>();
        if (active is not null) captures.Add(active.Reference, active);
        foreach (var raw in evidence.Where(value => value is not null).Distinct(StringComparer.Ordinal))
            foreach (var reference in FoodMappingQualification.References(raw!))
                if (!captures.ContainsKey(reference))
                    captures.Add(reference, await FoodVocabularyObservationReader.LoadCapturedAsync(storage, recipes, reference, ct));
        var overrides = (await db.HouseholdFoodOverrides.AsNoTracking().OrderBy(x => x.Id).ToArrayAsync(ct))
            .Select(HouseholdFoodOverrideSnapshot.From).ToArray();
        FoodVocabularyDefinitions.Require(state is not null || overrides.All(row => row.Document is null));
        foreach (var reference in overrides.Where(row => row.Document is not null).Select(row => row.Document!).Distinct())
            if (!captures.ContainsKey(reference))
                captures.Add(reference, await FoodVocabularyObservationReader.LoadCapturedAsync(storage, recipes, reference, ct));
        var authority = new FoodVocabularyAuthority(active?.Reference, captures.Values.ToArray());
        authority.Validate();
        HouseholdFoodOverrideValidation.Validate(overrides, authority);
        var sequence = overrides.Select(row => BigInteger.Parse(row.PresentationSequence, CultureInfo.InvariantCulture))
            .DefaultIfEmpty(BigInteger.Zero).Max();
        var version = (BigInteger.Parse(state?.PresentationVersion ?? "0", CultureInfo.InvariantCulture) + sequence)
            .ToString(CultureInfo.InvariantCulture);
        var epoch = generation is not null ? Guid.ParseExact(generation, "N")
            : state is null ? Guid.Empty : Guid.Parse(state.PresentationEpoch);
        return new(authority, version, epoch, Array.AsReadOnly(overrides));
    }

    // Acquire after the recovery publication lease, before recipe/week locks.
    // A separate connection keeps the snapshot lock across ordinary read queries.
    [System.Diagnostics.CodeAnalysis.SuppressMessage("Reliability", "CA2000:Dispose objects before losing scope",
        Justification = "Ownership transfers to the returned PresentationLease; failure paths dispose asynchronously in finally.")]
    internal static async Task<IAsyncDisposable> EnterPresentationLockAsync(RecipeDbContext db, bool write, CancellationToken ct)
    {
        if (!db.Database.IsNpgsql())
        {
            await PresentationGate.WaitAsync(ct);
            return new MemoryPresentationLease();
        }
        NpgsqlConnection? connection = new NpgsqlConnection(db.Database.GetConnectionString());
        using var deadline = CancellationTokenSource.CreateLinkedTokenSource(ct);
        deadline.CancelAfter(TimeSpan.FromSeconds(5));
        try
        {
            await connection.OpenAsync(deadline.Token);
            await using var command = write
                ? new NpgsqlCommand("SELECT pg_advisory_lock(244003)", connection)
                : new NpgsqlCommand("SELECT pg_advisory_lock_shared(244003)", connection);
            await command.ExecuteNonQueryAsync(deadline.Token);
            var lease = new PresentationLease(connection);
            connection = null;
            return lease;
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            throw new RecoveryBusyException("Household presentation is coordinating a correction; retry after five seconds.");
        }
        finally
        {
            if (connection is not null) await connection.DisposeAsync();
        }
    }

    private sealed class MemoryPresentationLease : IAsyncDisposable
    {
        public ValueTask DisposeAsync()
        {
            PresentationGate.Release();
            return ValueTask.CompletedTask;
        }
    }

    private sealed class PresentationLease(NpgsqlConnection connection) : IAsyncDisposable
    {
        public async ValueTask DisposeAsync()
        {
            try
            {
                await using var command = new NpgsqlCommand("SELECT pg_advisory_unlock_all()", connection);
                await command.ExecuteNonQueryAsync();
            }
            finally
            {
                await connection.DisposeAsync();
            }
        }
    }
}
