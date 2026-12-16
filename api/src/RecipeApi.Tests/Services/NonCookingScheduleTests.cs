using RecipeApi.Tests.Infrastructure;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public class NonCookingScheduleTests : IDisposable
{
    private readonly RecipeDbContext _db = new(new DbContextOptionsBuilder<RecipeDbContext>()
        .UseTestDatabase(Guid.NewGuid().ToString()).Options);
    private readonly RecipeApi.Tests.Infrastructure.TestScheduleServices _service;
    private readonly ScheduleMovementService _movement;
    private readonly ScheduleAssignmentService _assignment;
    private readonly ScheduleVotingService _voting;
    private readonly DateOnly _monday = new(2026, 10, 12);

    public NonCookingScheduleTests()
    {
        var publisher = new Mock<IScheduleEventPublisher>();
        var clock = new FixedClock(new DateTimeOffset(2026, 10, 12, 12, 0, 0, TimeSpan.Zero));
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var coordinator = RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.For(_db);
        var grocery = RecipeApi.Tests.Infrastructure.TestGroceryRecomputeService.Create(_db, new AisleMapper(), clock, calendar, coordinator, publisher.Object);
        var readService = new ScheduleReadService(_db, clock, calendar, null, null, null);
        _service = RecipeApi.Tests.Infrastructure.TestScheduleService.Create(_db, publisher.Object, grocery, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _movement = new ScheduleMovementService(_db, NullLogger<ScheduleMovementService>.Instance, publisher.Object, grocery, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _assignment = new ScheduleAssignmentService(_db, NullLogger<ScheduleAssignmentService>.Instance, publisher.Object, grocery, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _voting = new ScheduleVotingService(_db, publisher.Object, clock, calendar, readService);
    }

    private static ValidationDto Plan(string kind, string? label = null, int status = 3) =>
        JsonSerializer.Deserialize<ValidationDto>(JsonSerializer.Serialize(new { status, nonCooking = new { kind, customLabel = label } }))!;

    private async Task<JsonElement> Day(int index = 0) => JsonSerializer.SerializeToElement((await _service.Read.GetScheduleAsync(0)).Days[index]);

    [Theory]
    [InlineData("order_in")]
    [InlineData("eating_out")]
    public async Task OptionalNote_PersistsTrimmedTextAndCanBeCleared(string kind)
    {
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind, "  Luigi’s  "));
        _db.ChangeTracker.Clear();
        Assert.Equal("Luigi’s", (await Day()).GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        Assert.Equal(kind, _db.CalendarEvents.Single().NonCookingKind);
        await Assert.ThrowsAsync<ArgumentException>(() => _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind, new string('x', 81))));
        Assert.Equal("Luigi’s", _db.CalendarEvents.Single().NonCookingLabel);
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind, "   "));
        Assert.Null(_db.CalendarEvents.Single().NonCookingLabel);
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind, string.Concat(Enumerable.Repeat("🍕", 80))));
        Assert.Equal(80, _db.CalendarEvents.Single().NonCookingLabel!.EnumerateRunes().Count());
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind));
        Assert.Null(_db.CalendarEvents.Single().NonCookingLabel);
    }

    [Fact]
    public async Task MysteryNight_SurvivesVotingLockAndExcludesAutomaticPlacement()
    {
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("mystery"));
        await _voting.OpenVotingAsync(0);
        await _voting.LockScheduleAsync(0);
        _db.ChangeTracker.Clear();
        var day = await Day();
        Assert.Equal("mystery", day.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(3, day.GetProperty("status").GetInt32());
        Assert.Empty(_db.CalendarEvents.Include(e => e.Dishes).Single().Dishes);
        Assert.Null(_db.CalendarEvents.Single().NonCookingLabel);
        Assert.DoesNotContain((await _service.Read.GetSmartDefaultsAsync(0)).OpenSlots, slot => slot.DayIndex == 0);
    }

    [Theory]
    [InlineData(WeeklyPlanStatus.Draft)]
    [InlineData(WeeklyPlanStatus.VotingOpen)]
    [InlineData(WeeklyPlanStatus.Locked)]
    public async Task CustomPlan_SurvivesReadVotingAndLock_InAllWeekStates(WeeklyPlanStatus state)
    {
        _db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = _monday, Status = state });
        await _db.SaveChangesAsync();
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", "  Supper at Grandma’s  "));
        await _voting.OpenVotingAsync(0);
        var opened = await _service.Read.GetScheduleAsync(0);
        await _voting.LockScheduleAsync(0, votingRoundId: opened.VotingRoundId);
        var day = await Day();
        Assert.Equal(3, day.GetProperty("status").GetInt32());
        Assert.Equal("Supper at Grandma’s", day.GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        Assert.Empty(_db.CalendarEvents.Include(e => e.Dishes).Single().Dishes);
    }

    [Theory]
    [InlineData("order_in", "Luigi’s")]
    [InlineData("eating_out", "Try the new café")]
    [InlineData("order_in", null)]
    [InlineData("eating_out", null)]
    [InlineData("mystery", null)]
    [InlineData("custom", "Emma’s birthday supper")]
    public async Task DragOntoPlan_SwapsSkippedPlanAndMessageToSource(string kind, string? label)
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta" });
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = _monday, Dishes = SupperDishTestHelpers.SingleDish(recipeId), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();
        await _service.Lifecycle.ValidateDayAsync("2026-10-13", Plan(kind, label));
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, FromIndex: 0));
        var source = await Day();
        Assert.Equal(3, source.GetProperty("status").GetInt32());
        if (kind == "mystery")
        {
            Assert.Equal("mystery", source.GetProperty("plan").GetProperty("kind").GetString());
            Assert.False(source.GetProperty("plan").TryGetProperty("notCooking", out _));
        }
        else
        {
            Assert.Equal("notCooking", source.GetProperty("plan").GetProperty("kind").GetString());
            Assert.Equal(kind, source.GetProperty("plan").GetProperty("notCooking").GetProperty("kind").GetString());
            Assert.Equal(label, source.GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        }
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(1)).HeadlineRecipeId());
        Assert.Equal("meal", (await Day(1)).GetProperty("plan").GetProperty("kind").GetString());
    }

    [Theory]
    [InlineData("custom", " ", 3)]
    [InlineData("unexpected", null, 3)]
    [InlineData("eating_out", "not applicable", 2)]
    [InlineData("mystery", "not applicable", 3)]
    [InlineData("custom", "Birthday", 2)]
    public async Task InvalidPlan_DoesNotMutate(string kind, string? label, int status)
    {
        await Assert.ThrowsAsync<ArgumentException>(() => _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan(kind, label, status)));
        Assert.Empty(_db.CalendarEvents);
    }

    [Fact]
    public async Task LabelLimit_CountsUnicodeScalarsAndRejectsOverlength()
    {
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", string.Concat(Enumerable.Repeat("🎂", 80))));
        await Assert.ThrowsAsync<ArgumentException>(() => _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", new string('x', 81))));
        Assert.Equal(string.Concat(Enumerable.Repeat("🎂", 80)), (await Day()).GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
    }

    [Fact]
    public async Task ExplicitAssignment_ClearsLabel_AndLegacyRequestPreservesIt()
    {
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", "Birthday supper"));
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", new ValidationDto(3));
        Assert.Equal("Birthday supper", (await Day()).GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        await _db.SaveChangesAsync();
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));
        Assert.Equal("meal", (await Day()).GetProperty("plan").GetProperty("kind").GetString());
    }

    [Fact]
    public async Task LegacySkippedPlan_ProjectsOrderInAndSurvivesBackupRoundTrip()
    {
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", new ValidationDto(3));
        Assert.Equal("order_in", (await Day()).GetProperty("plan").GetProperty("notCooking").GetProperty("kind").GetString());
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", "<Birthday>"));
        var restored = JsonSerializer.Deserialize<CalendarEvent>(JsonSerializer.Serialize(_db.CalendarEvents.Single()))!;
        _db.ChangeTracker.Clear();
        _db.CalendarEvents.RemoveRange(_db.CalendarEvents);
        await _db.SaveChangesAsync();
        _db.CalendarEvents.Add(restored);
        await _db.SaveChangesAsync();
        Assert.Equal("<Birthday>", (await Day()).GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
    }

    [Fact]
    public async Task NonCookingSave_CannotOverwriteRecipe()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta" });
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = _monday, Dishes = SupperDishTestHelpers.SingleDish(recipeId), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<NonCookingPlanConflictException>(() => _service.Lifecycle.ValidateDayAsync("2026-10-12", Plan("custom", "Birthday")));
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single().HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, _db.CalendarEvents.Single().Status);
    }

    [Fact]
    public async Task NonCookingSave_ExplicitReplaceRecipeAtomicallyReplacesPlannedMealAndProtectsCooked()
    {
        var recipeId = await AddRecipe(_monday);
        await _service.Lifecycle.ValidateDayAsync("2026-10-12", new ValidationDto(3, NonCooking: new NonCookingPlanDto("custom", "  Supper at Grandma's  "), ReplaceRecipe: true));
        var replaced = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday);
        Assert.Empty(replaced.Dishes);
        Assert.Equal(CalendarEventStatus.Skipped, replaced.Status);
        Assert.Equal("custom", replaced.NonCookingKind);
        Assert.Equal("Supper at Grandma's", replaced.NonCookingLabel);

        var cookedId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = cookedId, Name = "Soup" });
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = _monday.AddDays(1), Dishes = SupperDishTestHelpers.SingleDish(cookedId), Status = CalendarEventStatus.Cooked });
        await _db.SaveChangesAsync();
        await Assert.ThrowsAsync<NonCookingPlanConflictException>(() =>
            _service.Lifecycle.ValidateDayAsync("2026-10-13", new ValidationDto(3, NonCooking: new NonCookingPlanDto("eating_out"), ReplaceRecipe: true)));
        Assert.Equal(cookedId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(1)).HeadlineRecipeId());
    }

    [Fact]
    public async Task MoveDefer_WithSourceNonCookingPersistsNormalizedPlanAndRejectsMystery()
    {
        var recipeId = await AddRecipe(_monday);
        await Assert.ThrowsAsync<ArgumentException>(() => _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipeId, Intent: "defer", TargetWeekOffset: 1, SourceDate: _monday,
                SourceNonCooking: new NonCookingPlanDto("mystery"))));
        var result = await _movement.MoveScheduleEventAsync(
            new MoveScheduleDto(0, recipeId, Intent: "defer", TargetWeekOffset: 1, SourceDate: _monday,
                SourceNonCooking: new NonCookingPlanDto("custom", "  Supper at Grandma's  ")));
        Assert.NotNull(result);
        Assert.True(result.Moved);
        Assert.Equal(_monday.AddDays(7), result.DestinationDate);
        Assert.Equal(1, result.ScheduledWeekOffset);
        var source = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday);
        Assert.Empty(source.Dishes);
        Assert.Equal(CalendarEventStatus.Skipped, source.Status);
        Assert.Equal("custom", source.NonCookingKind);
        Assert.Equal("Supper at Grandma's", source.NonCookingLabel);
        var deferred = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(7));
        Assert.Equal(recipeId, deferred.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, deferred.Status);
    }

    [Fact]
    public async Task AllMarkedWeek_HasNoOpenSlotsOrRecipeSideEffects()
    {
        for (var i = 0; i < 7; i++) await _service.Lifecycle.ValidateDayAsync(_monday.AddDays(i).ToString("yyyy-MM-dd"), Plan("eating_out"));
        var defaults = await _service.Read.GetSmartDefaultsAsync(0);
        Assert.Empty(defaults.OpenSlots);
        Assert.Empty(defaults.PreSelectedRecipes);
        Assert.Empty(_db.RecipeVotes);
        Assert.Empty(_db.Recipes);
    }

    [Fact]
    public async Task Tomorrow_JumpsOverAnchoredCustomPlan()
    {
        var recipeId = await AddRecipe(_monday);
        await _service.Lifecycle.ValidateDayAsync("2026-10-13", Plan("custom", "Birthday"));
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "tomorrow", FromIndex: 0));
        Assert.Equal("Birthday", _db.CalendarEvents.Single(e => e.Date == _monday.AddDays(1)).NonCookingLabel);
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(2)).HeadlineRecipeId());
    }

    [Fact]
    public async Task RetiredPushIntent_RejectsWithoutMutatingCustomPlan()
    {
        var recipeId = await AddRecipe(_monday);
        await _service.Lifecycle.ValidateDayAsync("2026-10-13", Plan("custom", "Birthday"));
        await Assert.ThrowsAsync<ArgumentException>(() =>
            _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "push", FromIndex: 0)));
        Assert.Equal("Birthday", _db.CalendarEvents.Single(e => e.Date == _monday.AddDays(1)).NonCookingLabel);
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday).HeadlineRecipeId());
    }

    [Fact]
    public async Task Defer_LeavesOccupiedCustomPlanInPlace()
    {
        var recipeId = await AddRecipe(_monday);
        await _service.Lifecycle.ValidateDayAsync("2026-10-19", Plan("custom", "Grandma"));
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0));
        Assert.Equal("Grandma", _db.CalendarEvents.Single(e => e.Date == _monday.AddDays(7)).NonCookingLabel);
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(8)).HeadlineRecipeId());
    }

    [Fact]
    public async Task SundayDisplacement_ClearsMetadataOnExistingNextMondayTarget()
    {
        var displaced = await AddRecipe(_monday.AddDays(6));
        await _service.Lifecycle.ValidateDayAsync("2026-10-19", Plan("custom", "Grandma"));
        var replacement = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = replacement, Name = "Soup" });
        await _db.SaveChangesAsync();
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 6, replacement));
        var target = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == _monday.AddDays(7));
        Assert.Equal(displaced, target.HeadlineRecipeId());
        Assert.Null(target.NonCookingKind);
        Assert.Null(target.NonCookingLabel);
    }

    [Fact]
    public async Task GetSchedule_ProjectsExplicitSupperPlanForAllKinds()
    {
        var plannedRecipeId = Guid.NewGuid();
        var skippedRecipeId = Guid.NewGuid();
        _db.Recipes.AddRange(
            new Recipe
            {
                Id = plannedRecipeId,
                Name = "Lemon Chicken",
                Description = "Bright roast chicken",
                RawMetadata = "{\"@context\":\"https://schema.org\",\"@type\":\"Recipe\",\"recipeIngredient\":[\"1 whole chicken\",\"2 lemons\"]}",
                TotalTime = "PT45M",
                IsReady = true,
            },
            new Recipe
            {
                Id = skippedRecipeId,
                Name = "Leftover Soup",
                Description = "Warming soup",
                RawMetadata = "{\"@context\":\"https://schema.org\",\"@type\":\"Recipe\",\"recipeIngredient\":[\"2 cups broth\"]}",
                TotalTime = "PT20M",
                IsReady = true,
            });
        _db.CalendarEvents.AddRange(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday,
                Dishes = SupperDishTestHelpers.SingleDish(plannedRecipeId),
                Status = CalendarEventStatus.Planned,
                VoteCount = 3,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday.AddDays(1),
                Dishes = SupperDishTestHelpers.SingleDish(skippedRecipeId),
                Status = CalendarEventStatus.Skipped,
                VoteCount = 1,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday.AddDays(2),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = null,
                NonCookingLabel = null,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = _monday.AddDays(3),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "mystery",
                NonCookingLabel = null,
            });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        var recipeDay = await Day(0);
        Assert.Equal(0, recipeDay.GetProperty("status").GetInt32());
        Assert.True(recipeDay.TryGetProperty("plan", out var mealPlan), "Expected day 0 to include 'plan'.");
        Assert.Equal("meal", mealPlan.GetProperty("kind").GetString());
        var mealDishes = mealPlan.GetProperty("dishes");
        Assert.Equal(1, mealDishes.GetArrayLength());
        Assert.Equal("main", mealDishes[0].GetProperty("role").GetString());
        var mealRecipe = mealDishes[0].GetProperty("recipe");
        Assert.Equal(plannedRecipeId.ToString(), mealRecipe.GetProperty("id").GetString());
        Assert.Equal("Lemon Chicken", mealRecipe.GetProperty("name").GetString());
        Assert.Equal($"/api/recipes/{plannedRecipeId}/hero", mealRecipe.GetProperty("image").GetString());
        Assert.Equal(3, mealRecipe.GetProperty("voteCount").GetInt32());
        Assert.Equal(new[] { "1 whole chicken", "2 lemons" }, mealRecipe.GetProperty("ingredients").EnumerateArray().Select(x => x.GetString()).ToArray());
        Assert.Equal("Bright roast chicken", mealRecipe.GetProperty("description").GetString());
        Assert.Equal("PT45M", mealRecipe.GetProperty("totalTime").GetString());

        var legacySkippedDay = await Day(1);
        Assert.Equal(3, legacySkippedDay.GetProperty("status").GetInt32());
        Assert.True(legacySkippedDay.TryGetProperty("plan", out var legacyMealPlan), "Expected day 1 to include 'plan'.");
        Assert.Equal("meal", legacyMealPlan.GetProperty("kind").GetString());
        var legacyDishes = legacyMealPlan.GetProperty("dishes");
        Assert.Equal(1, legacyDishes.GetArrayLength());
        Assert.Equal("main", legacyDishes[0].GetProperty("role").GetString());
        Assert.Equal(skippedRecipeId.ToString(), legacyDishes[0].GetProperty("recipe").GetProperty("id").GetString());

        var orderInDay = await Day(2);
        Assert.Equal(3, orderInDay.GetProperty("status").GetInt32());
        Assert.True(orderInDay.TryGetProperty("plan", out var orderInPlan), "Expected day 2 to include 'plan'.");
        Assert.Equal("notCooking", orderInPlan.GetProperty("kind").GetString());
        var notCooking = orderInPlan.GetProperty("notCooking");
        Assert.Equal("order_in", notCooking.GetProperty("kind").GetString());
        Assert.True(!notCooking.TryGetProperty("customLabel", out var labelEl) || labelEl.ValueKind == JsonValueKind.Null);

        var mysteryDay = await Day(3);
        Assert.Equal(3, mysteryDay.GetProperty("status").GetInt32());
        Assert.True(mysteryDay.TryGetProperty("plan", out var mysteryPlan), "Expected day 3 to include 'plan'.");
        Assert.Equal("mystery", mysteryPlan.GetProperty("kind").GetString());
        Assert.False(mysteryPlan.TryGetProperty("notCooking", out _));
        Assert.False(mysteryPlan.TryGetProperty("customLabel", out _));

        var emptyDay = await Day(4);
        Assert.Equal(0, emptyDay.GetProperty("status").GetInt32());
        Assert.True(emptyDay.TryGetProperty("plan", out var emptyPlan), "Expected day 4 to include 'plan'.");
        Assert.Equal("empty", emptyPlan.GetProperty("kind").GetString());
        Assert.False(emptyPlan.TryGetProperty("dishes", out _));
        Assert.False(emptyPlan.TryGetProperty("notCooking", out _));
    }

    private async Task<Guid> AddRecipe(DateOnly date)
    {
        var id = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = id, Name = "Pasta" });
        _db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = date, Dishes = SupperDishTestHelpers.SingleDish(id), Status = CalendarEventStatus.Planned });
        await _db.SaveChangesAsync();
        return id;
    }

    public void Dispose() => _db.Dispose();
    private sealed class FixedClock(DateTimeOffset now) : IClock { public DateTimeOffset UtcNow => now; }
}
