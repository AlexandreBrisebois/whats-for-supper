using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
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
                if (await TryReplayOptionalAsync(txDb, mutationId, inputHash, ct) is { } replayed)
                {
                    replay = true;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var targetOccasion = HostingVotingMapper.RequireOccasion(occasion);
                var doc = HostingProjection.ParseDocument(targetOccasion.Document);
                HostingVotingMapper.EnsureShortlistMutable(targetOccasion, doc);

                if (string.Equals(targetOccasion.Status, "chosen", StringComparison.Ordinal))
                {
                    var activeChosenId = targetOccasion.ScheduleEntryId is { } entryId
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
                            targetOccasion.Status,
                            targetOccasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                }

                HostingVotingMapper.RemoveCandidateFromDocument(doc, recipeId);

                var now = ctx.Clock.UtcNow;
                targetOccasion.Version++;
                targetOccasion.UpdatedAt = now;
                targetOccasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, targetOccasion, activeFamilyMemberId, ct);
                if (mutationId is { } saveMid && saveMid != Guid.Empty)
                {
                    await HostingSharedContext.RecordOutcomeAsync(txDb, saveMid, targetOccasion.Id, inputHash, built, now, ct);
                }

                updatedOccasion = targetOccasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingParticipantVotesDto> GetParticipantVotesAsync(
        Guid id,
        Guid participantId,
        CancellationToken ct = default)
    {
        var occasion = HostingVotingMapper.RequireOccasion(
            await ctx.Db.HostingOccasions.AsNoTracking()
                .SingleOrDefaultAsync(h => h.Id == id, ct));

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var liveMembers = await ctx.Db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var participant = HostingVotingMapper.FindIncludedHouseholdParticipant(doc, participantId, liveMembers);
        var liveShortlistIds = await LoadLiveShortlistIdsAsync(ctx.Db, doc, ct);

        return HostingVotingMapper.BuildParticipantVotesDto(doc, participant, liveMembers, liveShortlistIds);
    }

    public async Task<HostingOverviewDto> CastHouseholdVoteAsync(
        Guid id,
        CastHostingHouseholdVoteDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        HostingVotingMapper.ValidateCastVote(dto);

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "hostVote", id, dto.ParticipantId, dto.RecipeId, dto.Vote });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                if (await HostingSharedContext.TryReplayOutcomeAsync<HostingOverviewDto>(txDb, dto.MutationId, inputHash, ct) is { } replayed)
                {
                    replay = true;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var targetOccasion = HostingVotingMapper.RequireOccasion(occasion);
                var doc = HostingProjection.ParseDocument(targetOccasion.Document);
                HostingVotingMapper.EnsureOpenForVoting(targetOccasion, doc);

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var participant = HostingVotingMapper.FindIncludedHouseholdParticipant(doc, dto.ParticipantId, liveMembers);
                var liveShortlistIds = await LoadLiveShortlistIdsAsync(txDb, doc, ct);

                if (!liveShortlistIds.Contains(dto.RecipeId))
                    throw new HostingNotFoundException("DISH_NOT_IN_SHORTLIST", "Dish is not on the live shortlist.");

                var now = ctx.Clock.UtcNow;
                HostingVotingMapper.RecordHouseholdVote(doc, participant, dto.RecipeId, dto.Vote, liveShortlistIds, now);

                targetOccasion.Version++;
                targetOccasion.UpdatedAt = now;
                targetOccasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, targetOccasion, activeFamilyMemberId, ct);
                await HostingSharedContext.RecordOutcomeAsync(txDb, dto.MutationId, targetOccasion.Id, inputHash, built, now, ct);

                updatedOccasion = targetOccasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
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
        HostingVotingMapper.ValidateChooseWinner(dto);

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "choose", id, dto.RecipeId, dto.ExpectedStatus });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                if (await HostingSharedContext.TryReplayOutcomeAsync<HostingOverviewDto>(txDb, dto.MutationId, inputHash, ct) is { } replayed)
                {
                    replay = true;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var targetOccasion = HostingVotingMapper.RequireOccasion(occasion);
                var doc = HostingProjection.ParseDocument(targetOccasion.Document);
                HostingVotingMapper.EnsureOpenForChoose(targetOccasion, doc, dto.ExpectedStatus);

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = targetOccasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                {
                    entry = new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = targetOccasion.SupperDate,
                        MealSlot = 0,
                        Status = CalendarEventStatus.Planned,
                    };
                    txDb.CalendarEvents.Add(entry);
                    targetOccasion.ScheduleEntryId = entry.Id;
                }

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = ctx.Clock.UtcNow;
                targetOccasion.Status = "chosen";
                targetOccasion.Version++;
                targetOccasion.UpdatedAt = now;

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, targetOccasion.SupperDate, now, ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, targetOccasion, activeFamilyMemberId, ct);
                await HostingSharedContext.RecordOutcomeAsync(txDb, dto.MutationId, targetOccasion.Id, inputHash, built, now, ct);

                updatedOccasion = targetOccasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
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
        HostingVotingMapper.ValidateChangeDish(dto);

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "changeDish", id, dto.RecipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                if (await HostingSharedContext.TryReplayOutcomeAsync<HostingOverviewDto>(txDb, dto.MutationId, inputHash, ct) is { } replayed)
                {
                    replay = true;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var targetOccasion = HostingVotingMapper.RequireOccasion(occasion);
                var doc = HostingProjection.ParseDocument(targetOccasion.Document);
                HostingVotingMapper.EnsureChosenForDishChange(targetOccasion, doc);

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = targetOccasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                    throw new HostingNotFoundException("SCHEDULE_ENTRY_NOT_FOUND", "Hosting schedule entry not found.");

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = ctx.Clock.UtcNow;
                if (HostingVotingMapper.TryAddShortlistCandidate(doc, recipe.Id, addedAfterChosen: true, now))
                {
                    targetOccasion.Document = HostingProjection.SerializeDocument(doc);
                }
                targetOccasion.Version++;
                targetOccasion.UpdatedAt = now;
                await txDb.SaveChangesAsync(ct);

                await ctx.ProjectionInvalidation.EnlistWeeksAsync([DeploymentCalendar.Monday(targetOccasion.SupperDate)], ct);

                var built = await HostingOverviewBuilder.BuildAsync(txDb, targetOccasion, activeFamilyMemberId, ct);
                await HostingSharedContext.RecordOutcomeAsync(txDb, dto.MutationId, targetOccasion.Id, inputHash, built, now, ct);

                updatedOccasion = targetOccasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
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
        HostingVotingMapper.ValidateAddCandidate(dto);

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "addCandidate", id, dto.RecipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
            ctx.Db,
            id,
            async (txDb, occasion) =>
            {
                if (await HostingSharedContext.TryReplayOutcomeAsync<HostingOverviewDto>(txDb, dto.MutationId, inputHash, ct) is { } replayed)
                {
                    replay = true;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var targetOccasion = HostingVotingMapper.RequireOccasion(occasion);
                var doc = HostingProjection.ParseDocument(targetOccasion.Document);
                HostingVotingMapper.EnsureShortlistMutable(targetOccasion, doc);

                var recipeExists = await txDb.Recipes.AsNoTracking()
                    .AnyAsync(r => r.Id == dto.RecipeId, ct);
                if (!recipeExists)
                    throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var now = ctx.Clock.UtcNow;
                var addedAfterChosen = string.Equals(targetOccasion.Status, "chosen", StringComparison.Ordinal);
                if (HostingVotingMapper.TryAddShortlistCandidate(doc, dto.RecipeId, addedAfterChosen, now))
                {
                    targetOccasion.Version++;
                    targetOccasion.UpdatedAt = now;
                    targetOccasion.Document = HostingProjection.SerializeDocument(doc);
                }

                var built = await HostingOverviewBuilder.BuildAsync(txDb, targetOccasion, activeFamilyMemberId, ct);
                await HostingSharedContext.RecordOutcomeAsync(txDb, dto.MutationId, targetOccasion.Id, inputHash, built, now, ct);

                updatedOccasion = targetOccasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await ctx.Notifier.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    private static async Task<HostingOverviewDto?> TryReplayOptionalAsync(
        RecipeDbContext txDb,
        Guid? mutationId,
        string inputHash,
        CancellationToken ct)
    {
        if (mutationId is not { } mid || mid == Guid.Empty)
            return null;

        return await HostingSharedContext.TryReplayOutcomeAsync<HostingOverviewDto>(txDb, mid, inputHash, ct);
    }

    private static async Task<HashSet<Guid>> LoadLiveShortlistIdsAsync(
        RecipeDbContext db,
        HostingDocument doc,
        CancellationToken ct)
    {
        var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        return shortlistIds.Length == 0
            ? []
            : await db.Recipes.AsNoTracking()
                .Where(r => shortlistIds.Contains(r.Id))
                .Select(r => r.Id)
                .ToHashSetAsync(ct);
    }
}
