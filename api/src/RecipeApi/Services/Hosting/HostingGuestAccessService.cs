using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Hosting;

public sealed class HostingGuestAccessService(HostingSharedContext ctx)
{
    private static readonly byte[] TokenHkdfInfo = "hosting-guest-token-v1"u8.ToArray();
    private static readonly byte[] GrantHkdfInfo = "hosting-handoff-grant-v1"u8.ToArray();
    private static readonly TimeSpan GrantLifetime = TimeSpan.FromMinutes(30);

    public sealed record GrantClaims(
        Guid OccasionId,
        Guid TargetParticipantId,
        Guid OwnerParticipantId,
        int TargetTokenVersion,
        long ExpiresAtUnix);

    public async Task<HostingParticipantLinkDto> IssueParticipantLinkAsync(
        Guid id,
        Guid participantId,
        IssueHostingLinkDto dto,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var secret = ctx.RequireHearthSecret();
        var stampedChanged = false;
        HostingOccasion? updatedOccasion = null;

        var (linkDto, _) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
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

                var participant = doc.Participants.SingleOrDefault(p => p.Id == participantId);
                if (participant is null || !participant.Active || !participant.Included)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active included participant not found.");

                if (string.Equals(participant.Kind, "household", StringComparison.Ordinal))
                {
                    var memberExists = participant.FamilyMemberId is { } mid
                        && await txDb.FamilyMembers.AsNoTracking().AnyAsync(m => m.Id == mid, ct);
                    if (!memberExists)
                        throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active included participant not found.");
                }

                var token = ComputeScopedToken(secret, participant.Id, participant.TokenVersion);
                var tokenSha = ComputeTokenSha256(token);

                var existingTokens = await txDb.HostingGuestTokens
                    .Where(t => t.OccasionId == occasion.Id && t.ParticipantId == participant.Id)
                    .ToListAsync(ct);

                var hasCurrent = false;
                foreach (var row in existingTokens)
                {
                    if (string.Equals(row.TokenSha256, tokenSha, StringComparison.Ordinal))
                    {
                        hasCurrent = true;
                    }
                    else
                    {
                        txDb.HostingGuestTokens.Remove(row);
                    }
                }

                if (!hasCurrent)
                {
                    txDb.HostingGuestTokens.Add(new HostingGuestToken
                    {
                        TokenSha256 = tokenSha,
                        OccasionId = occasion.Id,
                        ParticipantId = participant.Id,
                    });
                }

                if (participant.IssuedForDate is null)
                {
                    participant.IssuedForDate = occasion.SupperDate;
                    occasion.Version++;
                    occasion.UpdatedAt = ctx.Clock.UtcNow;
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                    stampedChanged = true;
                }

                await txDb.SaveChangesAsync(ct);
                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingParticipantLinkDto>(
                    new HostingParticipantLinkDto(participant.Id, token, $"/hosting/{token}"),
                    BumpRevision: false);
            },
            ct);

        if (stampedChanged && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId);
        }

        return linkDto;
    }

    public async Task<HostingGuestViewDto> GetGuestViewAsync(string token, CancellationToken ct = default)
    {
        var secret = ctx.RequireHearthSecret();
        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            return ExpiredGuestView("notActive");

        var tokenSha = ComputeTokenSha256(token);
        var tokenRow = await ctx.Db.HostingGuestTokens.AsNoTracking()
            .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha, ct);
        if (tokenRow is null)
            return ExpiredGuestView("notActive");

        var occasion = await ctx.Db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(o => o.Id == tokenRow.OccasionId, ct);
        if (occasion is null)
            return ExpiredGuestView("notActive");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var participant = doc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
        if (participant is null || !VerifyScopedToken(secret, token, participant.Id, participant.TokenVersion))
            return ExpiredGuestView("notActive");

        var liveMembers = await ctx.Db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        if (!HostingProjection.IsLiveIncludedParticipant(participant, liveMembers))
            return ExpiredGuestView("notActive");

        var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
        if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
        {
            var title = HostingProjection.DisplayTitle(doc.Title);
            var name = HostingProjection.ResolveParticipantName(participant, liveMembers);
            return ExpiredGuestView("cancelled", title, occasion.SupperDate, name);
        }

        if (today > occasion.SupperDate)
        {
            var title = HostingProjection.DisplayTitle(doc.Title);
            var name = HostingProjection.ResolveParticipantName(participant, liveMembers);
            return ExpiredGuestView("supperPassed", title, occasion.SupperDate, name);
        }

        // First active open stamps firstOpenedAt & issuedForDate once under lock.
        if (participant.FirstOpenedAt is null || participant.IssuedForDate is null)
        {
            var transitionedFirstOpen = false;
            var (updatedOccasion, _) = await ctx.Coordinator.ExecuteOccasionWriteByTokenAsync(
                ctx.Db,
                tokenSha,
                async (txDb, lockedOccasion) =>
                {
                    if (lockedOccasion is null)
                        return new HostingCommitPlan<HostingOccasion?>(null, BumpRevision: false);

                    var lockedTokenStillExists = await txDb.HostingGuestTokens.AsNoTracking()
                        .AnyAsync(t => t.TokenSha256 == tokenSha, ct);
                    if (!lockedTokenStillExists)
                        return new HostingCommitPlan<HostingOccasion?>(null, BumpRevision: false);

                    var lockedDoc = HostingProjection.ParseDocument(lockedOccasion.Document);
                    var lockedParticipant = lockedDoc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
                    var lockedMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                    var lockedToday = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;

                    if (lockedParticipant is null
                        || !VerifyScopedToken(secret, token, lockedParticipant.Id, lockedParticipant.TokenVersion)
                        || !HostingProjection.IsLiveIncludedParticipant(lockedParticipant, lockedMembers)
                        || string.Equals(lockedOccasion.Status, "cancelled", StringComparison.Ordinal)
                        || lockedToday > lockedOccasion.SupperDate)
                    {
                        return new HostingCommitPlan<HostingOccasion?>(lockedOccasion, BumpRevision: false);
                    }

                    if (lockedParticipant.FirstOpenedAt is null || lockedParticipant.IssuedForDate is null)
                    {
                        var now = ctx.Clock.UtcNow;
                        if (lockedParticipant.FirstOpenedAt is null)
                        {
                            lockedParticipant.FirstOpenedAt = now;
                            transitionedFirstOpen = true;
                        }
                        lockedParticipant.IssuedForDate ??= lockedOccasion.SupperDate;
                        lockedOccasion.Version++;
                        lockedOccasion.UpdatedAt = now;
                        lockedOccasion.Document = HostingProjection.SerializeDocument(lockedDoc);
                        await txDb.SaveChangesAsync(ct);
                    }

                    return new HostingCommitPlan<HostingOccasion?>(lockedOccasion, BumpRevision: false);
                },
                ct);

            if (updatedOccasion is not null)
            {
                occasion = updatedOccasion;
                doc = HostingProjection.ParseDocument(occasion.Document);
                participant = doc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
                if (participant is null || !HostingProjection.IsLiveIncludedParticipant(participant, liveMembers))
                    return ExpiredGuestView("notActive");
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                    return ExpiredGuestView("cancelled", HostingProjection.DisplayTitle(doc.Title), occasion.SupperDate, HostingProjection.ResolveParticipantName(participant, liveMembers));
                if (today > occasion.SupperDate)
                    return ExpiredGuestView("supperPassed", HostingProjection.DisplayTitle(doc.Title), occasion.SupperDate, HostingProjection.ResolveParticipantName(participant, liveMembers));

                if (transitionedFirstOpen)
                {
                    await ctx.Notifier.PublishHostingAndWeekAsync(occasion.Id, occasion.SupperDate, null, occasion.Version, includeWeekUpdated: false, excludeConnectionId: null);
                }
            }
            else
            {
                return ExpiredGuestView("notActive");
            }
        }

        return await BuildActiveGuestViewAsync(occasion, doc, participant, liveMembers, ct);
    }

    public async Task<HostingGuestVoteResultDto> CastGuestVoteAsync(
        string token,
        Guid recipeId,
        HostingGuestVoteDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        var secret = ctx.RequireHearthSecret();
        if (dto.MutationId == Guid.Empty || recipeId == Guid.Empty || dto.Vote is not ("like" or "pass"))
            throw new HostingValidationException("INVALID_VOTE", "vote ('like' or 'pass'), recipeId, and mutationId are required.");

        var grantClaims = grantHeader is not null
            ? ParseAndVerifyGrant(secret, grantHeader, ctx.Clock.UtcNow)
            : null;

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "guestVote", tokenSha, grant = grantHeader ?? "", recipeId, dto.Vote });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (result, revision) = await ctx.Coordinator.ExecuteOccasionWriteByTokenAsync(
            ctx.Db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingGuestVoteResultDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingGuestVoteResultDto>(replayed, BumpRevision: false);
                }

                var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
                var (_, doc, owner, liveMembers) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                HostingParticipantDocumentItem voter;
                if (grantClaims is not null)
                {
                    voter = ResolveGrantTarget(occasion!, doc, owner, grantClaims);
                }
                else
                {
                    voter = owner;
                }

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveShortlistIds = await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct);

                if (!liveShortlistIds.Contains(recipeId))
                    throw new HostingNotFoundException("DISH_NOT_IN_SHORTLIST", "Dish is not on the live shortlist.");

                var now = ctx.Clock.UtcNow;
                voter.FirstOpenedAt ??= now;
                if (grantClaims is null)
                    voter.IssuedForDate ??= occasion.SupperDate;

                if (!doc.Votes.TryGetValue(voter.Id, out var participantVotes))
                {
                    participantVotes = new Dictionary<Guid, string>();
                    doc.Votes[voter.Id] = participantVotes;
                }
                participantVotes[recipeId] = dto.Vote;

                if (liveShortlistIds.Count > 0 && liveShortlistIds.All(participantVotes.ContainsKey) && voter.CompletedAt is null)
                {
                    voter.CompletedAt = now;
                }

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);

                var voteResult = new HostingGuestVoteResultDto(recipeId, dto.Vote, voter.CompletedAt is not null);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(voteResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingGuestVoteResultDto>(voteResult, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId: null);
        }

        return result;
    }

    public async Task<HostingGuestDietaryResultDto> UpdateGuestDietaryRestrictionsAsync(
        string token,
        UpdateHostingDietaryRestrictionsDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        var secret = ctx.RequireHearthSecret();
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var normalized = HostingSharedContext.NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var grantClaims = grantHeader is not null
            ? ParseAndVerifyGrant(secret, grantHeader, ctx.Clock.UtcNow)
            : null;

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "guestDietary", tokenSha, grant = grantHeader ?? "", normalized });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (result, _) = await ctx.Coordinator.ExecuteOccasionWriteByTokenAsync(
            ctx.Db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingGuestDietaryResultDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingGuestDietaryResultDto>(replayed, BumpRevision: false);
                }

                var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
                var (_, doc, owner, _) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                HostingParticipantDocumentItem target;
                if (grantClaims is not null)
                {
                    target = ResolveGrantTarget(occasion!, doc, owner, grantClaims);
                    if (!string.Equals(occasion!.Status, "open", StringComparison.Ordinal))
                    {
                        throw new HostingConflictException(
                            "OCCASION_CHOSEN",
                            "The menu has already been set.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                    if (!string.IsNullOrWhiteSpace(target.DietaryRestrictions))
                    {
                        throw new HostingConflictException(
                            "DIETARY_ALREADY_SET",
                            "Dietary restrictions are already recorded for this guest.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                }
                else
                {
                    target = owner;
                }

                var now = ctx.Clock.UtcNow;
                target.DietaryRestrictions = normalized;
                target.DietaryRestrictionsUpdatedAt = normalized is null ? null : now;
                occasion!.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);

                var dietaryResult = new HostingGuestDietaryResultDto(normalized);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dietaryResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingGuestDietaryResultDto>(dietaryResult, BumpRevision: false);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId: null);
        }

        return result;
    }

    public async Task<HostingHandoffGrantDto> IssueHandoffGrantAsync(
        string token,
        HostingHandoffRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        if (grantHeader is not null)
            throw new HostingForbiddenException("FORBIDDEN_FOR_GRANT", "Borrowed turns cannot pass the phone.");

        var secret = ctx.RequireHearthSecret();
        if (dto.MutationId == Guid.Empty || dto.ParticipantId == Guid.Empty)
            throw new HostingValidationException("INVALID_HANDOFF", "participantId and mutationId are required.");

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "guestHandoff", tokenSha, dto.ParticipantId });

        var (grantDto, _) = await ctx.Coordinator.ExecuteOccasionWriteByTokenAsync(
            ctx.Db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    var replayed = JsonSerializer.Deserialize<HostingHandoffGrantDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingHandoffGrantDto>(replayed, BumpRevision: false);
                }

                var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
                var (_, doc, owner, _) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var target = doc.Participants.SingleOrDefault(p => p.Id == dto.ParticipantId && p.Active);
                if (target is null)
                    throw new HostingNotFoundException("TARGET_NOT_FOUND", "Target guest not found.");

                if (string.Equals(target.Kind, "household", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "HOUSEHOLD_MEMBER_NOT_ELIGIBLE",
                        "Household members cannot be selected for guest handoff.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (target.Id == owner.Id)
                {
                    throw new HostingConflictException(
                        "CANNOT_HANDOFF_TO_SELF",
                        "Cannot pass the phone to yourself.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveRecipeIdSet = (await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct)).ToHashSet();
                var liveShortlistIds = doc.Shortlist
                    .Where(s => liveRecipeIdSet.Contains(s.RecipeId))
                    .Select(s => s.RecipeId)
                    .ToList();

                if (HostingProjection.IsParticipantVoted(target, doc, liveShortlistIds))
                {
                    throw new HostingConflictException(
                        "TARGET_ALREADY_VOTED",
                        "That guest has already voted.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                doc.Votes.TryGetValue(target.Id, out var targetVotes);
                var unvotedRecipeIds = liveShortlistIds
                    .Where(rid => targetVotes is null || !targetVotes.ContainsKey(rid))
                    .ToList();

                var now = ctx.Clock.UtcNow;
                var grant = CreateHandoffGrant(secret, occasion.Id, target.Id, owner.Id, target.TokenVersion, now, out var expiresAtUtc);
                var dtoResult = new HostingHandoffGrantDto(
                    grant,
                    expiresAtUtc,
                    target.Id,
                    target.Name,
                    !string.IsNullOrWhiteSpace(target.DietaryRestrictions),
                    unvotedRecipeIds);

                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dtoResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                return new HostingCommitPlan<HostingHandoffGrantDto>(dtoResult, BumpRevision: false);
            },
            ct);

        return grantDto;
    }

    public async Task<HostingHandoffGrantDto> CreatePlusOneAsync(
        string token,
        HostingPlusOneRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        if (grantHeader is not null)
            throw new HostingForbiddenException("FORBIDDEN_FOR_GRANT", "Borrowed turns cannot add plus-ones.");

        var secret = ctx.RequireHearthSecret();
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var guestName = (dto.Name ?? "").Trim();
        var runeCount = guestName.EnumerateRunes().Count();
        if (runeCount is < 1 or > 60)
            throw new HostingValidationException("INVALID_GUEST_NAME", "Enter a name (1-60 characters)");

        var dietary = HostingSharedContext.NormalizeDietaryRestrictions(dto.DietaryRestrictions);

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "guestPlusOne", tokenSha, guestName, dietary });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (grantDto, revision) = await ctx.Coordinator.ExecuteScheduleWriteByTokenAsync(
            ctx.Db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingHandoffGrantDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingHandoffGrantDto>(replayed, BumpRevision: false);
                }

                var today = ctx.Calendar.Capture(ctx.Clock.UtcNow).Today;
                var (_, doc, owner, liveMembers) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                HostingSharedContext.EnsureUniqueActiveParticipantName(doc, liveMembers, guestName);

                var now = ctx.Clock.UtcNow;
                if (!ctx.Coordinator.PlusOneLimiter.TryCheckAllowed(occasion.Id, owner.Id, now, out var retryAfterSeconds))
                {
                    throw new HostingTooManyRequestsException(
                        "PLUS_ONE_THROTTLED",
                        "Slow down — try again in a moment",
                        retryAfterSeconds);
                }

                var plusOne = new HostingParticipantDocumentItem
                {
                    Id = Guid.NewGuid(),
                    Kind = "guest",
                    Name = guestName,
                    AddedBy = owner.Id,
                    Included = true,
                    Active = true,
                    TokenVersion = 1,
                    DietaryRestrictions = dietary,
                    DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                };
                doc.Participants.Add(plusOne);

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveRecipeIdSet = (await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct)).ToHashSet();
                var liveShortlistIds = doc.Shortlist
                    .Where(s => liveRecipeIdSet.Contains(s.RecipeId))
                    .Select(s => s.RecipeId)
                    .ToList();

                var grant = CreateHandoffGrant(secret, occasion.Id, plusOne.Id, owner.Id, plusOne.TokenVersion, now, out var expiresAtUtc);
                var dtoResult = new HostingHandoffGrantDto(
                    grant,
                    expiresAtUtc,
                    plusOne.Id,
                    plusOne.Name,
                    dietary is not null,
                    liveShortlistIds);

                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dtoResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                ctx.Coordinator.PlusOneLimiter.Record(occasion.Id, owner.Id, now);
                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingHandoffGrantDto>(dtoResult, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId: null);
        }

        return grantDto;
    }

    private async Task<HostingGuestViewDto> BuildActiveGuestViewAsync(
        HostingOccasion occasion,
        HostingDocument doc,
        HostingParticipantDocumentItem me,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        CancellationToken ct)
    {
        var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var recipes = shortlistIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await ctx.Db.Recipes.AsNoTracking()
                .Where(r => shortlistIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        var liveShortlist = doc.Shortlist
            .Where(s => recipes.ContainsKey(s.RecipeId))
            .ToList();
        var liveShortlistIds = liveShortlist.Select(s => s.RecipeId).ToList();
        var votingShortlistIds = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal)
            ? liveShortlist.Where(s => !s.AddedAfterChosen).Select(s => s.RecipeId).ToList()
            : liveShortlistIds;

        doc.Votes.TryGetValue(me.Id, out var rawMyVotes);
        var myVotes = rawMyVotes ?? new Dictionary<Guid, string>();
        var hasVoted = liveShortlistIds.Any(id => myVotes.ContainsKey(id));
        var hasCompletedOnce = me.CompletedAt is not null;

        var dateChanged = me.IssuedForDate is { } issued && issued != occasion.SupperDate;
        var summary = new HostingGuestOccasionSummaryDto(
            HostingProjection.DisplayTitle(doc.Title),
            occasion.SupperDate,
            dateChanged);
        var meDto = new HostingGuestMeDto(
            HostingProjection.ResolveParticipantName(me, liveMembers),
            me.DietaryRestrictions,
            hasVoted,
            hasCompletedOnce);

        var otherGuests = doc.Participants
            .Where(p => p.Active && p.Id != me.Id && string.Equals(p.Kind, "guest", StringComparison.Ordinal))
            .Select(p => new HostingGuestOtherGuestDto(
                p.Id,
                p.Name,
                HostingProjection.IsParticipantVoted(p, doc, votingShortlistIds)))
            .ToList();

        if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
        {
            HostingGuestMenuDto? menu = null;
            if (occasion.ScheduleEntryId is { } entryId)
            {
                var rawDishes = await ctx.Db.SupperDishes.AsNoTracking()
                    .Include(d => d.Recipe)
                    .Where(d => d.OccurrenceId == entryId)
                    .ToListAsync(ct);

                var menuDishes = SupperDishes.Order(rawDishes)
                    .Where(d => d.Recipe is { DeletedAt: null })
                    .Select(d =>
                    {
                        var recipe = d.Recipe!;
                        return new HostingGuestMenuDishDto(
                            recipe.Id,
                            d.Role,
                            recipe.Name ?? "Untitled",
                            recipe.Description,
                            $"/api/recipes/{recipe.Id}/hero",
                            RecipeMapper.GetUnscaledIngredientLines(recipe));
                    })
                    .ToList();

                if (menuDishes.Count > 0)
                {
                    var headline = menuDishes[0];
                    menu = new HostingGuestMenuDto(
                        headline.RecipeId,
                        headline.Title,
                        headline.Description,
                        headline.HeroUrl,
                        headline.IngredientLines,
                        menuDishes);
                }
            }

            return new HostingGuestViewDto(
                "menuReveal",
                null,
                summary,
                meDto,
                [],
                [],
                otherGuests,
                menu);
        }

        var dishes = liveShortlist
            .Select(s =>
            {
                var recipe = recipes[s.RecipeId];
                myVotes.TryGetValue(recipe.Id, out var myVote);
                return new HostingGuestDishDto(
                    recipe.Id,
                    recipe.Name ?? "Untitled",
                    recipe.Description,
                    $"/api/recipes/{recipe.Id}/hero",
                    RecipeMapper.GetUnscaledIngredientLines(recipe),
                    myVote);
            })
            .ToList();

        var newDishIds = me.CompletedAt is { } completedAt
            ? liveShortlist
                .Where(s => s.AddedAt > completedAt && !myVotes.ContainsKey(s.RecipeId))
                .Select(s => s.RecipeId)
                .ToList()
            : [];

        return new HostingGuestViewDto(
            "voting",
            null,
            summary,
            meDto,
            dishes,
            newDishIds,
            otherGuests,
            null);
    }

    private static HostingGuestViewDto ExpiredGuestView(
        string reason,
        string title = "",
        DateOnly supperDate = default,
        string meName = "")
    {
        return new HostingGuestViewDto(
            "expired",
            reason,
            new HostingGuestOccasionSummaryDto(title, supperDate, DateChanged: false),
            new HostingGuestMeDto(meName, DietaryRestrictions: null, HasVoted: false, HasCompletedOnce: false),
            [],
            [],
            [],
            null);
    }

    internal static string ComputeScopedToken(string secret, Guid participantId, int tokenVersion)
    {
        var ikm = Encoding.UTF8.GetBytes(secret);
        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 32, info: TokenHkdfInfo);
        var payload = Encoding.UTF8.GetBytes($"{participantId:D}:{tokenVersion}");
        var mac = HMACSHA256.HashData(key, payload);
        return "t_" + WebEncoders.Base64UrlEncode(mac);
    }

    internal static string ComputeTokenSha256(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    internal static bool VerifyScopedToken(string secret, string suppliedToken, Guid participantId, int tokenVersion)
    {
        var expected = ComputeScopedToken(secret, participantId, tokenVersion);
        var actualBytes = Encoding.UTF8.GetBytes(suppliedToken);
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        return actualBytes.Length == expectedBytes.Length
            && CryptographicOperations.FixedTimeEquals(actualBytes, expectedBytes);
    }

    private static async Task<(
        HostingOccasion Occasion,
        HostingDocument Doc,
        HostingParticipantDocumentItem Owner,
        Dictionary<Guid, FamilyMember> LiveMembers)> VerifyGuestTokenContextAsync(
        RecipeDbContext txDb,
        HostingOccasion? occasion,
        string secret,
        string token,
        string tokenSha,
        DateOnly today,
        CancellationToken ct)
    {
        var tokenRow = await txDb.HostingGuestTokens.AsNoTracking()
            .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha, ct);
        if (tokenRow is null || occasion is null)
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var owner = doc.Participants.SingleOrDefault(p =>
            p.Id == tokenRow.ParticipantId
            && VerifyScopedToken(secret, token, p.Id, p.TokenVersion));

        var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        if (owner is null || !HostingProjection.IsLiveIncludedParticipant(owner, liveMembers))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
            throw new HostingGoneException("OCCASION_CANCELLED", "The host cancelled this supper vote.");

        if (today > occasion.SupperDate)
            throw new HostingGoneException("SUPPER_PASSED", "This supper invite has ended.");

        return (occasion, doc, owner, liveMembers);
    }

    private static HostingParticipantDocumentItem ResolveGrantTarget(
        HostingOccasion occasion,
        HostingDocument doc,
        HostingParticipantDocumentItem owner,
        GrantClaims claims)
    {
        if (claims.OccasionId != occasion.Id || claims.OwnerParticipantId != owner.Id)
            throw new HostingForbiddenException("INVALID_GRANT", "Borrowed-turn grant does not match this invitation.");

        var target = doc.Participants.SingleOrDefault(p => p.Id == claims.TargetParticipantId);
        if (target is null || !target.Active || !target.Included || !string.Equals(target.Kind, "guest", StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This guest is no longer active.");

        if (target.TokenVersion != claims.TargetTokenVersion)
            throw new HostingForbiddenException("INVALID_GRANT", "Borrowed-turn grant is no longer valid.");

        return target;
    }

    public static string CreateHandoffGrant(
        string secret,
        Guid occasionId,
        Guid targetParticipantId,
        Guid ownerParticipantId,
        int targetTokenVersion,
        DateTimeOffset now,
        out DateTimeOffset expiresAtUtc)
    {
        var expiresAtUnix = (now + GrantLifetime).ToUnixTimeSeconds();
        expiresAtUtc = DateTimeOffset.FromUnixTimeSeconds(expiresAtUnix);

        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, info: GrantHkdfInfo);
        var payloadText = $"{occasionId:D}|{targetParticipantId:D}|{ownerParticipantId:D}|{targetTokenVersion}|{expiresAtUnix}";
        var payloadBytes = Encoding.UTF8.GetBytes(payloadText);
        var mac = HMACSHA256.HashData(key, payloadBytes);
        return $"h_{WebEncoders.Base64UrlEncode(payloadBytes)}.{WebEncoders.Base64UrlEncode(mac)}";
    }

    public static GrantClaims? ParseAndVerifyGrant(string secret, string suppliedGrant, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(suppliedGrant) || !suppliedGrant.StartsWith("h_", StringComparison.Ordinal))
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        var body = suppliedGrant[2..];
        var dotIndex = body.IndexOf('.');
        if (dotIndex <= 0 || dotIndex >= body.Length - 1 || body.IndexOf('.', dotIndex + 1) >= 0)
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        byte[] payloadBytes;
        byte[] suppliedMac;
        try
        {
            payloadBytes = WebEncoders.Base64UrlDecode(body[..dotIndex]);
            suppliedMac = WebEncoders.Base64UrlDecode(body[(dotIndex + 1)..]);
        }
        catch (FormatException)
        {
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");
        }

        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, info: GrantHkdfInfo);
        var expectedMac = HMACSHA256.HashData(key, payloadBytes);
        if (suppliedMac.Length != expectedMac.Length || !CryptographicOperations.FixedTimeEquals(suppliedMac, expectedMac))
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        var parts = Encoding.UTF8.GetString(payloadBytes).Split('|');
        if (parts.Length != 5
            || !Guid.TryParse(parts[0], out var occasionId)
            || !Guid.TryParse(parts[1], out var targetId)
            || !Guid.TryParse(parts[2], out var ownerId)
            || !int.TryParse(parts[3], out var targetTokenVersion)
            || !long.TryParse(parts[4], out var expiresAtUnix))
        {
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");
        }

        if (now.ToUnixTimeSeconds() >= expiresAtUnix)
            throw new HostingForbiddenException("GRANT_EXPIRED", "Borrowed-turn grant has expired.");

        return new GrantClaims(occasionId, targetId, ownerId, targetTokenVersion, expiresAtUnix);
    }

}
