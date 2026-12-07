using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

public sealed class HostingVotingService(HostingSharedContext ctx)
{
    public async Task<HostingOverviewDto> RemoveCandidateAsync(
        Guid id,
        Guid recipeId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var inputHash = HostingSharedContext.ComputeHash(new { kind = "removeCandidate", id, recipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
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
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal)
                    && !string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_LOCKED",
                        "Dishes for this occasion are locked.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    var activeChosenId = occasion.ScheduleEntryId is { } entryId
                        ? await txDb.SupperDishes.AsNoTracking()
                            .Where(d => d.OccurrenceId == entryId)
                            .OrderBy(d => d.Position)
                            .ThenBy(d => d.RecipeId)
                            .Select(d => (Guid?)d.RecipeId)
                            .FirstOrDefaultAsync(ct)
                        : null;
                    if (activeChosenId == recipeId)
                    {
                        throw new HostingConflictException(
                            "OCCASION_LOCKED",
                            "The active chosen dish cannot be removed. Change the dish first.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                }

                var idx = doc.Shortlist.FindIndex(s => s.RecipeId == recipeId);
                if (idx < 0)
                    throw new HostingNotFoundException("CANDIDATE_NOT_FOUND", "Dish is not on the shortlist.");

                doc.Shortlist.RemoveAt(idx);
                foreach (var participantVotes in doc.Votes.Values)
                    participantVotes.Remove(recipeId);

                var now = ctx.Clock.UtcNow;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
                    await txDb.SaveChangesAsync(ct);
                }

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingParticipantVotesDto> GetParticipantVotesAsync(
        Guid id,
        Guid participantId,
        CancellationToken ct = default)
    {
        var occasion = await ctx.Db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var liveMembers = await ctx.Db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var participant = doc.Participants.SingleOrDefault(p =>
            p.Id == participantId
            && string.Equals(p.Kind, "household", StringComparison.Ordinal)
            && HostingProjection.IsLiveIncludedParticipant(p, liveMembers));
        if (participant is null)
            throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Included household participant not found.");

        var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var liveShortlistIds = shortlistIds.Length == 0
            ? new HashSet<Guid>()
            : await ctx.Db.Recipes.AsNoTracking()
                .Where(r => shortlistIds.Contains(r.Id))
                .Select(r => r.Id)
                .ToHashSetAsync(ct);

        var votes = new Dictionary<string, string>();
        if (doc.Votes.TryGetValue(participant.Id, out var rawVotes))
        {
            foreach (var rid in doc.Shortlist.Select(s => s.RecipeId).Where(liveShortlistIds.Contains))
            {
                if (rawVotes.TryGetValue(rid, out var v))
                    votes[rid.ToString("D")] = v;
            }
        }

        return new HostingParticipantVotesDto(
            participant.Id,
            HostingProjection.ResolveParticipantName(participant, liveMembers),
            votes);
    }

    public async Task<HostingOverviewDto> CastHouseholdVoteAsync(
        Guid id,
        CastHostingHouseholdVoteDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty
            || dto.ParticipantId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.Vote is not ("like" or "pass"))
        {
            throw new HostingValidationException("INVALID_VOTE", "participantId, recipeId, vote ('like' or 'pass'), and mutationId are required.");
        }

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "hostVote", id, dto.ParticipantId, dto.RecipeId, dto.Vote });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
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
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal) ? "OCCASION_CANCELLED" : "OCCASION_CHOSEN",
                        "Voting is closed for this occasion.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var participant = doc.Participants.SingleOrDefault(p =>
                    p.Id == dto.ParticipantId
                    && string.Equals(p.Kind, "household", StringComparison.Ordinal)
                    && HostingProjection.IsLiveIncludedParticipant(p, liveMembers));
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Included household participant not found.");

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveShortlistIds = shortlistIds.Count == 0
                    ? []
                    : await txDb.Recipes.AsNoTracking()
                        .Where(r => shortlistIds.Contains(r.Id))
                        .Select(r => r.Id)
                        .ToListAsync(ct);

                if (!liveShortlistIds.Contains(dto.RecipeId))
                    throw new HostingNotFoundException("DISH_NOT_IN_SHORTLIST", "Dish is not on the live shortlist.");

                var now = ctx.Clock.UtcNow;
                if (!doc.Votes.TryGetValue(participant.Id, out var participantVotes))
                {
                    participantVotes = new Dictionary<Guid, string>();
                    doc.Votes[participant.Id] = participantVotes;
                }
                participantVotes[dto.RecipeId] = dto.Vote;

                if (liveShortlistIds.Count > 0 && liveShortlistIds.All(participantVotes.ContainsKey) && participant.CompletedAt is null)
                {
                    participant.CompletedAt = now;
                }

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> ChooseWinnerAsync(
        Guid id,
        ChooseHostingWinnerDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.ExpectedStatus is not ("open" or "chosen" or "cancelled"))
        {
            throw new HostingValidationException("INVALID_CHOOSE", "recipeId, expectedStatus, and mutationId are required.");
        }

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "choose", id, dto.RecipeId, dto.ExpectedStatus });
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
                if (!string.Equals(occasion.Status, dto.ExpectedStatus, StringComparison.Ordinal)
                    || !string.Equals(occasion.Status, "open", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "STATUS_MISMATCH",
                        $"Occasion is currently {occasion.Status}.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = occasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                {
                    entry = new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = occasion.SupperDate,
                        MealSlot = 0,
                        Status = CalendarEventStatus.Planned,
                    };
                    txDb.CalendarEvents.Add(entry);
                    occasion.ScheduleEntryId = entry.Id;
                }

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = ctx.Clock.UtcNow;
                occasion.Status = "chosen";
                occasion.Version++;
                occasion.UpdatedAt = now;

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> ChangeDishAsync(
        Guid id,
        ChangeHostingDishDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_DISH_CHANGE", "recipeId and mutationId are required.");

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "changeDish", id, dto.RecipeId });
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
                if (!string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "STATUS_MISMATCH",
                        "Dish can only be changed when the occasion is chosen.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = occasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                    throw new HostingNotFoundException("SCHEDULE_ENTRY_NOT_FOUND", "Hosting schedule entry not found.");

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = ctx.Clock.UtcNow;
                if (doc.Shortlist.All(s => s.RecipeId != recipe.Id))
                {
                    doc.Shortlist.Add(new HostingShortlistDocumentItem
                    {
                        RecipeId = recipe.Id,
                        AddedAt = now,
                        AddedAfterChosen = true,
                    });
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                }
                occasion.Version++;
                occasion.UpdatedAt = now;
                await txDb.SaveChangesAsync(ct);

                await ctx.ProjectionInvalidation.EnlistWeeksAsync([DeploymentCalendar.Monday(occasion.SupperDate)], ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> AddCandidateAsync(
        Guid id,
        AddHostingCandidateDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_CANDIDATE", "recipeId and mutationId are required.");

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "addCandidate", id, dto.RecipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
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
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal)
                    && !string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_LOCKED",
                        "Dishes for this occasion are locked.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipeExists = await txDb.Recipes.AsNoTracking()
                    .AnyAsync(r => r.Id == dto.RecipeId, ct);
                if (!recipeExists)
                    throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var now = ctx.Clock.UtcNow;
                if (doc.Shortlist.All(s => s.RecipeId != dto.RecipeId))
                {
                    doc.Shortlist.Add(new HostingShortlistDocumentItem
                    {
                        RecipeId = dto.RecipeId,
                        AddedAt = now,
                        AddedAfterChosen = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal),
                    });
                    occasion.Version++;
                    occasion.UpdatedAt = now;
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                }

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

}
