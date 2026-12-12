using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

public sealed class HostingSharedContext(
    RecipeDbContext db,
    HostingWriteCoordinator coordinator,
    IClock clock,
    DeploymentCalendar calendar,
    IConfiguration configuration,
    SupperProjectionInvalidation projectionInvalidation,
    HostingCommitNotifier notifier)
{
    public RecipeDbContext Db => db;
    public HostingWriteCoordinator Coordinator => coordinator;
    public IClock Clock => clock;
    public DeploymentCalendar Calendar => calendar;
    public IConfiguration Configuration => configuration;
    public SupperProjectionInvalidation ProjectionInvalidation => projectionInvalidation;
    public HostingCommitNotifier Notifier => notifier;

    public static async Task<T?> TryReplayOutcomeAsync<T>(
        RecipeDbContext txDb,
        Guid mutationId,
        string inputHash,
        CancellationToken ct)
        where T : class
    {
        var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == mutationId, ct);
        if (existingOutcome is null)
            return null;

        if (existingOutcome.InputHash != inputHash)
            throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");

        return JsonSerializer.Deserialize<T>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
    }

    public static async Task RecordOutcomeAsync<T>(
        RecipeDbContext txDb,
        Guid mutationId,
        Guid occasionId,
        string inputHash,
        T outcome,
        DateTimeOffset now,
        CancellationToken ct)
    {
        txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
        {
            Id = mutationId,
            OccasionId = occasionId,
            InputHash = inputHash,
            Outcome = JsonSerializer.Serialize(outcome, HostingProjection.DocumentJsonOptions),
            CreatedAt = now,
        });
        await txDb.SaveChangesAsync(ct);
    }

    public string RequireHearthSecret()
    {
        var secret = configuration["HEARTH_SECRET"];
        if (string.IsNullOrWhiteSpace(secret))
            throw new HostingSecretUnavailableException("Hosting guest tokens require HEARTH_SECRET to be configured.");
        return secret;
    }

    public static string? NormalizeDietaryRestrictions(string? value)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.EnumerateRunes().Count() > 200)
            throw new HostingValidationException("DIETARY_TOO_LONG", "Keep dietary restrictions under 200 characters.");
        return trimmed;
    }

    internal async Task SyncHeadcountServingsAndEnlistAsync(
        RecipeDbContext txDb,
        HostingDocument doc,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        DateOnly supperDate,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var headcount = Math.Max(1, doc.Participants.Count(p => HostingProjection.IsLiveIncludedParticipant(p, liveMembers)));
        var serving = await txDb.SupperServings.SingleOrDefaultAsync(s => s.Date == supperDate, ct);
        if (serving is null)
        {
            txDb.SupperServings.Add(new SupperServing
            {
                Date = supperDate,
                OverrideServings = headcount,
                Version = Guid.NewGuid(),
                CreatedAt = now,
                UpdatedAt = now,
            });
        }
        else
        {
            serving.OverrideServings = headcount;
            serving.Version = Guid.NewGuid();
            serving.UpdatedAt = now;
        }

        await txDb.SaveChangesAsync(ct);
        await projectionInvalidation.EnlistWeeksAsync([DeploymentCalendar.Monday(supperDate)], ct);
    }

    internal static void EnsureUniqueActiveParticipantName(
        HostingDocument doc,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        string candidateName)
    {
        foreach (var existing in doc.Participants)
        {
            if (!existing.Active) continue;
            if (string.Equals(existing.Kind, "household", StringComparison.Ordinal)
                && (existing.FamilyMemberId is not { } mid || !liveMembers.ContainsKey(mid)))
            {
                continue;
            }

            var displayName = HostingProjection.ResolveParticipantName(existing, liveMembers);
            if (string.Equals(displayName, candidateName, StringComparison.OrdinalIgnoreCase))
            {
                throw new HostingConflictException(
                    "DUPLICATE_GUEST_NAME",
                    $"{displayName} is already on the list");
            }
        }
    }

    public static string ComputeHash(object input) =>
        Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(input, HostingProjection.DocumentJsonOptions)));
}
