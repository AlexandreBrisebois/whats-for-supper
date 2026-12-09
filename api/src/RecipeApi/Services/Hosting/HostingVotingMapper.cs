using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

internal static class HostingVotingMapper
{
    public static void ValidateCastVote(CastHostingHouseholdVoteDto dto)
    {
        if (dto.MutationId == Guid.Empty
            || dto.ParticipantId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.Vote is not ("like" or "pass"))
        {
            throw new HostingValidationException(
                "INVALID_VOTE",
                "participantId, recipeId, vote ('like' or 'pass'), and mutationId are required.");
        }
    }

    public static void ValidateChooseWinner(ChooseHostingWinnerDto dto)
    {
        if (dto.MutationId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.ExpectedStatus is not ("open" or "chosen" or "cancelled"))
        {
            throw new HostingValidationException(
                "INVALID_CHOOSE",
                "recipeId, expectedStatus, and mutationId are required.");
        }
    }

    public static void ValidateChangeDish(ChangeHostingDishDto dto)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_DISH_CHANGE", "recipeId and mutationId are required.");
    }

    public static void ValidateAddCandidate(AddHostingCandidateDto dto)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_CANDIDATE", "recipeId and mutationId are required.");
    }

    public static HostingOccasion RequireOccasion(HostingOccasion? occasion) =>
        occasion ?? throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

    public static void EnsureShortlistMutable(HostingOccasion occasion, HostingDocument doc)
    {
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
    }

    public static void EnsureOpenForVoting(HostingOccasion occasion, HostingDocument doc)
    {
        if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal))
        {
            throw new HostingConflictException(
                string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal)
                    ? "OCCASION_CANCELLED"
                    : "OCCASION_CHOSEN",
                "Voting is closed for this occasion.",
                occasion.Status,
                occasion.Id,
                HostingProjection.DisplayTitle(doc.Title));
        }
    }

    public static void EnsureOpenForChoose(HostingOccasion occasion, HostingDocument doc, string expectedStatus)
    {
        if (!string.Equals(occasion.Status, expectedStatus, StringComparison.Ordinal)
            || !string.Equals(occasion.Status, "open", StringComparison.Ordinal))
        {
            throw new HostingConflictException(
                "STATUS_MISMATCH",
                $"Occasion is currently {occasion.Status}.",
                occasion.Status,
                occasion.Id,
                HostingProjection.DisplayTitle(doc.Title));
        }
    }

    public static void EnsureChosenForDishChange(HostingOccasion occasion, HostingDocument doc)
    {
        if (!string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
        {
            throw new HostingConflictException(
                "STATUS_MISMATCH",
                "Dish can only be changed when the occasion is chosen.",
                occasion.Status,
                occasion.Id,
                HostingProjection.DisplayTitle(doc.Title));
        }
    }

    public static HostingParticipantDocumentItem FindIncludedHouseholdParticipant(
        HostingDocument doc,
        Guid participantId,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers)
    {
        return doc.Participants.SingleOrDefault(p =>
            p.Id == participantId
            && string.Equals(p.Kind, "household", StringComparison.Ordinal)
            && HostingProjection.IsLiveIncludedParticipant(p, liveMembers))
            ?? throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Included household participant not found.");
    }

    public static HostingParticipantVotesDto BuildParticipantVotesDto(
        HostingDocument doc,
        HostingParticipantDocumentItem participant,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        IReadOnlySet<Guid> liveShortlistIds)
    {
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

    public static void RemoveCandidateFromDocument(HostingDocument doc, Guid recipeId)
    {
        var idx = doc.Shortlist.FindIndex(s => s.RecipeId == recipeId);
        if (idx < 0)
            throw new HostingNotFoundException("CANDIDATE_NOT_FOUND", "Dish is not on the shortlist.");

        doc.Shortlist.RemoveAt(idx);
        foreach (var participantVotes in doc.Votes.Values)
            participantVotes.Remove(recipeId);
    }

    public static void RecordHouseholdVote(
        HostingDocument doc,
        HostingParticipantDocumentItem participant,
        Guid recipeId,
        string vote,
        IReadOnlyCollection<Guid> liveShortlistIds,
        DateTimeOffset now)
    {
        if (!doc.Votes.TryGetValue(participant.Id, out var participantVotes))
        {
            participantVotes = new Dictionary<Guid, string>();
            doc.Votes[participant.Id] = participantVotes;
        }
        participantVotes[recipeId] = vote;

        if (liveShortlistIds.Count > 0 && liveShortlistIds.All(participantVotes.ContainsKey) && participant.CompletedAt is null)
        {
            participant.CompletedAt = now;
        }
    }

    public static bool TryAddShortlistCandidate(
        HostingDocument doc,
        Guid recipeId,
        bool addedAfterChosen,
        DateTimeOffset now)
    {
        if (doc.Shortlist.Any(s => s.RecipeId == recipeId))
            return false;

        doc.Shortlist.Add(new HostingShortlistDocumentItem
        {
            RecipeId = recipeId,
            AddedAt = now,
            AddedAfterChosen = addedAfterChosen,
        });
        return true;
    }
}
