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

namespace RecipeApi.Tests.Services;


public class ScheduleServiceMovementTests : ScheduleServiceTestBase
{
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
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Carrot supper",
            Ingredients = "[\"carrots\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildStructuredContent([("carrots", null, null)])
        };
        var existing = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Onion supper",
            Ingredients = "[\"onions\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildStructuredContent([("onions", null, null)])
        };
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
        var moved = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Move this",
            Ingredients = "[\"carrots\"]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildStructuredContent([("carrots", null, null)])
        };
        var malformed = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Existing bad metadata",
            RawMetadata = "[]",
            StructuredContent = RecipeApi.Tests.Integration.SupperServingsPostgresTests.BuildStructuredContent([])
        };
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
        var grocery = TestGroceryRecomputeService.Create(_db, _scope.ServiceProvider.GetRequiredService<AisleMapper>(),
            clock, calendar, checkCoordinator);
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
        var sunday = new DateOnly(2026, 10, 11); var recipe = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipe, Name = "First gap", Ingredients = "[]" });
        var source = new CalendarEvent { Id = Guid.NewGuid(), Date = sunday, Dishes = SupperDishTestHelpers.SingleDish(recipe) };
        var monday = new CalendarEvent { Id = Guid.NewGuid(), Date = sunday.AddDays(1), Dishes = SupperDishTestHelpers.SingleDish(recipe), Status = CalendarEventStatus.Locked, VoteCount = 7 };
        var sentinel = new CalendarEvent { Id = Guid.NewGuid(), Date = sunday.AddDays(3), Dishes = SupperDishTestHelpers.SingleDish(recipe) };
        _db.CalendarEvents.AddRange(source, monday, sentinel); await _db.SaveChangesAsync();
        using var cancellation = new CancellationTokenSource();
        _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), It.IsAny<string?>()))
            .Callback(() => cancellation.Cancel()).ThrowsAsync(new IOException("injected publication failure"));
        var result = await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipe, 0, "tomorrow", 1, 6), referenceWeekStartDate: new DateOnly(2026, 10, 5), ct: cancellation.Token);
        Assert.True(cancellation.IsCancellationRequested);
        Assert.NotNull(result); Assert.True(result.Moved); Assert.False(result.RefreshComplete);
        Assert.Equal(sunday.AddDays(1), source.Date); Assert.Equal(sunday.AddDays(2), monday.Date); Assert.Equal(7, monday.VoteCount); Assert.Equal(CalendarEventStatus.Locked, monday.Status);
        Assert.Equal(sunday.AddDays(3), sentinel.Date);
        _publisherMock.Verify(p => p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(), It.IsAny<DateOnly>(), It.IsAny<string?>()), Times.Exactly(2));
    }

    [Fact]
    public async Task TomorrowPush_CancellationBeforeCommitLeavesSourceUntouched()
    {
        var recipe = Guid.NewGuid(); var source = new CalendarEvent { Date = new(2026, 10, 11), Dishes = SupperDishTestHelpers.SingleDish(recipe) };
        _db.Recipes.Add(new Recipe { Id = recipe, Name = "Cancelled", Ingredients = "[]" }); _db.CalendarEvents.Add(source); await _db.SaveChangesAsync();
        using var cancellation = new CancellationTokenSource(); cancellation.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipe, 0, "tomorrow", 1, 6), referenceWeekStartDate: new DateOnly(2026, 10, 5), ct: cancellation.Token));
        Assert.Equal(new DateOnly(2026, 10, 11), source.Date);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), It.IsAny<string?>()), Times.Never);
    }

    [Fact]
    public async Task Should_Open_Voting_And_Create_WeeklyPlan()
    {
        await _voting.OpenVotingAsync(0);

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
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Test" });
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = memberId, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        await _voting.LockScheduleAsync(0);

        Assert.Empty(_db.RecipeVotes);
        var plan = _db.WeeklyPlans.FirstOrDefault();
        Assert.Equal(WeeklyPlanStatus.Locked, plan?.Status);
    }

    [Fact]
    public async Task Should_Update_LastCookedDate_On_Validation()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Test" };
        _db.Recipes.Add(recipe);
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = date, Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();

        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2));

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

        await CreateService(clock).Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2, lunchId));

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

        await CreateService(clock).Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2, recipeId));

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
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Locked,
            VoteCount = 4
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
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = sourceDate,
            Status = CalendarEventStatus.Skipped,
            VoteCount = 3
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
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = cookedDate,
            Status = CalendarEventStatus.Cooked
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

        await _service.Lifecycle.FinalizeOverdueMealsAsync();
        await _service.Lifecycle.FinalizeOverdueMealsAsync();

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
        if (laterCookedExists)
        {
            recipe.LastCookedDate = new DateTimeOffset(laterCookedDate.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
            _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Dishes = SupperDishTestHelpers.SingleDish(recipeId), Date = laterCookedDate, Status = CalendarEventStatus.Cooked });
        }
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = cookedDate,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        var service = CreateService(new FixedClock(new DateTimeOffset(2026, 5, 13, 12, 0, 0, TimeSpan.Zero)));

        var expected = new DateTimeOffset((laterCookedExists ? laterCookedDate : cookedDate).ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
        var publications = 0;
        _publisherMock.Setup(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), null)).Returns(async () =>
        {
            using var fresh = _factory.Services.CreateScope();
            var persisted = await fresh.ServiceProvider.GetRequiredService<RecipeDbContext>().Recipes.AsNoTracking().SingleAsync(r => r.Id == recipeId);
            Assert.Equal(expected, persisted.LastCookedDate);
            publications++;
        });
        await service.Lifecycle.FinalizeOverdueMealsAsync();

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
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = scheduledDate,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await CreateService(clock).Lifecycle.ValidateDayAsync(scheduledDate.ToString("yyyy-MM-dd"), new ValidationDto(2));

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
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = scheduledDate,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await CreateAssignmentService(clock).RemoveRecipeAsync(scheduledDate);

        _publisherMock.Verify(
            publisher => publisher.PublishWeekUpdatedAsync(
                It.Is<ScheduleDays>(schedule => schedule.WeekOffset == 0), null),
            Times.Once);
    }

}
