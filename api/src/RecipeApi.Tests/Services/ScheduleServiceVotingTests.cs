using Microsoft.EntityFrameworkCore;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;
using RecipeApi.Dto;
using Moq;

namespace RecipeApi.Tests.Services;


public class ScheduleServiceVotingTests : ScheduleServiceTestBase
{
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
        await _service.Lifecycle.ValidateDayAsync(monday.ToString("yyyy-MM-dd"), new ValidationDto(3));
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
        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(1));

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
        var result = await _service.Read.GetScheduleAsync(0);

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
        var result = await _service.Read.GetScheduleAsync(0);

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
        var roundId = (await _service.Read.GetScheduleAsync(-1)).VotingRoundId;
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
        var pastRoundId = (await _service.Read.GetScheduleAsync(-1)).VotingRoundId;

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
