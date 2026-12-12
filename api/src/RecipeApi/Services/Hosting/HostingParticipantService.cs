using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

public sealed class HostingParticipantService(HostingSharedContext ctx)
{
    public async Task<HostingPastGuestsDto> GetPastGuestsAsync(
        string? q,
        Guid? excludeOccasionId,
        CancellationToken ct = default)
    {
        var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
        var query = ctx.Db.HostingOccasions.AsNoTracking()
            .Where(o => o.SupperDate < today || o.Status == "cancelled");

        if (excludeOccasionId is { } excludedId)
            query = query.Where(o => o.Id != excludedId);

        var candidates = await query
            .OrderByDescending(o => o.SupperDate)
            .ThenByDescending(o => o.CreatedAt)
            .ToListAsync(ct);

        var filter = q?.Trim();
        var results = new List<HostingPastOccasionDto>();
        foreach (var occasion in candidates)
        {
            var doc = HostingProjection.ParseDocument(occasion.Document);
            var displayTitle = HostingProjection.DisplayTitle(doc.Title);
            if (!string.IsNullOrEmpty(filter)
                && !displayTitle.Contains(filter, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var isCancelled = string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal);
            var guests = new List<HostingPastGuestItemDto>();
            foreach (var p in doc.Participants)
            {
                if (!p.Active || !string.Equals(p.Kind, "guest", StringComparison.Ordinal))
                    continue;

                if (isCancelled && p.AddedBy is not null)
                {
                    if (!doc.Votes.TryGetValue(p.Id, out var votes) || votes.Count == 0)
                        continue;
                }

                guests.Add(new HostingPastGuestItemDto(p.Name, p.DietaryRestrictions));
            }

            results.Add(new HostingPastOccasionDto(
                occasion.Id,
                displayTitle,
                occasion.SupperDate,
                guests.Count,
                guests));

            if (results.Count >= 50)
                break;
        }

        return new HostingPastGuestsDto(results);
    }

    public async Task<HostingOverviewDto> AddParticipantAsync(
        Guid id,
        AddHostingParticipantDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var guestName = (dto.Name ?? "").Trim();
        var runeCount = guestName.EnumerateRunes().Count();
        if (runeCount is < 1 or > 60)
            throw new HostingValidationException("INVALID_GUEST_NAME", "Enter a name (1-60 characters)");

        var dietary = HostingSharedContext.NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "addParticipant", id, guestName, dietary });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                HostingSharedContext.EnsureUniqueActiveParticipantName(doc, liveMembers, guestName);

                var now = ctx.Clock.UtcNow;
                doc.Participants.Add(new HostingParticipantDocumentItem
                {
                    Id = Guid.NewGuid(),
                    Kind = "guest",
                    Name = guestName,
                    Included = true,
                    Active = true,
                    TokenVersion = 1,
                    DietaryRestrictions = dietary,
                    DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                });

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            if (string.Equals(updatedOccasion.Status, "chosen", StringComparison.Ordinal))
                await ctx.Notifier.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> RemoveParticipantAsync(
        Guid id,
        Guid participantId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "removeParticipant", id, participantId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                if (mutationId is { } mid && mid != Guid.Empty)
                {
                    var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                        .SingleOrDefaultAsync(x => x.Id == mid, ct);
                    if (existingOutcome is not null)
                    {
                        if (existingOutcome.InputHash != inputHash)
                            throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                        replay = true;
                        var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                        return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                    }
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var participant = doc.Participants.SingleOrDefault(p => p.Id == participantId && p.Active);
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Guest participant not found.");

                if (string.Equals(participant.Kind, "household", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "CANNOT_REMOVE_HOUSEHOLD_MEMBER",
                        "Household members cannot be removed; toggle them out instead.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var now = ctx.Clock.UtcNow;
                participant.Active = false;
                participant.DietaryRestrictions = null;
                participant.DietaryRestrictionsUpdatedAt = null;
                doc.Votes.Remove(participant.Id);

                var tokens = await txDb.HostingGuestTokens
                    .Where(t => t.OccasionId == occasion.Id && t.ParticipantId == participant.Id)
                    .ToListAsync(ct);
                if (tokens.Count > 0)
                    txDb.HostingGuestTokens.RemoveRange(tokens);

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, occasion, activeFamilyMemberId, ct);
                if (mutationId is { } saveMid && saveMid != Guid.Empty)
                {
                    txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                    {
                        Id = saveMid,
                        OccasionId = occasion.Id,
                        InputHash = inputHash,
                        Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                        CreatedAt = now,
                    });
                }
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            if (string.Equals(updatedOccasion.Status, "chosen", StringComparison.Ordinal))
                await ctx.Notifier.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> UpdateParticipantDietaryRestrictionsAsync(
        Guid id,
        Guid participantId,
        UpdateHostingDietaryRestrictionsDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var normalized = HostingSharedContext.NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "updateHostDietary", id, participantId, normalized });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, _) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var participant = doc.Participants.SingleOrDefault(p =>
                    p.Id == participantId
                    && p.Active
                    && (string.Equals(p.Kind, "guest", StringComparison.Ordinal)
                        || (p.FamilyMemberId is { } mid && liveMembers.ContainsKey(mid))));
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active participant not found.");

                var now = ctx.Clock.UtcNow;
                participant.DietaryRestrictions = normalized;
                participant.DietaryRestrictionsUpdatedAt = normalized is null ? null : now;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: false);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId);
        }

        return overview;
    }

}
