using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Hosting;

public sealed class HostingSharedContext(
    RecipeDbContext db,
    HostingWriteCoordinator coordinator,
    IClock clock,
    DeploymentCalendar calendar,
    IConfiguration configuration,
    IScheduleEventPublisher publisher,
    ScheduleReadService scheduleRead,
    SupperProjectionInvalidation projectionInvalidation,
    ILogger<HostingService> logger,
    GroceryRecomputeService? groceryRecomputeService = null)
{
    public RecipeDbContext Db => db;
    public HostingWriteCoordinator Coordinator => coordinator;
    public IClock Clock => clock;
    public DeploymentCalendar Calendar => calendar;
    public IConfiguration Configuration => configuration;
    public IScheduleEventPublisher Publisher => publisher;
    public ScheduleReadService ScheduleReadService => scheduleRead;
    public SupperProjectionInvalidation ProjectionInvalidation => projectionInvalidation;
    public ILogger<HostingService> Logger => logger;
    public GroceryRecomputeService? GroceryRecomputeService => groceryRecomputeService;

    public async Task<HostingOverviewDto> BuildOverviewAsync(
        RecipeDbContext queryDb,
        HostingOccasion occasion,
        Guid? activeFamilyMemberId,
        CancellationToken ct)
    {
        var doc = HostingProjection.ParseDocument(occasion.Document);
        var shortlistRecipeIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var recipes = shortlistRecipeIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await queryDb.Recipes.AsNoTracking()
                .Where(r => shortlistRecipeIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        var liveMembers = await queryDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);

        var liveShortlist = doc.Shortlist
            .Where(s => recipes.ContainsKey(s.RecipeId))
            .ToList();
        var liveShortlistIds = liveShortlist.Select(s => s.RecipeId).ToList();
        var votingShortlistIds = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal)
            ? liveShortlist.Where(s => !s.AddedAfterChosen).Select(s => s.RecipeId).ToList()
            : liveShortlistIds;

        var activeParticipants = doc.Participants
            .Where(p => p.Active && (string.Equals(p.Kind, "guest", StringComparison.Ordinal) || (p.FamilyMemberId is { } mid && liveMembers.ContainsKey(mid))))
            .ToList();
        var activeIncluded = activeParticipants.Where(p => p.Included).ToList();
        var activeIncludedIds = activeIncluded.Select(p => p.Id).ToHashSet();

        var participantById = doc.Participants.ToDictionary(p => p.Id);

        var shortlistDtos = new List<HostingShortlistItemDto>(liveShortlist.Count);
        var tallyInputs = new List<(int Index, HostingTallyItemDto Item)>(liveShortlist.Count);
        for (var i = 0; i < liveShortlist.Count; i++)
        {
            var recipe = recipes[liveShortlist[i].RecipeId];
            var likes = 0;
            var passes = 0;
            foreach (var pid in activeIncludedIds)
            {
                if (doc.Votes.TryGetValue(pid, out var pVotes) && pVotes.TryGetValue(recipe.Id, out var vote))
                {
                    if (string.Equals(vote, "like", StringComparison.Ordinal)) likes++;
                    else if (string.Equals(vote, "pass", StringComparison.Ordinal)) passes++;
                }
            }

            shortlistDtos.Add(new HostingShortlistItemDto(
                recipe.Id,
                recipe.Name ?? "Untitled",
                recipe.Description,
                $"/api/recipes/{recipe.Id}/hero",
                RecipeMapper.GetUnscaledIngredientLines(recipe),
                likes + passes));

            tallyInputs.Add((i, new HostingTallyItemDto(recipe.Id, recipe.Name ?? "Untitled", likes, passes)));
        }

        var tallyDtos = tallyInputs
            .OrderByDescending(x => x.Item.Likes)
            .ThenBy(x => x.Index)
            .Select(x => x.Item)
            .ToList();

        var myVotes = new Dictionary<string, string>();
        if (activeFamilyMemberId is { } memberId)
        {
            var activeMemberParticipant = activeIncluded.FirstOrDefault(p =>
                string.Equals(p.Kind, "household", StringComparison.Ordinal) && p.FamilyMemberId == memberId);
            if (activeMemberParticipant is not null && doc.Votes.TryGetValue(activeMemberParticipant.Id, out var memberVotes))
            {
                foreach (var rid in liveShortlistIds)
                {
                    if (memberVotes.TryGetValue(rid, out var v))
                        myVotes[rid.ToString("D")] = v;
                }
            }
        }

        var participantDtos = activeParticipants
            .Select(p =>
            {
                string? addedByName = null;
                if (p.AddedBy is { } ownerId && participantById.TryGetValue(ownerId, out var owner))
                    addedByName = HostingProjection.ResolveParticipantName(owner, liveMembers);

                return new HostingParticipantDto(
                    p.Id,
                    p.Kind,
                    p.FamilyMemberId,
                    HostingProjection.ResolveParticipantName(p, liveMembers),
                    HostingProjection.ParticipantStatus(p, doc, votingShortlistIds),
                    addedByName,
                    p.Included,
                    p.DietaryRestrictions,
                    DietaryRestrictionsFrom: null);
            })
            .ToList();

        var headcount = Math.Max(1, activeIncluded.Count);
        var serving = await queryDb.SupperServings.AsNoTracking()
            .SingleOrDefaultAsync(s => s.Date == occasion.SupperDate, ct);
        var portions = serving?.OverrideServings ?? serving?.InheritedServings ?? headcount;

        Guid? chosenRecipeId = null;
        if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal) && occasion.ScheduleEntryId is { } entryId)
        {
            chosenRecipeId = await queryDb.SupperDishes.AsNoTracking()
                .Where(d => d.OccurrenceId == entryId)
                .OrderBy(d => d.Position)
                .ThenBy(d => d.RecipeId)
                .Select(d => (Guid?)d.RecipeId)
                .FirstOrDefaultAsync(ct);
        }

        return new HostingOverviewDto(
            occasion.Id,
            occasion.Status,
            occasion.Version,
            HostingProjection.DisplayTitle(doc.Title),
            occasion.SupperDate,
            liveShortlist.Count >= 2,
            shortlistDtos,
            tallyDtos,
            myVotes,
            participantDtos,
            headcount,
            portions,
            chosenRecipeId);
    }

    public async Task PublishHostingAndWeekAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        bool includeWeekUpdated,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        if (includeWeekUpdated)
        {
            await PublishWeekUpdatedBestEffortAsync(weekStart, excludeConnectionId);
        }
    }

    public async Task PublishHostingAndWeeksAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        IEnumerable<DateOnly> affectedMondays,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        foreach (var monday in affectedMondays.Distinct().Order())
        {
            await PublishWeekUpdatedBestEffortAsync(monday, excludeConnectionId);
        }
    }

    public async Task PublishWeekUpdatedBestEffortAsync(DateOnly weekStart, string? excludeConnectionId)
    {
        try
        {
            var currentMonday = calendar.Capture(clock.UtcNow).CurrentWeekStartDate;
            var weekOffset = (weekStart.DayNumber - currentMonday.DayNumber) / 7;
            var schedule = await scheduleRead.GetScheduleAsync(weekOffset);
            await publisher.PublishWeekUpdatedWithoutVotingRefreshAsync(schedule, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast week_updated for {WeekStart}", weekStart);
        }
    }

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

    public async Task RefreshGroceriesBestEffortAsync(DateOnly monday)
    {
        if (groceryRecomputeService is null) return;
        try
        {
            await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, calendar.Capture(clock.UtcNow));
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to refresh groceries for {Week}", monday);
        }
    }

    public static string ComputeHash(object input) =>
        Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(input, HostingProjection.DocumentJsonOptions)));
}
