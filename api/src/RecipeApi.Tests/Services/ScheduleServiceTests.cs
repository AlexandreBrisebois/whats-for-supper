using RecipeApi.Data;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using RecipeApi.Dto;
using Moq;
using RecipeApi.Infrastructure;

namespace RecipeApi.Tests.Services;

public class ScheduleServiceTests : IAsyncLifetime, IDisposable
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private ScheduleService _service = null!;
    private ScheduleMovementService _movement = null!;
    private ScheduleAssignmentService _assignment = null!;
    private ScheduleVotingService _voting = null!;
    private Mock<IScheduleEventPublisher> _publisherMock = null!;
    private bool _disposed;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock());
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleService>>();
        _publisherMock = new Mock<IScheduleEventPublisher>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var clock = _scope.ServiceProvider.GetRequiredService<IClock>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var readService = new ScheduleReadService(_db, clock, calendar, null, null, null);
        _service = new ScheduleService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _movement = new ScheduleMovementService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _assignment = new ScheduleAssignmentService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleAssignmentService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _voting = new ScheduleVotingService(_db, _publisherMock.Object, clock, calendar, readService);
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _scope?.Dispose();
        if (_factory is not null) await _factory.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _scope?.Dispose();
            _db?.Dispose();
        }
    }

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
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        var occupied = Enumerable.Range(0, 7 - required).ToHashSet();
        foreach (var day in occupied)
        {
            var eventId = Guid.NewGuid();
            _db.CalendarEvents.Add(new CalendarEvent { Id = eventId, Date = monday.AddDays(day),
                Status = day == 0 ? CalendarEventStatus.Planned : CalendarEventStatus.Skipped,
                NonCookingKind = day == 0 ? null : "eating_out",
                Dishes = day == 0 ? [new SupperDish { OccurrenceId = eventId, RecipeId = selected.Id, Role = "main", Position = 0 }] : [] });
        }
        // In the fully empty case there is no selected recipe identity to exclude.
        if (required == 7) _db.RecipeVotes.Remove(_db.RecipeVotes.Local.Single(v => v.RecipeId == selected.Id));
        await _db.SaveChangesAsync();

        var defaults = await _service.GetSmartDefaultsAsync(1);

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
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        var selectedEventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent { Id = selectedEventId, Date = monday,
            Status = CalendarEventStatus.Planned,
            Dishes = [new SupperDish { OccurrenceId = selectedEventId, RecipeId = selected.Id, Role = "main", Position = 0 }] });
        await _db.SaveChangesAsync();

        var defaults = await _service.GetSmartDefaultsAsync(1);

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
            _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" });
        for (var i = 0; i < 3; i++)
        {
            var recipe = new Recipe { Id = Guid.NewGuid(), Name = $"Candidate {i}" };
            _db.Recipes.Add(recipe);
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        }
        await _db.SaveChangesAsync();

        var defaults = await _service.GetSmartDefaultsAsync(1);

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
            _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" });
        // Insert in descending RecipeId order so insertion/provider order disagrees with the tie-breaker.
        var recipes = Enumerable.Range(1, 5).Reverse().Select(i => new Recipe
            { Id = new Guid(i, 0, 0, new byte[8]), Name = $"Tied {i}", LastCookedDate = null }).ToArray();
        foreach (var recipe in recipes)
        {
            _db.Recipes.Add(recipe);
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id,
                FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
            await _db.SaveChangesAsync();
        }

        var first = await _service.GetSmartDefaultsAsync(1);
        var second = await _service.GetSmartDefaultsAsync(1);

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

        var defaults = await _service.GetSmartDefaultsAsync(1);

        Assert.Equal(4, defaults.FamilySize);
        Assert.Equal(3, defaults.ConsensusThreshold);
        Assert.Equal(0, defaults.ConsensusRecipesCount);
        Assert.Empty(defaults.PreSelectedRecipes);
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
        var first = (await _service.GetScheduleAsync(0)).VotingRoundId;
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        // Model an already recorded meal before a genuinely new round closes.
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == cooked.Id)).Status = CalendarEventStatus.Cooked;
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == skipped.Id)).Status = CalendarEventStatus.Skipped;
        _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == planned.Id)).Status = CalendarEventStatus.Planned;
        await _db.SaveChangesAsync();
        await _assignment.RemoveRecipeAsync(monday.AddDays(6));
        await _voting.OpenVotingAsync(0);
        var second = (await _service.GetScheduleAsync(0)).VotingRoundId;
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = cooked.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        Assert.Single(_db.RecipeVotes);
        Assert.Equal(second, (await _service.GetScheduleAsync(0)).VotingRoundId);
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
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.GetScheduleAsync(0)).VotingRoundId);
        skipped.Status = CalendarEventStatus.Skipped;
        await _db.SaveChangesAsync();
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.GetScheduleAsync(0)).VotingRoundId);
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
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Correct history", Ingredients = "[]", LastCookedDate = new(2026, 10, 12, 0, 0, 0, TimeSpan.Zero) };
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
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Planned only", Ingredients = "[]", LastCookedDate = new(2026, 10, 5, 0, 0, 0, TimeSpan.Zero) };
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
        var first = (await _service.GetScheduleAsync(0)).VotingRoundId;
        await _voting.LockScheduleAsync(0, votingRoundId: first);
        var original = _db.WeeklyHouseholdInterests.Single(x => x.RecipeId == b.Id);
        var originalClose = original.CloseId;
        await _voting.OpenVotingAsync(0);
        var second = (await _service.GetScheduleAsync(0)).VotingRoundId;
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
        await _voting.LockScheduleAsync(0, votingRoundId: (await _service.GetScheduleAsync(0)).VotingRoundId);
        Assert.Equal(2, _db.WeeklyHouseholdInterests.Count());
    }

    [Fact]
    public async Task WeeklyInterest_ConflictingOpenPreservesTheActiveWeekAndVotes()
    {
        await _voting.OpenVotingAsync(0);
        var first = (await _service.GetScheduleAsync(0)).VotingRoundId;
        await _voting.OpenVotingAsync(0);
        Assert.Equal(first, (await _service.GetScheduleAsync(0)).VotingRoundId);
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
            _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = _factory.DefaultFamilyMemberId,
                Vote = recipe == passed ? VoteType.Dislike : VoteType.Like });
        var selectedEventId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent { Id = selectedEventId, Date = new(2026, 10, 12),
            Dishes = [new SupperDish { OccurrenceId = selectedEventId, RecipeId = selected.Id, Role = "main", Position = 0 }] });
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
            RecipeId = recipe.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like
        });
        await _db.SaveChangesAsync();

        await _voting.LockScheduleAsync(0);

        Assert.Single(_db.RecipeVotes);
    }

    [Fact]
    public async Task TonightReplacement_GuardConflictHasNoPlanOrPublicationSideEffects()
    {
        var recipe = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipe, Name = "Retained supper", Ingredients = "[]" });
        _db.CalendarEvents.Add(new CalendarEvent { Date = new(2026, 10, 11), Dishes = SupperDishTestHelpers.SingleDish(recipe) });
        await _db.SaveChangesAsync();
        var plansBefore = _db.WeeklyPlans.Count();
        await Assert.ThrowsAsync<AssignmentConflictException>(() => _assignment.AssignRecipeAsync(
            new AssignScheduleDto(0, 6, recipe, RequireEmpty: true), referenceWeekStartDate: new(2026, 10, 5)));
        Assert.Equal(plansBefore, _db.WeeklyPlans.Count());
        _publisherMock.VerifyNoOtherCalls();
    }

    [Theory]
    [InlineData(-1)]
    [InlineData(0)]
    [InlineData(1)]
    public async Task PlanLater_PublishesBothWeeksAndReportsCommittedPublicationFailure(int failedWeek)
    {
        var sourceMonday = new DateOnly(2026, 10, 12);
        var targetMonday = sourceMonday.AddDays(7);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Carrot supper", Ingredients = "[\"carrots\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildCanonicalContent([("carrots", null, null)]) };
        var existing = new Recipe { Id = Guid.NewGuid(), Name = "Onion supper", Ingredients = "[\"onions\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildCanonicalContent([("onions", null, null)]) };
        _db.Recipes.AddRange(recipe, existing);
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Date = sourceMonday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) },
            new CalendarEvent { Id = Guid.NewGuid(), Date = targetMonday, Dishes = SupperDishTestHelpers.SingleDish(existing.Id) });
        await _db.SaveChangesAsync();
        var snapshots = new List<ScheduleDays>();
        _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), "viewer"))
            .Callback<ScheduleDays, string?>((schedule, _) => snapshots.Add(schedule))
            .Returns<ScheduleDays, string?>((schedule, _) => schedule.WeekOffset == failedWeek
                ? Task.FromException(new IOException("Publication failed")) : Task.CompletedTask);

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0), "viewer");

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(failedWeek < 0, result.RefreshComplete);
        Assert.Equal(sourceMonday, result.SourceDate);
        Assert.Equal(targetMonday.AddDays(1), result.DestinationDate);
        Assert.Equal(1, result.ScheduledWeekOffset);
        Assert.Equal(new[] { sourceMonday, targetMonday }, result.AffectedWeekStartDates);
        Assert.Equal(new[] { 0, 1 }, snapshots.Select(x => x.WeekOffset));
        Assert.DoesNotContain(snapshots[0].Days, x => x.Plan is MealPlan);
        Assert.Empty(snapshots[0].GroceryItems!);
        Assert.Contains(snapshots[1].Days, x => x.Plan is MealPlan meal && meal.Dishes[0].Recipe.Id == recipe.Id);
        Assert.Equal(new[] { "carrots", "onions" }, snapshots[1].GroceryItems!.Select(x => x.DisplayName).Order());
        Assert.Equal(targetMonday.AddDays(1), _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == recipe.Id)).Date);
    }

    [Fact]
    public async Task PlanLater_RecomputeFailureStillPublishesBothWeeksAndConfirmsMovement()
    {
        var sourceMonday = new DateOnly(2026, 10, 12);
        var moved = new Recipe { Id = Guid.NewGuid(), Name = "Move this", Ingredients = "[\"carrots\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildCanonicalContent([("carrots", null, null)]) };
        // Unsupported metadata is intentionally unresolved, not a grocery infrastructure failure.
        var malformed = new Recipe { Id = Guid.NewGuid(), Name = "Existing bad metadata", RawMetadata = "[]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildCanonicalContent([]) };
        _db.Recipes.AddRange(moved, malformed);
        _db.CalendarEvents.AddRange(new CalendarEvent { Date = sourceMonday, Dishes = SupperDishTestHelpers.SingleDish(moved.Id) },
            new CalendarEvent { Date = sourceMonday.AddDays(1), Dishes = SupperDishTestHelpers.SingleDish(malformed.Id) });
        await _db.SaveChangesAsync();

        var options = _scope.ServiceProvider.GetRequiredService<Microsoft.EntityFrameworkCore.DbContextOptions<RecipeDbContext>>();
        var freshReads = 0;
        using var groceryScopes = new ServiceCollection().AddScoped<RecipeDbContext>(_ =>
            Interlocked.Increment(ref freshReads) == 1 ? throw new IOException("Injected source grocery read failure") : new RecipeDbContext(options)).BuildServiceProvider();
        var clock = _scope.ServiceProvider.GetRequiredService<IClock>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        using var checkCoordinator = new GroceryCheckCoordinator(groceryScopes.GetRequiredService<IServiceScopeFactory>());
        var grocery = new GroceryRecomputeService(_db, _scope.ServiceProvider.GetRequiredService<AisleMapper>(),
            _scope.ServiceProvider.GetRequiredService<ILogger<GroceryRecomputeService>>(), clock, calendar,
            checkCoordinator);
        var movement = new ScheduleMovementService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>(),
            _publisherMock.Object, grocery, clock, calendar,
            new SupperProjectionInvalidation(_db, clock, calendar),
            new ScheduleReadService(_db, clock, calendar, null, null, null));

        var result = await movement.MoveScheduleEventAsync(new MoveScheduleDto(0, moved.Id, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0));

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.False(result.RefreshComplete);
        Assert.Equal(sourceMonday.AddDays(7), _db.CalendarEvents.Single(x => x.Dishes.Any(d => d.RecipeId == moved.Id)).Date);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.Is<ScheduleDays>(x => x.WeekOffset == 0), null), Times.Once);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.Is<ScheduleDays>(x => x.WeekOffset == 1 && x.GroceryItems!.Any()), null), Times.Once);
    }

    [Fact]
    public async Task PlanLater_FullTargetSpillsToFollowingWeekAndPublishesAffectedWeeks()
    {
        var monday = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Full week", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent { Date = monday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) });
        _db.CalendarEvents.AddRange(Enumerable.Range(0, 7).Select(i => new CalendarEvent
            { Date = monday.AddDays(7 + i), Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) }));
        await _db.SaveChangesAsync();

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0));

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(monday.AddDays(14), result.DestinationDate);
        Assert.Equal(2, result.ScheduledWeekOffset);
        Assert.Equal(8, _db.CalendarEvents.Count());
        Assert.DoesNotContain(_db.CalendarEvents, x => x.Date == monday);
        Assert.Contains(_db.CalendarEvents, x => x.Date == monday.AddDays(14) && x.Dishes.Any(d => d.RecipeId == recipe.Id));
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.Is<ScheduleDays>(s => s.WeekOffset == 0), null), Times.Once);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.Is<ScheduleDays>(s => s.WeekOffset == 2), null), Times.Once);
    }

    [Fact]
    public async Task TomorrowPush_FirstGapStopsMovementAndPublicationFailureNeverMeansRollback()
    {
        var sunday = new DateOnly(2026,10,11);var recipe=Guid.NewGuid();
        _db.Recipes.Add(new Recipe {Id=recipe,Name="First gap",Ingredients="[]"});
        var source=new CalendarEvent {Id=Guid.NewGuid(),Date=sunday,Dishes = SupperDishTestHelpers.SingleDish(recipe)};
        var monday=new CalendarEvent {Id=Guid.NewGuid(),Date=sunday.AddDays(1),Dishes = SupperDishTestHelpers.SingleDish(recipe),Status=CalendarEventStatus.Locked,VoteCount=7};
        var sentinel=new CalendarEvent {Id=Guid.NewGuid(),Date=sunday.AddDays(3),Dishes = SupperDishTestHelpers.SingleDish(recipe)};
        _db.CalendarEvents.AddRange(source,monday,sentinel);await _db.SaveChangesAsync();
        using var cancellation=new CancellationTokenSource();
        _publisherMock.Setup(p=>p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(),It.IsAny<string?>()))
            .Callback(()=>cancellation.Cancel()).ThrowsAsync(new IOException("injected publication failure"));
        var result=await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0,recipe,0,"tomorrow",1,6),referenceWeekStartDate:new DateOnly(2026,10,5),ct:cancellation.Token);
        Assert.True(cancellation.IsCancellationRequested);
        Assert.NotNull(result);Assert.True(result.Moved);Assert.False(result.RefreshComplete);
        Assert.Equal(sunday.AddDays(1),source.Date);Assert.Equal(sunday.AddDays(2),monday.Date);Assert.Equal(7,monday.VoteCount);Assert.Equal(CalendarEventStatus.Locked,monday.Status);
        Assert.Equal(sunday.AddDays(3),sentinel.Date);
        _publisherMock.Verify(p=>p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(),It.IsAny<DateOnly>(),It.IsAny<string?>()),Times.Exactly(2));
    }

    [Fact]
    public async Task TomorrowPush_CancellationBeforeCommitLeavesSourceUntouched()
    {
        var recipe=Guid.NewGuid();var source=new CalendarEvent {Date=new(2026,10,11),Dishes = SupperDishTestHelpers.SingleDish(recipe)};
        _db.Recipes.Add(new Recipe {Id=recipe,Name="Cancelled",Ingredients="[]"});_db.CalendarEvents.Add(source);await _db.SaveChangesAsync();
        using var cancellation=new CancellationTokenSource();cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(()=>_movement.MoveScheduleEventAsync(new MoveScheduleDto(0,recipe,0,"tomorrow",1,6),referenceWeekStartDate:new DateOnly(2026,10,5),ct:cancellation.Token));
        Assert.Equal(new DateOnly(2026,10,11),source.Date);
        _publisherMock.Verify(p=>p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(),It.IsAny<string?>()),Times.Never);
    }

    [Fact]
    public async Task Should_Open_Voting_And_Create_WeeklyPlan()
    {
        // Act
        await _voting.OpenVotingAsync(0);

        // Assert
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        var plan = _db.WeeklyPlans.FirstOrDefault(p => p.WeekStartDate == monday);
        Assert.NotNull(plan);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, plan.Status);
    }

    [Fact]
    public async Task Should_Purge_Votes_On_Lock()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Test" });
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = memberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        // Act
        await _voting.LockScheduleAsync(0);

        // Assert
        Assert.Empty(_db.RecipeVotes);
        var plan = _db.WeeklyPlans.FirstOrDefault();
        Assert.Equal(WeeklyPlanStatus.Locked, plan?.Status);
    }

    [Fact]
    public async Task Should_Update_LastCookedDate_On_Validation()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Test" };
        _db.Recipes.Add(recipe);
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = date, Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        // Act
        await _service.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2)); // 2 = Cooked

        // Assert
        var updatedRecipe = _db.Recipes.Find(recipeId);
        Assert.NotNull(updatedRecipe?.LastCookedDate);
        var updatedEvent = _db.CalendarEvents.First();
        Assert.Equal(CalendarEventStatus.Cooked, updatedEvent.Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Cooking_UnscheduledRecipe_UpdatesItsHistoryWithoutCookingSupper(bool hasSupper)
    {
        var lunchId = Guid.NewGuid();
        var supperId = Guid.NewGuid();
        var date = new DateOnly(2026, 10, 11);
        var clock = new FixedClock(new DateTimeOffset(2026, 10, 11, 12, 0, 0, TimeSpan.Zero));
        _db.Recipes.AddRange(new Recipe { Id = lunchId, Name = "Lunch" }, new Recipe { Id = supperId, Name = "Supper" });
        if (hasSupper)
            _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(supperId), Date = date, Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        await CreateService(clock).ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2, lunchId));

        Assert.Equal(clock.UtcNow, _db.Recipes.Single(r => r.Id == lunchId).LastCookedDate);
        Assert.Null(_db.Recipes.Single(r => r.Id == supperId).LastCookedDate);
        if (hasSupper)
            Assert.Equal(CalendarEventStatus.Planned, _db.CalendarEvents.Single(e => e.Date == date).Status);
        else
            Assert.Empty(_db.CalendarEvents.Where(e => e.Date == date));
        _publisherMock.Verify(p => p.PublishSlotUpdatedAsync(It.IsAny<DateOnly>(), It.IsAny<int>(), It.IsAny<SupperPlanDto>(), It.IsAny<string?>(), It.IsAny<Guid?>(), It.IsAny<long>()), Times.Never);
    }

    [Fact]
    public async Task Cooking_MatchingRecipe_StillCompletesPlannedSupper()
    {
        var recipeId = Guid.NewGuid();
        var date = new DateOnly(2026, 10, 11);
        var clock = new FixedClock(new DateTimeOffset(2026, 10, 11, 18, 0, 0, TimeSpan.Zero));
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Supper" });
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = date, Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        await CreateService(clock).ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2, recipeId));

        Assert.Equal(CalendarEventStatus.Cooked, _db.CalendarEvents.Single(e => e.Date == date).Status);
        Assert.Equal(clock.UtcNow, _db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
        _publisherMock.Verify(p => p.PublishSlotUpdatedAsync(date, 2, It.Is<SupperPlanDto>(plan => plan is MealPlan && ((MealPlan)plan).Dishes[0].Recipe.Id == recipeId), null, It.Is<Guid?>(id => id != null), It.Is<long>(r => r > 0)), Times.Once);
    }

    [Fact]
    public async Task DeferRecipe_MovesLockedSourceToFirstFreeDateAndPublishesBothWeeks()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var nextMonday = today.AddDays(7 - ((int)today.DayOfWeek + 6) % 7);
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = today,
            Status = CalendarEventStatus.Locked, VoteCount = 4
        });
        await _db.SaveChangesAsync();

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", SourceDate: today), "connection");

        Assert.NotNull(result);
        Assert.Equal(nextMonday, result.DestinationDate);
        var moved = Assert.Single(_db.CalendarEvents);
        Assert.Equal(CalendarEventStatus.Planned, moved.Status);
        Assert.Equal(4, moved.VoteCount);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), "connection"), Times.Exactly(2));
    }

    [Fact]
    public async Task DeferRecipe_PreservesSkippedSourceVoteCountAndCreatesPlannedDestination()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        var sourceDate = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = sourceDate,
            Status = CalendarEventStatus.Skipped, VoteCount = 3
        });
        await _db.SaveChangesAsync();

        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", SourceDate: sourceDate));

        var source = Assert.Single(_db.CalendarEvents.Include(e => e.Dishes).Where(e => e.Date == sourceDate));
        Assert.Empty(source.Dishes);
        Assert.Equal(CalendarEventStatus.Skipped, source.Status);
        Assert.Equal(3, source.VoteCount);
        var destination = Assert.Single(_db.CalendarEvents.Include(e => e.Dishes).Where(e => e.Date != sourceDate));
        Assert.Equal(recipeId, destination.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, destination.Status);
        Assert.Equal(3, destination.VoteCount);
    }

    [Fact]
    public async Task DeferRecipe_RecalculatesLastCookedDateAfterMovingTheOnlyCookedEvent()
    {
        var recipeId = Guid.NewGuid();
        var cookedDate = new DateOnly(2026, 5, 13);
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup", LastCookedDate = new DateTimeOffset(2026, 5, 13, 0, 0, 0, TimeSpan.Zero) });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = cookedDate, Status = CalendarEventStatus.Cooked
        });
        await _db.SaveChangesAsync();

        var movement = CreateMovementService(new FixedClock(new DateTimeOffset(2026, 5, 13, 12, 0, 0, TimeSpan.Zero)));

        await movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", SourceDate: cookedDate));

        Assert.Null(_db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
    }

    [Fact]
    public async Task FinalizeOverdueMeals_OnlyCooksPastPlannedAndLockedRecipeEvents()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        var yesterday = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).AddDays(-1);
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = yesterday, Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = today, Status = CalendarEventStatus.Locked },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = yesterday.AddDays(-1), Status = CalendarEventStatus.Skipped });
        await _db.SaveChangesAsync();

        await _service.FinalizeOverdueMealsAsync();
        await _service.FinalizeOverdueMealsAsync();

        Assert.Equal(CalendarEventStatus.Cooked, _db.CalendarEvents.Single(e => e.Date == yesterday).Status);
        Assert.Equal(CalendarEventStatus.Locked, _db.CalendarEvents.Single(e => e.Date == today).Status);
        Assert.Equal(CalendarEventStatus.Skipped, _db.CalendarEvents.Single(e => e.Date == yesterday.AddDays(-1)).Status);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task FinalizeOverdueMeals_RecalculatesLastCookedDateFromNewlyCookedEventDate(bool laterCookedExists)
    {
        var recipeId = Guid.NewGuid();
        var cookedDate = new DateOnly(2026, 5, 12);
        var recipe = new Recipe { Id = recipeId, Name = "Soup" };
        _db.Recipes.Add(recipe);
        var laterCookedDate = cookedDate.AddDays(1);
        if (laterCookedExists) {
            recipe.LastCookedDate = new DateTimeOffset(laterCookedDate.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
            _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = laterCookedDate, Status = CalendarEventStatus.Cooked });
        }
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = cookedDate, Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        var service = CreateService(new FixedClock(new DateTimeOffset(2026, 5, 13, 12, 0, 0, TimeSpan.Zero)));

        var expected = new DateTimeOffset((laterCookedExists ? laterCookedDate : cookedDate).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
        var publications = 0;
        _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), null)).Returns(async () => {
            using var fresh = _factory.Services.CreateScope();
            var persisted = await fresh.ServiceProvider.GetRequiredService<RecipeDbContext>().Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(expected, persisted.LastCookedDate);
            publications++;
        });
        await service.FinalizeOverdueMealsAsync();

        Assert.Equal(1, publications);
        Assert.Equal(expected, _db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
    }

    [Fact]
    public async Task ValidateDay_UsesInjectedClockForLastCookedDate()
    {
        var recipeId = Guid.NewGuid();
        var scheduledDate = new DateOnly(2026, 5, 12);
        var clock = new FixedClock(new DateTimeOffset(2026, 5, 13, 12, 0, 0, TimeSpan.Zero));
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = scheduledDate, Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await CreateService(clock).ValidateDayAsync(scheduledDate.ToString("yyyy-MM-dd"), new ValidationDto(2));

        Assert.Equal(clock.UtcNow, _db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
    }

    [Fact]
    public async Task RemoveRecipe_UsesInjectedClockToPublishTheAffectedWeek()
    {
        var recipeId = Guid.NewGuid();
        var scheduledDate = new DateOnly(2026, 5, 12);
        var clock = new FixedClock(new DateTimeOffset(2026, 5, 13, 12, 0, 0, TimeSpan.Zero));
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = scheduledDate, Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await CreateAssignmentService(clock).RemoveRecipeAsync(scheduledDate);

        _publisherMock.Verify(
            publisher => publisher.PublishWeekUpdatedAsync(
                It.Is<ScheduleDays>(schedule => schedule.WeekOffset == 0), null),
            Times.Once);
    }

    private ScheduleService CreateService(IClock clock)
    {
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleService>>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        return new ScheduleService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build())), new SupperProjectionInvalidation(_db,clock,new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build())), new ScheduleReadService(_db, clock, new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()), null, null, null));
    }

    private ScheduleAssignmentService CreateAssignmentService(IClock clock)
    {
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleAssignmentService>>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return new ScheduleAssignmentService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), new ScheduleReadService(_db, clock, calendar, null, null, null));
    }

    private ScheduleMovementService CreateMovementService(IClock clock)
    {
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return new ScheduleMovementService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), new ScheduleReadService(_db, clock, calendar, null, null, null));
    }

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    [Fact]
    public async Task Should_Swap_Recipes_When_Moving_To_Occupied_Slot()
    {
        // Arrange
        var recipe1Id = Guid.NewGuid();
        var recipe2Id = Guid.NewGuid();
        _db.Recipes.AddRange(new Recipe { Id = recipe1Id, Name = "R1" }, new Recipe { Id = recipe2Id, Name = "R2" });
        
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);
        
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipe1Id), Date = monday, Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipe2Id), Date = monday.AddDays(1), Status = CalendarEventStatus.Planned }
        );
        await _db.SaveChangesAsync();

        // Act
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipe1Id, 1, "swap"));

        // Assert
        var e1 = _db.CalendarEvents.Include(e => e.Dishes).First(e => e.Date == monday);
        var e2 = _db.CalendarEvents.Include(e => e.Dishes).First(e => e.Date == monday.AddDays(1));
        Assert.Equal(recipe2Id, e1.HeadlineRecipeId());
        Assert.Equal(recipe1Id, e2.HeadlineRecipeId());
    }

    [Fact]
    public async Task Should_Push_Recipe_To_Next_Available_Slot()
    {
        // Arrange
        var r1Id = Guid.NewGuid();
        var r2Id = Guid.NewGuid();
        _db.Recipes.AddRange(new Recipe { Id = r1Id, Name = "R1" }, new Recipe { Id = r2Id, Name = "R2" });
        
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);
        
        // Slot 0: R1, Slot 1: R2, Slot 2: Empty
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(r1Id), Date = monday, Status = CalendarEventStatus.Planned },
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(r2Id), Date = monday.AddDays(1), Status = CalendarEventStatus.Planned }
        );
        await _db.SaveChangesAsync();

        // Act: Tomorrow push Slot 0 (R1) to Slot 1. R2 should shift to Slot 2.
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, r1Id, 1, "tomorrow", FromIndex: 0));

        // Assert
        var e1 = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday);
        var e2 = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday.AddDays(1));
        var e3 = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday.AddDays(2));
        
        Assert.Null(e1);
        Assert.Equal(r1Id, e2?.HeadlineRecipeId());
        Assert.Equal(r2Id, e3?.HeadlineRecipeId());
    }

    [Fact]
    public async Task Should_Preserve_OrderedIn_Source_When_Pushing_Skipped_Recipe_To_Tomorrow()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "R1" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Skipped,
        });
        await _db.SaveChangesAsync();

        // Act
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "tomorrow", FromIndex: 0));

        // Assert: source day stays ordered-in, tomorrow gets the planned recipe
        var todayEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday);
        var tomorrowEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday.AddDays(1));

        Assert.NotNull(todayEvent);
        Assert.Equal(CalendarEventStatus.Skipped, todayEvent!.Status);
        Assert.Empty(todayEvent.Dishes);

        Assert.NotNull(tomorrowEvent);
        Assert.Equal(recipeId, tomorrowEvent!.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, tomorrowEvent.Status);
    }

    [Fact]
    public async Task Should_Preserve_OrderedIn_Source_After_Validating_Planned_Event_Then_Pushing_To_Tomorrow()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "R1" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act: mirror the live flow used by Home recovery
        await _service.ValidateDayAsync(monday.ToString("yyyy-MM-dd"), new ValidationDto(3));
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "tomorrow", FromIndex: 0));

        // Assert: source day stays ordered-in, tomorrow gets the planned recipe
        var todayEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday);
        var tomorrowEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == monday.AddDays(1));

        Assert.NotNull(todayEvent);
        Assert.Equal(CalendarEventStatus.Skipped, todayEvent!.Status);
        Assert.Empty(todayEvent.Dishes);

        Assert.NotNull(tomorrowEvent);
        Assert.Equal(recipeId, tomorrowEvent!.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, tomorrowEvent.Status);
    }

    [Fact]
    public async Task Should_Move_The_Explicit_Source_Slot_When_Recipe_Appears_Multiple_Times()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var otherRecipeId = Guid.NewGuid();
        _db.Recipes.AddRange(
            new Recipe { Id = recipeId, Name = "Repeated Recipe" },
            new Recipe { Id = otherRecipeId, Name = "Other Recipe" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        _db.CalendarEvents.AddRange(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = monday,
                Status = CalendarEventStatus.Planned,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(otherRecipeId),
                Date = monday.AddDays(1),
                Status = CalendarEventStatus.Planned,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = monday.AddDays(3),
                Status = CalendarEventStatus.Planned,
            });
        await _db.SaveChangesAsync();

        // Act: move the recipe from Thursday to Friday, not the matching Monday slot.
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 4, "tomorrow", null, 3));

        // Assert
        Assert.NotNull(_db.CalendarEvents.FirstOrDefault(e => e.Date == monday && e.Dishes.Any(d => d.RecipeId == recipeId)));
        Assert.Null(_db.CalendarEvents.FirstOrDefault(e => e.Date == monday.AddDays(3)));
        Assert.NotNull(_db.CalendarEvents.FirstOrDefault(e => e.Date == monday.AddDays(4) && e.Dishes.Any(d => d.RecipeId == recipeId)));
    }

    [Fact]
    public async Task Should_Purge_Recipe_Votes_On_Consensus()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Test" });
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = memberId, Vote = VoteType.Like });
        
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent 
        { 
            Id = Guid.NewGuid(), 
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = date, 
            Status = CalendarEventStatus.AwaitingConsensus 
        });
        await _db.SaveChangesAsync();

        // Act: Validate as Locked (status 1)
        await _service.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(1));

        // Assert
        var votes = _db.RecipeVotes.Where(v => v.RecipeId == recipeId).ToList();
        Assert.Empty(votes);
    }

    [Fact]
    public async Task GetScheduleAsync_IncludesGroceryState()
    {
        // Arrange
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        var chicken = Guid.NewGuid().ToString("D");
        var broccoli = Guid.NewGuid().ToString("D");
        var groceryMap = new Dictionary<string, bool> { [chicken] = true, [broccoli] = false };
        var rows = new[] { (chicken, "Chicken"), (broccoli, "Broccoli") }.Select(entry =>
            new GroceryLineItemDto(entry.Item2, entry.Item2.ToLowerInvariant(), "Grocery", null, null, [])
            { RowId = entry.Item1, RowVersion = "1", WeekStartDate = monday, DemandIdentity = entry.Item2 });

        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Draft,
            GroceryState = System.Text.Json.JsonSerializer.Serialize(groceryMap),
            GroceryItems = System.Text.Json.JsonSerializer.Serialize(rows)
        });
        await _db.SaveChangesAsync();

        // Act
        var result = await _service.GetScheduleAsync(0);

        // Assert
        Assert.NotNull(result.GroceryState);
        Assert.Equal(2, result.GroceryState.Count);
        Assert.True(result.GroceryState[chicken]);
        Assert.False(result.GroceryState[broccoli]);
    }

    [Fact]
    public async Task GetScheduleAsync_ReturnsNullGroceryState_WhenNoWeeklyPlan()
    {
        // Arrange — no WeeklyPlan row for this week

        // Act
        var result = await _service.GetScheduleAsync(0);

        // Assert
        Assert.NotNull(result.GroceryState);
        Assert.Empty(result.GroceryState);
        Assert.Null(result.GroceryListVersion);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("reset")]
    public async Task MoveDefer_CookedSourceResetClearsPreparationAndRecalculatesLastCookedDate(string? cookedDisposition)
    {
        var recipeId = Guid.NewGuid();
        var earlierDate = new DateOnly(2026, 10, 5);
        var cookedDate = new DateOnly(2026, 10, 14);
        var preparedAt = new DateTimeOffset(2026, 10, 14, 18, 0, 0, TimeSpan.Zero);
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup", Ingredients = "[]", LastCookedDate = preparedAt });
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = earlierDate, Status = CalendarEventStatus.Cooked },
            new CalendarEvent
            {
                Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = cookedDate, Status = CalendarEventStatus.Cooked,
                PreparedOn = cookedDate, PreparedAtUtc = preparedAt, PreparedServings = 4, PreparedOriginalServings = 2,
                PreparationPlanToken = "token", PreparationServingVersion = new string('A', 64)
            });
        await _db.SaveChangesAsync();

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(
            0, recipeId, Intent: "defer", TargetWeekOffset: 1, SourceDate: cookedDate, CookedDisposition: cookedDisposition));

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(cookedDate, result.SourceDate);
        Assert.Equal(new DateOnly(2026, 10, 19), result.DestinationDate);
        Assert.Equal(1, result.ScheduledWeekOffset);
        Assert.True(result.RefreshComplete);

        var moved = _db.CalendarEvents.Single(e => e.Date == new DateOnly(2026, 10, 19));
        Assert.Equal(CalendarEventStatus.Planned, moved.Status);
        Assert.Null(moved.PreparedOn);
        Assert.Null(moved.PreparedAtUtc);
        Assert.Null(moved.PreparedServings);
        Assert.Null(moved.PreparedOriginalServings);
        Assert.Null(moved.PreparationPlanToken);
        Assert.Null(moved.PreparationServingVersion);
        Assert.Equal(new DateTimeOffset(earlierDate.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero),
            _db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
    }

    [Fact]
    public async Task MoveDefer_CookedSourcePreserveRetainsPreparationAndLastCookedDate()
    {
        var recipeId = Guid.NewGuid();
        var cookedDate = new DateOnly(2026, 10, 14);
        var preparedAt = new DateTimeOffset(2026, 10, 14, 18, 0, 0, TimeSpan.Zero);
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Chili", Ingredients = "[]", LastCookedDate = preparedAt });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = cookedDate, Status = CalendarEventStatus.Cooked,
            PreparedOn = cookedDate, PreparedAtUtc = preparedAt, PreparedServings = 6, PreparedOriginalServings = 4,
            PreparationPlanToken = "tok-1", PreparationServingVersion = new string('B', 64)
        });
        await _db.SaveChangesAsync();

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(
            0, recipeId, Intent: "defer", TargetWeekOffset: 1, FromIndex: 2, CookedDisposition: "preserve"));

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(new DateOnly(2026, 10, 19), result.DestinationDate);
        Assert.Equal(1, result.ScheduledWeekOffset);

        var moved = _db.CalendarEvents.Single(e => e.Date == new DateOnly(2026, 10, 19));
        Assert.Equal(CalendarEventStatus.Cooked, moved.Status);
        Assert.Equal(cookedDate, moved.PreparedOn);
        Assert.Equal(preparedAt, moved.PreparedAtUtc);
        Assert.Equal(6, moved.PreparedServings);
        Assert.Equal(4, moved.PreparedOriginalServings);
        Assert.Equal("tok-1", moved.PreparationPlanToken);
        Assert.Equal(new string('B', 64), moved.PreparationServingVersion);
        Assert.Equal(preparedAt, _db.Recipes.Single(r => r.Id == recipeId).LastCookedDate);
    }

    [Fact]
    public async Task MoveDefer_SpillsPastFullTargetWeekAndReportsScheduledWeekOffset()
    {
        var monday = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Spillover Stew", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = monday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) });
        _db.CalendarEvents.AddRange(Enumerable.Range(0, 7).Select(i => new CalendarEvent
            { Id = Guid.NewGuid(), Date = monday.AddDays(7 + i), Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) }));
        await _db.SaveChangesAsync();

        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(
            0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, SourceDate: monday));

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(monday.AddDays(14), result.DestinationDate);
        Assert.Equal(2, result.ScheduledWeekOffset);
        Assert.Contains("Next week is full.", result.Message);
        Assert.Equal(new[] { monday, monday.AddDays(14) }, result.AffectedWeekStartDates);
    }

    [Fact]
    public async Task MoveDefer_FollowUpFailureStillAttemptsRemainingWeeksAndReportsRefreshIncomplete()
    {
        var sourceMonday = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Tacos", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = sourceMonday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id) });
        await _db.SaveChangesAsync();

        var publishedWeeks = new List<int>();
        _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), "viewer"))
            .Callback<ScheduleDays, string?>((s, _) => publishedWeeks.Add(s.WeekOffset))
            .Returns<ScheduleDays, string?>((s, _) => s.WeekOffset == 0
                ? Task.FromException(new IOException("SSE failed")) : Task.CompletedTask);

        var result = await _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, SourceDate: sourceMonday),
            excludeConnectionId: "viewer");

        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.False(result.RefreshComplete);
        Assert.Equal(1, result.ScheduledWeekOffset);
        Assert.Equal(new[] { 0, 1 }, publishedWeeks);
        Assert.Equal(sourceMonday.AddDays(7), _db.CalendarEvents.Single(e => e.Dishes.Any(d => d.RecipeId == recipe.Id)).Date);
    }

    [Fact]
    public async Task MoveDefer_RejectsMissingSourceAwaitingConsensusAndInvalidCookedDisposition()
    {
        var monday = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Curry", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent
            { Id = Guid.NewGuid(), Date = monday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.AwaitingConsensus });
        await _db.SaveChangesAsync();

        await Assert.ThrowsAsync<ArgumentException>(() => _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, SourceDate: monday, CookedDisposition: "bogus")));
        await Assert.ThrowsAsync<KeyNotFoundException>(() => _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, SourceDate: monday.AddDays(1))));
        await Assert.ThrowsAsync<DeferScheduleConflictException>(() => _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipe.Id, Intent: "defer", TargetWeekOffset: 1, SourceDate: monday)));
    }

    [Fact]
    public async Task MoveSchedule_RejectsRetiredPushUnknownIntentCrossWeekSwapAndInvalidCookedDisposition()
    {
        var monday = new DateOnly(2026, 10, 12);
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Guard Test", Ingredients = "[]" };
        _db.Recipes.Add(recipe);
        _db.CalendarEvents.Add(new CalendarEvent
            { Id = Guid.NewGuid(), Date = monday, Dishes = SupperDishTestHelpers.SingleDish(recipe.Id), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        foreach (var invalid in new[]
        {
            new MoveScheduleDto(0, recipe.Id, 1, "push", FromIndex: 0),
            new MoveScheduleDto(0, recipe.Id, 0, "push", TargetWeekOffset: 1, FromIndex: 0),
            new MoveScheduleDto(0, recipe.Id, 1, "unknown", FromIndex: 0),
            new MoveScheduleDto(0, recipe.Id, 0, "swap", TargetWeekOffset: 1, FromIndex: 0),
            new MoveScheduleDto(0, recipe.Id, 0, null, TargetWeekOffset: 1, FromIndex: 0),
            new MoveScheduleDto(0, recipe.Id, 1, "swap", FromIndex: 0, CookedDisposition: "reset"),
            new MoveScheduleDto(0, recipe.Id, 1, "tomorrow", FromIndex: 0, CookedDisposition: "preserve"),
        })
        {
            await Assert.ThrowsAsync<ArgumentException>(() => _movement.MoveScheduleEventAsync(invalid));
        }

        Assert.Equal(monday, _db.CalendarEvents.Single().Date);
        Assert.Empty(_db.WeeklyPlans);
    }

    [Fact]
    public async Task CloseExpiredVotingRounds_ClosesPastVotingOpenWeekWithoutCreatingSuggestions()
    {
        var pastMonday = new DateOnly(2026, 10, 5);
        var liked = new Recipe { Id = Guid.NewGuid(), Name = "Liked" };
        var cooked = new Recipe { Id = Guid.NewGuid(), Name = "Cooked" };
        var planned = new Recipe { Id = Guid.NewGuid(), Name = "Planned" };
        _db.Recipes.AddRange(liked, cooked, planned);
        _db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = liked.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like
        });
        _db.CalendarEvents.AddRange(
            new CalendarEvent { Id = Guid.NewGuid(), Date = pastMonday, Dishes = SupperDishTestHelpers.SingleDish(cooked.Id), Status = CalendarEventStatus.Cooked },
            new CalendarEvent { Id = Guid.NewGuid(), Date = pastMonday.AddDays(1), Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" },
            new CalendarEvent { Id = Guid.NewGuid(), Date = pastMonday.AddDays(2), Dishes = SupperDishTestHelpers.SingleDish(planned.Id), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(-1);
        var roundId = (await _service.GetScheduleAsync(-1)).VotingRoundId;
        Assert.NotNull(roundId);
        _publisherMock.Invocations.Clear();

        await _voting.CloseExpiredVotingRoundsAsync();

        var plan = await _db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == pastMonday);
        Assert.Equal(WeeklyPlanStatus.Locked, plan.Status);
        Assert.Equal(roundId, plan.LastClosedRoundId);
        Assert.Null(plan.VotingRoundId);
        Assert.Empty(_db.RecipeVotes);
        var state = await _db.VotingRoundStates.SingleAsync();
        Assert.Null(state.WeekStartDate);
        Assert.NotEqual(roundId, state.RoundId);
        var history = await _db.WeeklyHouseholdInterests.SingleAsync(x => x.WeekStartDate == pastMonday);
        Assert.Equal(liked.Id, history.RecipeId);
        Assert.Equal(1, history.PositiveCount);
        Assert.False(history.Selected);
        Assert.Equal(3, await _db.CalendarEvents.CountAsync());
        Assert.Equal(CalendarEventStatus.Cooked, (await _db.CalendarEvents.SingleAsync(e => e.Date == pastMonday)).Status);
        Assert.Equal(CalendarEventStatus.Skipped, (await _db.CalendarEvents.SingleAsync(e => e.Date == pastMonday.AddDays(1))).Status);
        Assert.Equal(CalendarEventStatus.Locked, (await _db.CalendarEvents.SingleAsync(e => e.Date == pastMonday.AddDays(2))).Status);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.Is<ScheduleDays>(s => s.WeekOffset == -1 && s.Locked), null), Times.Once);
        _publisherMock.Verify(p => p.PublishFillTheGapInvalidatedAsync(-1, pastMonday, null), Times.Once);
        _publisherMock.Verify(p => p.PublishAllSuggestionsInvalidatedAsync(), Times.Once);
    }

    [Fact]
    public async Task CloseExpiredVotingRounds_LeavesCurrentAndFutureVotingOpenWeeksUntouched()
    {
        await _voting.CloseExpiredVotingRoundsAsync();
        _publisherMock.VerifyNoOtherCalls();

        await _voting.OpenVotingAsync(0);
        _publisherMock.Invocations.Clear();
        await _voting.CloseExpiredVotingRoundsAsync();
        Assert.Equal(WeeklyPlanStatus.VotingOpen, (await _db.WeeklyPlans.SingleAsync()).Status);
        Assert.Equal(new DateOnly(2026, 10, 12), (await _db.VotingRoundStates.SingleAsync()).WeekStartDate);
        _publisherMock.VerifyNoOtherCalls();

        await _voting.LockScheduleAsync(0);
        await _voting.OpenVotingAsync(1);
        _publisherMock.Invocations.Clear();
        await _voting.CloseExpiredVotingRoundsAsync();
        Assert.Equal(WeeklyPlanStatus.VotingOpen, (await _db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == new DateOnly(2026, 10, 19))).Status);
        Assert.Equal(new DateOnly(2026, 10, 19), (await _db.VotingRoundStates.SingleAsync()).WeekStartDate);
        _publisherMock.VerifyNoOtherCalls();
    }

    [Fact]
    public async Task OpenVoting_AutoClosesExpiredPastWeekButStillConflictsWithFutureWeek()
    {
        var pastMonday = new DateOnly(2026, 10, 5);
        var currentMonday = new DateOnly(2026, 10, 12);
        var liked = new Recipe { Id = Guid.NewGuid(), Name = "Past liked" };
        _db.Recipes.Add(liked);
        _db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = liked.Id, FamilyMemberId = _factory.DefaultFamilyMemberId, Vote = VoteType.Like
        });
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(-1);
        var pastRoundId = (await _service.GetScheduleAsync(-1)).VotingRoundId;

        await _voting.OpenVotingAsync(0);

        var pastPlan = await _db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == pastMonday);
        Assert.Equal(WeeklyPlanStatus.Locked, pastPlan.Status);
        Assert.Equal(pastRoundId, pastPlan.LastClosedRoundId);
        Assert.Null(pastPlan.VotingRoundId);
        var currentPlan = await _db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == currentMonday);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, currentPlan.Status);
        Assert.NotEqual(pastRoundId, currentPlan.VotingRoundId);
        Assert.Equal(currentMonday, (await _db.VotingRoundStates.SingleAsync()).WeekStartDate);
        Assert.Empty(_db.RecipeVotes);
        Assert.Single(_db.WeeklyHouseholdInterests, x => x.WeekStartDate == pastMonday && x.RecipeId == liked.Id);

        await _voting.LockScheduleAsync(0);
        await _voting.OpenVotingAsync(1);
        await Assert.ThrowsAsync<VotingConflictException>(() => _voting.OpenVotingAsync(0));
    }
}
