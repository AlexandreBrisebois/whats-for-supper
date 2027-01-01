using Microsoft.EntityFrameworkCore;
using RecipeApi.Models;
using RecipeApi.Services;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using RecipeApi.Dto;
using Moq;

namespace RecipeApi.Tests.Services;


public class ScheduleServiceTests : ScheduleServiceTestBase
{
    public static IEnumerable<object[]> CoverageCases() =>
        from required in Enumerable.Range(0, 8)
        from candidates in Enumerable.Range(0, 10)
        select new object[] { required, candidates };

    [Theory]
    [MemberData(nameof(CoverageCases))]
    public async Task SmartDefaults_BoundedDistinctCoverage(int required, int candidates)
    {
        var monday = new DateOnly(2026, 10, 19);
        var selected = new Recipe { Id = Guid.NewGuid(), Name = "Selected consensus" };
        var recipes = Enumerable.Range(0, candidates).Select(i => new Recipe
        { Id = Guid.NewGuid(), Name = $"Candidate {i}" }).ToArray();
        _db.Recipes.AddRange(recipes.Append(selected));
        foreach (var recipe in recipes.Append(selected))
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        var occupied = Enumerable.Range(0, 7 - required).ToHashSet();
        foreach (var day in occupied)
        {
            var eventId = Guid.NewGuid();
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = eventId,
                Date = monday.AddDays(day),
                Status = day == 0 ? CalendarEventStatus.Planned : CalendarEventStatus.Skipped,
                NonCookingKind = day == 0 ? null : "eating_out",
                Dishes = day == 0 ? [new SupperDish { OccurrenceId = eventId, RecipeId = selected.Id, Role = "main", Position = 0 }] : []
            });
        }
        if (required == 7) _db.RecipeVotes.Remove(_db.RecipeVotes.Local.Single(v => v.RecipeId == selected.Id));
        await _db.SaveChangesAsync();

        var defaults = await _service.Read.GetSmartDefaultsAsync(1);

        Assert.Equal(candidates, defaults.ConsensusRecipesCount);
        Assert.Equal(Math.Min(required, candidates), defaults.PreSelectedRecipes.Count);
        Assert.Equal(required - Math.Min(required, candidates), defaults.OpenSlots.Count);
        Assert.Equal(defaults.PreSelectedRecipes.Count,
            defaults.PreSelectedRecipes.Select(x => x.RecipeId).Distinct().Count());
        Assert.All(defaults.PreSelectedRecipes, x =>
        {
            Assert.InRange(x.DayIndex, 0, 6);
            Assert.DoesNotContain(x.DayIndex, occupied);
            Assert.NotEqual(selected.Id, x.RecipeId);
        });
        Assert.Equal(required, defaults.PreSelectedRecipes.Select(x => x.DayIndex)
            .Concat(defaults.OpenSlots.Select(x => x.DayIndex)).Distinct().Count());
        Assert.Equal(occupied.Count, _db.CalendarEvents.Count());
    }

    [Fact]
    public async Task SmartDefaults_ExcludesSelectedIdentityFromPlacementAndCandidateCount()
    {
        var monday = new DateOnly(2026, 10, 19);
        var selected = new Recipe { Id = Guid.NewGuid(), Name = "Already saved" };
        var candidate = new Recipe { Id = Guid.NewGuid(), Name = "New candidate" };
        _db.Recipes.AddRange(selected, candidate);
        foreach (var recipe in new[] { selected, candidate })
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        var selectedEventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = selectedEventId,
            Date = monday,
            Status = CalendarEventStatus.Planned,
            Dishes = [new SupperDish { OccurrenceId = selectedEventId, RecipeId = selected.Id, Role = "main", Position = 0 }]
        });
        await _db.SaveChangesAsync();

        var defaults = await _service.Read.GetSmartDefaultsAsync(1);

        Assert.Equal(monday, defaults.WeekStartDate);
        Assert.Equal(1, defaults.ConsensusRecipesCount);
        var placement = Assert.Single(defaults.PreSelectedRecipes);
        Assert.Equal(candidate.Id, placement.RecipeId);
        Assert.Equal(1, placement.DayIndex);
        Assert.Equal(5, defaults.OpenSlots.Count);
    }

    [Fact]
    public async Task SmartDefaults_FourOtherPlansLeaveExactlyThreePlacementsInRequestedWeek()
    {
        var monday = new DateOnly(2026, 10, 19);
        for (var i = 0; i < 4; i++)
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "eating_out"
            });
        for (var i = 0; i < 3; i++)
        {
            var recipe = new Recipe { Id = Guid.NewGuid(), Name = $"Candidate {i}" };
            _db.Recipes.Add(recipe);
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        }
        await _db.SaveChangesAsync();

        var defaults = await _service.Read.GetSmartDefaultsAsync(1);

        Assert.Equal(monday, defaults.WeekStartDate);
        Assert.Equal(3, defaults.ConsensusRecipesCount);
        Assert.Equal(new[] { 4, 5, 6 }, defaults.PreSelectedRecipes.Select(x => x.DayIndex));
        Assert.Empty(defaults.OpenSlots);
        Assert.Equal(4, _db.CalendarEvents.Count());
    }

    [Fact]
    public async Task SmartDefaults_TiedNeverCookedConsensusPlacesByAscendingRecipeIdWithMoreCandidatesThanSlots()
    {
        var monday = new DateOnly(2026, 10, 19);
        for (var i = 0; i < 4; i++)
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "eating_out"
            });
        var recipes = Enumerable.Range(1, 5).Reverse().Select(i => new Recipe
        { Id = new Guid(i, 0, 0, new byte[8]), Name = $"Tied {i}", LastCookedDate = null }).ToArray();
        foreach (var recipe in recipes)
        {
            _db.Recipes.Add(recipe);
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
            await _db.SaveChangesAsync();
        }

        var first = await _service.Read.GetSmartDefaultsAsync(1);
        var second = await _service.Read.GetSmartDefaultsAsync(1);

        var expected = recipes.Select(r => r.Id).OrderBy(id => id).Take(3).ToArray();
        Assert.Equal(5, first.ConsensusRecipesCount);
        Assert.Equal(expected, first.PreSelectedRecipes.Select(x => x.RecipeId));
        Assert.Equal(new[] { 4, 5, 6 }, first.PreSelectedRecipes.Select(x => x.DayIndex));
        Assert.Equal(first.PreSelectedRecipes.Select(x => (x.RecipeId, x.DayIndex)),
            second.PreSelectedRecipes.Select(x => (x.RecipeId, x.DayIndex)));
    }

    [Fact]
    public async Task SmartDefaults_FourMembersStillRequireThreeLikes()
    {
        var others = Enumerable.Range(0, 3).Select(i => new FamilyMember
        { Id = Guid.NewGuid(), Name = $"Member {i}" }).ToArray();
        _db.FamilyMembers.AddRange(others);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Not yet consensus" };
        _db.Recipes.Add(recipe);
        _db.RecipeVotes.AddRange(
            new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like },
            new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = others[0].Id, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        var defaults = await _service.Read.GetSmartDefaultsAsync(1);

        Assert.Equal(4, defaults.FamilySize);
        Assert.Equal(3, defaults.ConsensusThreshold);
        Assert.Equal(0, defaults.ConsensusRecipesCount);
        Assert.Empty(defaults.PreSelectedRecipes);
    }

    [Fact]
    public async Task SmartDefaults_MidWeekSkipsPastDatesForPlacementsAndOpenSlots()
    {
        var clock = (RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock)_scope.ServiceProvider.GetRequiredService<IClock>();
        clock.UtcNow = new(2026, 10, 14, 12, 0, 0, TimeSpan.Zero);
        var monday = new DateOnly(2026, 10, 12);

        var recipes = Enumerable.Range(0, 2).Select(i => new Recipe
        { Id = Guid.NewGuid(), Name = $"Mid-week candidate {i}" }).ToArray();
        _db.Recipes.AddRange(recipes);
        foreach (var recipe in recipes)
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = VoteType.Like
            });
        await _db.SaveChangesAsync();

        var defaults = await _service.Read.GetSmartDefaultsAsync(0);

        Assert.Equal(monday, defaults.WeekStartDate);
        Assert.Equal(new[] { 2, 3 }, defaults.PreSelectedRecipes.Select(x => x.DayIndex));
        Assert.Equal(new[] { 4, 5, 6 }, defaults.OpenSlots.Select(x => x.DayIndex));
        Assert.Equal(5, defaults.PreSelectedRecipes.Count + defaults.OpenSlots.Count);
        Assert.DoesNotContain(defaults.PreSelectedRecipes, x => x.DayIndex < 2);
        Assert.DoesNotContain(defaults.OpenSlots, x => x.DayIndex < 2);
    }

    [Fact]
    public async Task ReopenedClose_PreservesCookedHistoryAndOldReplayPreservesNewVotes()
    {
        ((RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock)_scope.ServiceProvider.GetRequiredService<IClock>()).UtcNow = new(2026, 10, 14, 12, 0, 0, TimeSpan.Zero);
        var monday = new DateOnly(2026, 10, 12);
        var cooked = new Recipe { Id = Guid.NewGuid(), Name = "Already cooked", LastCookedDate = new(2026, 10, 12, 0, 0, 0, TimeSpan.Zero) };
        var planned = new Recipe { Id = Guid.NewGuid(), Name = "Future meal" };
        var skipped = new Recipe { Id = Guid.NewGuid(), Name = "Legacy skipped" };
        var removed = new Recipe { Id = Guid.NewGuid(), Name = "Remove frees the slot" };
        _db.Recipes.AddRange(cooked, planned, skipped, removed);
        var cookedEventId = Guid.NewGuid();
        var plannedEventId = Guid.NewGuid();
        var skippedEventId = Guid.NewGuid();
        var removedEventId = Guid.NewGuid();
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = cookedEventId, Date = monday, Status = CalendarEventStatus.Cooked, Dishes = [new SupperDish { OccurrenceId = cookedEventId, RecipeId = cooked.Id, Role = "main", Position = 0 }] },
            new CalendarEvent { Id = plannedEventId, Date = monday.AddDays(4), Dishes = [new SupperDish { OccurrenceId = plannedEventId, RecipeId = planned.Id, Role = "main", Position = 0 }] },
            new CalendarEvent { Id = skippedEventId, Date = monday.AddDays(3), Status = CalendarEventStatus.Skipped, Dishes = [new SupperDish { OccurrenceId = skippedEventId, RecipeId = skipped.Id, Role = "main", Position = 0 }] },
            new CalendarEvent { Id = removedEventId, Date = monday.AddDays(6), Dishes = [new SupperDish { OccurrenceId = removedEventId, RecipeId = removed.Id, Role = "main", Position = 0 }] },
            new CalendarEvent { Date = monday.AddDays(5), Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" });
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        var first = (await _service.Read.GetScheduleAsync(0)).VotingRoundId;
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == cooked.Id)).Status = CalendarEventStatus.Cooked;
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == skipped.Id)).Status = CalendarEventStatus.Skipped;
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == planned.Id)).Status = CalendarEventStatus.Planned;
        await _db.SaveChangesAsync();
        await _assignment.RemoveRecipeAsync(monday.AddDays(6));
        await _voting.OpenVotingAsync(0);
        var second = (await _service.Read.GetScheduleAsync(0)).VotingRoundId;
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = cooked.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        Assert.Single(_db.RecipeVotes);
        Assert.Equal(second, (await _service.Read.GetScheduleAsync(0)).VotingRoundId);
        await _voting.LockScheduleAsync(0, votingRoundId: second);

        Assert.Equal(CalendarEventStatus.Cooked, _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == cooked.Id)).Status);
        Assert.Equal(CalendarEventStatus.Skipped, _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == skipped.Id)).Status);
        Assert.DoesNotContain(_db.CalendarEvents, x => x.Dishes.Any(d => d.RecipeId == removed.Id) || x.Date == monday.AddDays(6));
        Assert.Equal(CalendarEventStatus.Locked, _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == planned.Id)).Status);
        Assert.Equal(CalendarEventStatus.Skipped, _db.CalendarEvents.Single(x => !x.Dishes.Any()).Status);
        Assert.Equal(new DateTimeOffset(2026, 10, 12, 0, 0, 0, TimeSpan.Zero), cooked.LastCookedDate);
        Assert.True(_db.WeeklyHouseholdInterests.Single(x => x.RecipeId == cooked.Id).Selected);
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = planned.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();
        await _voting.LockScheduleAsync(0, votingRoundId: second);
        Assert.Single(_db.RecipeVotes);
    }

    [Fact]
    public async Task ReopenedClose_PreservesLegacyRecipeBackedSkipped()
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Legacy skipped" };
        _db.Recipes.Add(recipe);
        var skipped = new CalendarEvent { Date = new(2026, 10, 16), Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.Skipped };
        _db.CalendarEvents.Add(skipped);
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.Read.GetScheduleAsync(0)).VotingRoundId);
        skipped.Status = CalendarEventStatus.Skipped;
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.Read.GetScheduleAsync(0)).VotingRoundId);
        Assert.Equal(CalendarEventStatus.Skipped, skipped.Status);
        Assert.Equal(recipe.Id, skipped.HeadlineRecipeId());
    }

    [Theory]
    [InlineData(true, false, false)]
    [InlineData(false, false, false)]
    [InlineData(true, true, false)]
    [InlineData(true, false, true)]
    public async Task RemoveCooked_RecalculatesFromRemainingEventsBeforePublication(bool earlierExists, bool removeEarlier, bool publicationFails)
    {
        var earlier = new DateOnly(2026, 10, 5);
        var latest = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Correct history", LastCookedDate = new(2026, 10, 12, 0, 0, 0, TimeSpan.Zero) };
        _db.Recipes.Add(recipe);
        if (earlierExists) _db.CalendarEvents.Add(new CalendarEvent { Date = earlier, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.Cooked });
        _db.CalendarEvents.Add(new CalendarEvent { Date = latest, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.Cooked });
        await _db.SaveChangesAsync();
        if (publicationFails) _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), null)).ThrowsAsync(new IOException("Refresh failed"));
        await _assignment.RemoveRecipeAsync(removeEarlier ? earlier : latest);

        DateTimeOffset? expected = removeEarlier ? new(2026, 10, 12, 0, 0, 0, TimeSpan.Zero)
            : earlierExists ? new(2026, 10, 5, 0, 0, 0, TimeSpan.Zero) : null;
        Assert.Equal(expected, recipe.LastCookedDate);
        Assert.DoesNotContain(_db.CalendarEvents, x => x.Date == (removeEarlier ? earlier : latest));
    }

    [Fact]
    public async Task RemoveCooked_OrdinaryPlannedRemovalPreservesLastCooked()
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Planned only", LastCookedDate = new(2026, 10, 5, 0, 0, 0, TimeSpan.Zero) };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent { Date = new(2026, 10, 12), Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) });
        await _db.SaveChangesAsync();
        await _assignment.RemoveRecipeAsync(new(2026, 10, 12));
        Assert.Equal(new DateTimeOffset(2026, 10, 5, 0, 0, 0, TimeSpan.Zero), recipe.LastCookedDate);
    }

    [Fact]
    public async Task WeeklyInterest_RevoteReplacesTouchedRowsRemovesZeroAndPreservesUntouched()
    {
        var a = new Recipe { Id = Guid.NewGuid(), Name = "Touched" };
        var b = new Recipe { Id = Guid.NewGuid(), Name = "Untouched" };
        var c = new Recipe { Id = Guid.NewGuid(), Name = "Zero" };
        _db.Recipes.AddRange(a, b, c);
        foreach (var recipe in new[] { a, b, c })
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        var first = (await _service.Read.GetScheduleAsync(0)).VotingRoundId;
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        var original = _db.WeeklyHouseholdInterests.Single(x => x.RecipeId == b.Id);
        var originalClose = original.CloseId;
        await _voting.OpenVotingAsync(0);
        var second = (await _service.Read.GetScheduleAsync(0)).VotingRoundId;
        Assert.NotEqual(first, second);
        _db.RecipeVotes.AddRange(
            new RecipeVote { RecipeId = a.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like },
            new RecipeVote { RecipeId = c.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Dislike });
        await _db.SaveChangesAsync();
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        Assert.Equal(2, _db.RecipeVotes.Count());
        await Assert.ThrowsAsync<VotingConflictException>(() => _voting.LockScheduleAsync(0));
        await _voting.LockScheduleAsync(0, votingRoundId: second);
        Assert.Equal(2, _db.WeeklyHouseholdInterests.Count());
        Assert.Equal(1, _db.WeeklyHouseholdInterests.Single(x => x.RecipeId == a.Id).PositiveCount);
        Assert.Equal(originalClose, original.CloseId);
        Assert.DoesNotContain(_db.WeeklyHouseholdInterests, x => x.RecipeId == c.Id);
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.Read.GetScheduleAsync(0)).VotingRoundId);
        Assert.Equal(2, _db.WeeklyHouseholdInterests.Count());
    }

    [Fact]
    public async Task WeeklyInterest_ConflictingOpenPreservesTheActiveWeekAndVotes()
    {
        await _voting.OpenVotingAsync(0);
        var first = (await _service.Read.GetScheduleAsync(0)).VotingRoundId;
        await _voting.OpenVotingAsync(0);
        Assert.Equal(first, (await _service.Read.GetScheduleAsync(0)).VotingRoundId);
        await Assert.ThrowsAsync<VotingConflictException>(() => _voting.OpenVotingAsync(1));
        Assert.Single(_db.WeeklyPlans);
    }

    [Fact]
    public async Task WeeklyInterest_CloseCapturesSelectedAndUnselectedPositiveTotals()
    {
        var selected = new Recipe { Id = Guid.NewGuid(), Name = "Selected" };
        var overlooked = new Recipe { Id = Guid.NewGuid(), Name = "Overlooked" };
        var passed = new Recipe { Id = Guid.NewGuid(), Name = "Passed" };
        _db.Recipes.AddRange(selected, overlooked, passed);
        foreach (var recipe in new[] { selected, overlooked, passed })
            _db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = recipe == passed ? VoteType.Dislike : VoteType.Like
            });
        var selectedEventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = selectedEventId,
            Date = new(2026, 10, 12),
            Dishes = [new SupperDish { OccurrenceId = selectedEventId, RecipeId = selected.Id, Role = "main", Position = 0 }]
        });
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        Assert.Equal(3, _db.RecipeVotes.Count());

        await _voting.LockScheduleAsync(0);

        var history = _db.WeeklyHouseholdInterests.ToList();
        Assert.Equal(2, history.Count);
        Assert.True(history.Single(x => x.RecipeId == selected.Id).Selected);
        Assert.False(history.Single(x => x.RecipeId == overlooked.Id).Selected);
        Assert.All(history, row => { Assert.Equal(1, row.PositiveCount); Assert.Equal(new DateOnly(2026, 10, 12), row.WeekStartDate); });
        Assert.Empty(_db.RecipeVotes);
        Assert.Null(selected.LastCookedDate);
    }

    [Fact]
    public async Task WeeklyInterest_CompletedCloseRetryPreservesSubsequentEarlyVotes()
    {
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Next round" };
        _db.Recipes.Add(recipe);
        _db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = recipe.Id,
            FamilyMemberId = _factory.DefaultFamilyMemberId,
            Vote = VoteType.Like
        });
        await _db.SaveChangesAsync();

        await _voting.LockScheduleAsync(0);

        Assert.Single(_db.RecipeVotes);
    }

}
