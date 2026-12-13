using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Hosting;

/// <summary>Projects one occasion into the overview the host sees.</summary>
internal static class HostingOverviewBuilder
{
    public static async Task<HostingOverviewDto> BuildAsync(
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
}
