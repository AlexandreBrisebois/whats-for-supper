using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Hosting;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class HostingVotingServiceTests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");
    private static readonly DateOnly SupperDate = new(2026, 10, 10);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    // -------------------------------------------------------------------------
    // Pure unit tests for HostingVotingMapper
    // -------------------------------------------------------------------------

    [Theory]
    [InlineData(true, false, false, "like")]
    [InlineData(false, true, false, "like")]
    [InlineData(false, false, true, "like")]
    [InlineData(false, false, false, "pass")]
    public void ValidateCastVote_AcceptsOnlyValidInput_ThrowsOnInvalid(
        bool emptyMutation,
        bool emptyParticipant,
        bool emptyRecipe,
        string vote)
    {
        var dto = new CastHostingHouseholdVoteDto(
            emptyParticipant ? Guid.Empty : Guid.NewGuid(),
            emptyRecipe ? Guid.Empty : Guid.NewGuid(),
            vote,
            emptyMutation ? Guid.Empty : Guid.NewGuid());

        if (emptyMutation || emptyParticipant || emptyRecipe)
        {
            var ex = Assert.Throws<HostingValidationException>(() => HostingVotingMapper.ValidateCastVote(dto));
            Assert.Equal("INVALID_VOTE", ex.Code);
        }
        else
        {
            HostingVotingMapper.ValidateCastVote(dto);
        }
    }

    [Fact]
    public void ValidateCastVote_RejectsUnsupportedVoteValue()
    {
        var dto = new CastHostingHouseholdVoteDto(Guid.NewGuid(), Guid.NewGuid(), "maybe", Guid.NewGuid());
        var ex = Assert.Throws<HostingValidationException>(() => HostingVotingMapper.ValidateCastVote(dto));
        Assert.Equal("INVALID_VOTE", ex.Code);
    }

    [Theory]
    [InlineData("open", false)]
    [InlineData("chosen", false)]
    [InlineData("cancelled", false)]
    [InlineData("locked", true)]
    public void ValidateChooseWinner_ValidatesExpectedStatus(string expectedStatus, bool shouldThrow)
    {
        var dto = new ChooseHostingWinnerDto(Guid.NewGuid(), expectedStatus, Guid.NewGuid());
        if (shouldThrow)
        {
            var ex = Assert.Throws<HostingValidationException>(() => HostingVotingMapper.ValidateChooseWinner(dto));
            Assert.Equal("INVALID_CHOOSE", ex.Code);
        }
        else
        {
            HostingVotingMapper.ValidateChooseWinner(dto);
        }
    }

    [Fact]
    public void ValidateChangeDishAndAddCandidate_RejectEmptyGuids()
    {
        var changeEx = Assert.Throws<HostingValidationException>(() =>
            HostingVotingMapper.ValidateChangeDish(new ChangeHostingDishDto(Guid.Empty, Guid.NewGuid())));
        Assert.Equal("INVALID_DISH_CHANGE", changeEx.Code);

        var addEx = Assert.Throws<HostingValidationException>(() =>
            HostingVotingMapper.ValidateAddCandidate(new AddHostingCandidateDto(Guid.NewGuid(), Guid.Empty)));
        Assert.Equal("INVALID_CANDIDATE", addEx.Code);
    }

    [Fact]
    public void EnsureOpenForVoting_ThrowsDistinctCodesForChosenAndCancelled()
    {
        var doc = new HostingDocument { Title = "Saturday Supper" };

        var chosen = new HostingOccasion { Id = Guid.NewGuid(), Status = "chosen" };
        var chosenEx = Assert.Throws<HostingConflictException>(() => HostingVotingMapper.EnsureOpenForVoting(chosen, doc));
        Assert.Equal("OCCASION_CHOSEN", chosenEx.Code);
        Assert.Equal("chosen", chosenEx.CurrentStatus);

        var cancelled = new HostingOccasion { Id = Guid.NewGuid(), Status = "cancelled" };
        var cancelledEx = Assert.Throws<HostingConflictException>(() => HostingVotingMapper.EnsureOpenForVoting(cancelled, doc));
        Assert.Equal("OCCASION_CANCELLED", cancelledEx.Code);
        Assert.Equal("cancelled", cancelledEx.CurrentStatus);
    }

    [Fact]
    public void FindIncludedHouseholdParticipant_FiltersGuestsExcludedAndMissingMembers()
    {
        var liveMemberId = Guid.NewGuid();
        var missingMemberId = Guid.NewGuid();
        var includedParticipantId = Guid.NewGuid();
        var excludedParticipantId = Guid.NewGuid();
        var guestParticipantId = Guid.NewGuid();
        var missingMemberParticipantId = Guid.NewGuid();

        var doc = new HostingDocument
        {
            Participants =
            [
                new HostingParticipantDocumentItem { Id = includedParticipantId, Kind = "household", FamilyMemberId = liveMemberId, Name = "Old", Included = true, Active = true },
                new HostingParticipantDocumentItem { Id = excludedParticipantId, Kind = "household", FamilyMemberId = liveMemberId, Name = "Excluded", Included = false, Active = true },
                new HostingParticipantDocumentItem { Id = guestParticipantId, Kind = "guest", Name = "Guest", Included = true, Active = true },
                new HostingParticipantDocumentItem { Id = missingMemberParticipantId, Kind = "household", FamilyMemberId = missingMemberId, Name = "Ghost", Included = true, Active = true },
            ],
        };
        var liveMembers = new Dictionary<Guid, FamilyMember>
        {
            [liveMemberId] = new FamilyMember { Id = liveMemberId, Name = "Alice" },
        };

        var found = HostingVotingMapper.FindIncludedHouseholdParticipant(doc, includedParticipantId, liveMembers);
        Assert.Equal(includedParticipantId, found.Id);

        Assert.Equal("PARTICIPANT_NOT_FOUND", Assert.Throws<HostingNotFoundException>(() =>
            HostingVotingMapper.FindIncludedHouseholdParticipant(doc, excludedParticipantId, liveMembers)).Code);
        Assert.Equal("PARTICIPANT_NOT_FOUND", Assert.Throws<HostingNotFoundException>(() =>
            HostingVotingMapper.FindIncludedHouseholdParticipant(doc, guestParticipantId, liveMembers)).Code);
        Assert.Equal("PARTICIPANT_NOT_FOUND", Assert.Throws<HostingNotFoundException>(() =>
            HostingVotingMapper.FindIncludedHouseholdParticipant(doc, missingMemberParticipantId, liveMembers)).Code);
    }

    [Fact]
    public void RecordHouseholdVote_SetsCompletedAtOnlyWhenAllLiveShortlistVoted()
    {
        var r1 = Guid.NewGuid();
        var r2 = Guid.NewGuid();
        var participant = new HostingParticipantDocumentItem { Id = Guid.NewGuid(), Kind = "household", Name = "Alice" };
        var doc = new HostingDocument();
        var liveShortlist = new[] { r1, r2 };

        HostingVotingMapper.RecordHouseholdVote(doc, participant, r1, "like", liveShortlist, FixedUtc);
        Assert.Null(participant.CompletedAt);
        Assert.Equal("like", doc.Votes[participant.Id][r1]);

        var secondTime = FixedUtc.AddMinutes(5);
        HostingVotingMapper.RecordHouseholdVote(doc, participant, r2, "pass", liveShortlist, secondTime);
        Assert.Equal(secondTime, participant.CompletedAt);

        var thirdTime = FixedUtc.AddMinutes(10);
        HostingVotingMapper.RecordHouseholdVote(doc, participant, r1, "pass", liveShortlist, thirdTime);
        Assert.Equal(secondTime, participant.CompletedAt);
        Assert.Equal("pass", doc.Votes[participant.Id][r1]);
    }

    [Fact]
    public void RemoveCandidateFromDocument_RemovesShortlistAndParticipantVotes()
    {
        var r1 = Guid.NewGuid();
        var r2 = Guid.NewGuid();
        var p1 = Guid.NewGuid();
        var doc = new HostingDocument
        {
            Shortlist =
            [
                new HostingShortlistDocumentItem { RecipeId = r1, AddedAt = FixedUtc },
                new HostingShortlistDocumentItem { RecipeId = r2, AddedAt = FixedUtc },
            ],
            Votes = new Dictionary<Guid, Dictionary<Guid, string>>
            {
                [p1] = new Dictionary<Guid, string> { [r1] = "like", [r2] = "pass" },
            },
        };

        HostingVotingMapper.RemoveCandidateFromDocument(doc, r1);

        Assert.Single(doc.Shortlist);
        Assert.Equal(r2, doc.Shortlist[0].RecipeId);
        Assert.False(doc.Votes[p1].ContainsKey(r1));
        Assert.Equal("pass", doc.Votes[p1][r2]);

        var ex = Assert.Throws<HostingNotFoundException>(() => HostingVotingMapper.RemoveCandidateFromDocument(doc, r1));
        Assert.Equal("CANDIDATE_NOT_FOUND", ex.Code);
    }

    // -------------------------------------------------------------------------
    // Integration tests for HostingVotingService
    // -------------------------------------------------------------------------

    [Fact]
    public async Task AddAndRemoveCandidate_HandlesShortlistLifecycleAndChosenProtection()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateAsync(clock);

        var (occasionId, memberId, _, r1, r2, r3) = await SeedHostingScenarioAsync(factory);

        using var scope = factory.Services.CreateScope();
        var voting = CreateVotingService(scope.ServiceProvider);
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        // Add r3 to open occasion
        var addMutation = Guid.NewGuid();
        var afterAdd = await voting.AddCandidateAsync(
            occasionId,
            new AddHostingCandidateDto(r3, addMutation),
            memberId);
        Assert.Equal(3, afterAdd.Shortlist.Count);
        Assert.Contains(afterAdd.Shortlist, s => s.RecipeId == r3);

        // Idempotent replay returns same result without error
        var replayedAdd = await voting.AddCandidateAsync(
            occasionId,
            new AddHostingCandidateDto(r3, addMutation),
            memberId);
        Assert.Equal(afterAdd.Version, replayedAdd.Version);

        // Different payload with same mutationId -> MUTATION_CONFLICT
        var conflictEx = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.AddCandidateAsync(occasionId, new AddHostingCandidateDto(r2, addMutation), memberId));
        Assert.Equal("MUTATION_CONFLICT", conflictEx.Code);

        // Remove r3 with null mutationId
        var afterRemove = await voting.RemoveCandidateAsync(occasionId, r3, mutationId: null, memberId);
        Assert.Equal(2, afterRemove.Shortlist.Count);
        Assert.DoesNotContain(afterRemove.Shortlist, s => s.RecipeId == r3);

        // Choose r1 as winner
        await voting.ChooseWinnerAsync(
            occasionId,
            new ChooseHostingWinnerDto(r1, "open", Guid.NewGuid()),
            memberId);

        // Removing the active chosen dish (r1) is blocked
        var lockedEx = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.RemoveCandidateAsync(occasionId, r1, Guid.NewGuid(), memberId));
        Assert.Equal("OCCASION_LOCKED", lockedEx.Code);

        // Removing non-chosen r2 while chosen is allowed
        var afterRemoveR2 = await voting.RemoveCandidateAsync(occasionId, r2, Guid.NewGuid(), memberId);
        Assert.Single(afterRemoveR2.Shortlist);

        // Adding r3 while chosen marks AddedAfterChosen = true in document
        await voting.AddCandidateAsync(occasionId, new AddHostingCandidateDto(r3, Guid.NewGuid()), memberId);
        var occasion = await db.HostingOccasions.AsNoTracking().SingleAsync(o => o.Id == occasionId);
        var doc = HostingProjection.ParseDocument(occasion.Document);
        Assert.True(doc.Shortlist.Single(s => s.RecipeId == r3).AddedAfterChosen);
    }

    [Fact]
    public async Task CastHouseholdVote_AndGetParticipantVotes_TracksTalliesCompletionAndGuards()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateAsync(clock);

        var (occasionId, memberId, participantId, r1, r2, _) = await SeedHostingScenarioAsync(factory);

        using var scope = factory.Services.CreateScope();
        var voting = CreateVotingService(scope.ServiceProvider);

        var vote1Mutation = Guid.NewGuid();
        var afterFirstVote = await voting.CastHouseholdVoteAsync(
            occasionId,
            new CastHostingHouseholdVoteDto(participantId, r1, "like", vote1Mutation),
            memberId);

        Assert.Equal("like", afterFirstVote.MyVotes[r1.ToString("D")]);
        Assert.Equal(1, afterFirstVote.Tally.Single(t => t.RecipeId == r1).Likes);
        Assert.Equal("notYet", afterFirstVote.Participants.Single(p => p.Id == participantId).Status);

        // Replay returns cached overview; conflicting payload throws
        var replayed = await voting.CastHouseholdVoteAsync(
            occasionId,
            new CastHostingHouseholdVoteDto(participantId, r1, "like", vote1Mutation),
            memberId);
        Assert.Equal(afterFirstVote.Version, replayed.Version);

        var conflict = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.CastHouseholdVoteAsync(
                occasionId,
                new CastHostingHouseholdVoteDto(participantId, r1, "pass", vote1Mutation),
                memberId));
        Assert.Equal("MUTATION_CONFLICT", conflict.Code);

        // Vote on r2 completes the participant's ballot
        var afterSecondVote = await voting.CastHouseholdVoteAsync(
            occasionId,
            new CastHostingHouseholdVoteDto(participantId, r2, "pass", Guid.NewGuid()),
            memberId);
        Assert.Equal("voted", afterSecondVote.Participants.Single(p => p.Id == participantId).Status);

        var votesDto = await voting.GetParticipantVotesAsync(occasionId, participantId);
        Assert.Equal("Alice", votesDto.DisplayName);
        Assert.Equal("like", votesDto.Votes[r1.ToString("D")]);
        Assert.Equal("pass", votesDto.Votes[r2.ToString("D")]);

        // Dish not on shortlist -> DISH_NOT_IN_SHORTLIST
        var missingDishEx = await Assert.ThrowsAsync<HostingNotFoundException>(() =>
            voting.CastHouseholdVoteAsync(
                occasionId,
                new CastHostingHouseholdVoteDto(participantId, Guid.NewGuid(), "like", Guid.NewGuid()),
                memberId));
        Assert.Equal("DISH_NOT_IN_SHORTLIST", missingDishEx.Code);

        // After choosing winner, further voting is blocked with OCCASION_CHOSEN
        await voting.ChooseWinnerAsync(
            occasionId,
            new ChooseHostingWinnerDto(r1, "open", Guid.NewGuid()),
            memberId);

        var closedEx = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.CastHouseholdVoteAsync(
                occasionId,
                new CastHostingHouseholdVoteDto(participantId, r2, "like", Guid.NewGuid()),
                memberId));
        Assert.Equal("OCCASION_CHOSEN", closedEx.Code);
    }

    [Fact]
    public async Task ChooseWinner_AndChangeDish_EnforcesStatusAndUpdatesHeadline()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateAsync(clock);

        var (occasionId, memberId, _, r1, r2, r3) = await SeedHostingScenarioAsync(factory);

        using var scope = factory.Services.CreateScope();
        var voting = CreateVotingService(scope.ServiceProvider);

        // ChangeDish before chosen -> STATUS_MISMATCH
        var changeBeforeChosen = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.ChangeDishAsync(occasionId, new ChangeHostingDishDto(r2, Guid.NewGuid()), memberId));
        Assert.Equal("STATUS_MISMATCH", changeBeforeChosen.Code);

        // ChooseWinner with wrong expectedStatus -> STATUS_MISMATCH
        var wrongExpected = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.ChooseWinnerAsync(occasionId, new ChooseHostingWinnerDto(r1, "chosen", Guid.NewGuid()), memberId));
        Assert.Equal("STATUS_MISMATCH", wrongExpected.Code);

        // Choose r1
        var chosenOverview = await voting.ChooseWinnerAsync(
            occasionId,
            new ChooseHostingWinnerDto(r1, "open", Guid.NewGuid()),
            memberId);
        Assert.Equal("chosen", chosenOverview.Status);
        Assert.Equal(r1, chosenOverview.ChosenRecipeId);

        // Choose again -> STATUS_MISMATCH
        var alreadyChosen = await Assert.ThrowsAsync<HostingConflictException>(() =>
            voting.ChooseWinnerAsync(occasionId, new ChooseHostingWinnerDto(r2, "open", Guid.NewGuid()), memberId));
        Assert.Equal("STATUS_MISMATCH", alreadyChosen.Code);

        // ChangeDish to r3 (not previously on shortlist) updates ChosenRecipeId and appends to shortlist
        var changedOverview = await voting.ChangeDishAsync(
            occasionId,
            new ChangeHostingDishDto(r3, Guid.NewGuid()),
            memberId);
        Assert.Equal(r3, changedOverview.ChosenRecipeId);
        Assert.Contains(changedOverview.Shortlist, s => s.RecipeId == r3);
    }

    private static HostingVotingService CreateVotingService(IServiceProvider sp) =>
        new(ActivatorUtilities.CreateInstance<HostingSharedContext>(sp, ActivatorUtilities.CreateInstance<HostingCommitNotifier>(sp)));

    private static async Task<(Guid OccasionId, Guid MemberId, Guid ParticipantId, Guid R1, Guid R2, Guid R3)>
        SeedHostingScenarioAsync(TestWebApplicationFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var memberId = Guid.NewGuid();
        var participantId = Guid.NewGuid();
        var r1 = Guid.NewGuid();
        var r2 = Guid.NewGuid();
        var r3 = Guid.NewGuid();
        var occasionId = Guid.NewGuid();

        db.FamilyMembers.Add(new FamilyMember
        {
            Id = memberId,
            Name = "Alice",
            CreatedAt = FixedUtc,
        });

        db.Recipes.AddRange(
            new Recipe { Id = r1, Name = "Pasta", CreatedAt = FixedUtc, UpdatedAt = FixedUtc },
            new Recipe { Id = r2, Name = "Tacos", CreatedAt = FixedUtc, UpdatedAt = FixedUtc },
            new Recipe { Id = r3, Name = "Curry", CreatedAt = FixedUtc, UpdatedAt = FixedUtc });

        var doc = new HostingDocument
        {
            Title = "Saturday Supper",
            Shortlist =
            [
                new HostingShortlistDocumentItem { RecipeId = r1, AddedAt = FixedUtc },
                new HostingShortlistDocumentItem { RecipeId = r2, AddedAt = FixedUtc },
            ],
            Participants =
            [
                new HostingParticipantDocumentItem
                {
                    Id = participantId,
                    Kind = "household",
                    FamilyMemberId = memberId,
                    Name = "Alice",
                    Included = true,
                    Active = true,
                },
            ],
        };

        db.HostingOccasions.Add(new HostingOccasion
        {
            Id = occasionId,
            SupperDate = SupperDate,
            Status = "open",
            Version = 1,
            Document = HostingProjection.SerializeDocument(doc),
            CreatedAt = FixedUtc,
            UpdatedAt = FixedUtc,
        });

        await db.SaveChangesAsync();
        return (occasionId, memberId, participantId, r1, r2, r3);
    }
}
