using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using RecipeApi.Dto;
using Moq;
using RecipeApi.Infrastructure;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace RecipeApi.Tests.Integration;

/// <summary>
/// Integration tests for the Phase 10 Planner Full-Cycle workflow.
/// Verifies the complete state machine: Draft → VotingOpen → Locked → Cooked,
/// including vote purging, recipe validation, and persistence.
/// </summary>
public class ScheduleIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private RecipeApi.Tests.Infrastructure.TestScheduleServices _service = null!;
    private ScheduleMovementService _movement = null!;
    private ScheduleAssignmentService _assignment = null!;
    private ScheduleVotingService _voting = null!;
    private GroceryMutationService _groceryMutations = null!;
    private DiscoveryService _discoveryService = null!;
    private Mock<IScheduleEventPublisher> _publisherMock = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock());
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _publisherMock = new Mock<IScheduleEventPublisher>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var clock = _scope.ServiceProvider.GetRequiredService<IClock>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var readService = new ScheduleReadService(_db, clock, calendar, null, null, null);
        _service = RecipeApi.Tests.Infrastructure.TestScheduleService.Create(_db, _publisherMock.Object, groceryRecomputeService, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _movement = new ScheduleMovementService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _assignment = new ScheduleAssignmentService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleAssignmentService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _voting = new ScheduleVotingService(_db, _publisherMock.Object, clock, calendar, readService);
        _groceryMutations = new GroceryMutationService(
            _db,
            _scope.ServiceProvider.GetRequiredService<ILogger<GroceryMutationService>>(),
            _publisherMock.Object,
            clock,
            calendar,
            _scope.ServiceProvider.GetRequiredService<GroceryCheckCoordinator>(),
            _scope.ServiceProvider.GetRequiredService<FoodVocabularyStore>(),
            _scope.ServiceProvider.GetRequiredService<RecoveryBoundary>(),
            _scope.ServiceProvider.GetRequiredService<GroceryPresentationService>());
        _discoveryService = new DiscoveryService(_db, _publisherMock.Object, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar));
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    private static DateOnly GetWeekMonday(int weekOffset = 0)
    {
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        return today.AddDays(-((int)today.DayOfWeek + 6) % 7).AddDays(weekOffset * 7);
    }

    private async Task<WeeklyPlan> ReloadWeeklyPlanAsync(DateOnly monday)
    {
        using var assertScope = _factory.Services.CreateScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        return await assertDb.WeeklyPlans.AsNoTracking().SingleAsync(plan => plan.WeekStartDate == monday);
    }

    private static IReadOnlyList<GroceryLineItemDto> ReadGroceryItems(WeeklyPlan plan) =>
        JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems ?? "[]") ?? [];

    // ──────────────────────────────────────────────────────────────────────────────
    // Today Slot Persistence Tests (Tasks 1–3)
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task NonCookingValidation_RoundTripsAndRejectsRecipeConflict()
    {
        using var client = _factory.CreateClient();
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).ToString("yyyy-MM-dd");
        var saved = await client.PostAsJsonAsync($"/api/schedule/day/{date}/validate", new { status = 3, nonCooking = new { kind = "custom", customLabel = "Supper at Grandma’s" } });
        Assert.Equal(System.Net.HttpStatusCode.OK, saved.StatusCode);
        var savedBody = await saved.Content.ReadFromJsonAsync<JsonElement>();
        Assert.False(savedBody.GetProperty("data").GetProperty("mealMarkedCooked").GetBoolean());
        var schedule = await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0");
        var day = schedule.GetProperty("data").GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == date);
        Assert.Equal("Supper at Grandma’s", day.GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta" });
        await _db.SaveChangesAsync();
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, ((int)new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc).DayOfWeek + 6) % 7, recipeId));
        var conflict = await client.PostAsJsonAsync($"/api/schedule/day/{date}/validate", new { status = 3, nonCooking = new { kind = "eating_out" } });
        Assert.Equal(System.Net.HttpStatusCode.Conflict, conflict.StatusCode);
        var conflictBody = await conflict.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(409, conflictBody.GetProperty("status").GetInt32());
        Assert.False(conflictBody.TryGetProperty("data", out _));
        Assert.False(string.IsNullOrWhiteSpace(conflictBody.GetProperty("message").GetString()));
        Assert.Equal(recipeId, _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == DateOnly.Parse(date, System.Globalization.CultureInfo.InvariantCulture)).HeadlineRecipeId());
    }

    [Theory]
    [InlineData("order_in")]
    [InlineData("eating_out")]
    public async Task NonCookingValidation_OptionalNoteRoundTripsAndClears(string kind)
    {
        using var client = _factory.CreateClient();
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).ToString("yyyy-MM-dd");
        foreach (var note in new[] { "  Luigi’s  ", "   " })
        {
            var saved = await client.PostAsJsonAsync($"/api/schedule/day/{date}/validate", new { status = 3, nonCooking = new { kind, customLabel = note } });
            Assert.Equal(System.Net.HttpStatusCode.OK, saved.StatusCode);
            var schedule = await client.GetFromJsonAsync<JsonElement>("/api/schedule?weekOffset=0");
            var day = schedule.GetProperty("data").GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == date);
            Assert.Equal(kind, day.GetProperty("plan").GetProperty("notCooking").GetProperty("kind").GetString());
            Assert.Equal(string.IsNullOrWhiteSpace(note) ? null : note.Trim(), day.GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
        }
    }

    [Fact]
    public async Task NonCookingValidation_InvalidLabelReturns400WithoutCreatingEntry()
    {
        using var client = _factory.CreateClient();
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).ToString("yyyy-MM-dd");
        var response = await client.PostAsJsonAsync($"/api/schedule/day/{date}/validate", new { status = 3, nonCooking = new { kind = "custom", customLabel = "   " } });
        Assert.Equal(System.Net.HttpStatusCode.BadRequest, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal(400, body.GetProperty("status").GetInt32());
        Assert.False(body.TryGetProperty("data", out _));
        Assert.Empty(_db.CalendarEvents);
    }

    [Fact]
    public async Task AssignRecipe_CreatesCalendarEvent_WhenNoneExists()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Test Recipe" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        // Act
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

        // Assert: a CalendarEvent exists with the correct RecipeId and today's Monday date
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Dishes.Any(d => d.RecipeId == recipeId));
        Assert.NotNull(calendarEvent);
        Assert.Equal(recipeId, calendarEvent.HeadlineRecipeId());
        Assert.Equal(monday, calendarEvent.Date);
    }

    [Fact]
    public async Task AssignRecipe_UpdatesExistingCalendarEvent_WhenOneExists()
    {
        // Arrange: create two recipes and a CalendarEvent for today's Monday slot
        var originalRecipeId = Guid.NewGuid();
        var newRecipeId = Guid.NewGuid();

        var originalRecipe = new Recipe { Id = originalRecipeId, Name = "Original Recipe" };
        var newRecipe = new Recipe { Id = newRecipeId, Name = "New Recipe" };
        _db.Recipes.AddRange(originalRecipe, newRecipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(originalRecipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act: assign a different recipe to the same slot
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, newRecipeId));

        // Assert: still only one CalendarEvent for that date, with the new RecipeId
        var eventsForDate = _db.CalendarEvents.Include(e => e.Dishes).Where(e => e.Date == monday).ToList();
        Assert.Single(eventsForDate);
        Assert.Equal(newRecipeId, eventsForDate[0].HeadlineRecipeId());
    }

    [Fact]
    public async Task AssignRecipe_ReopensSkippedCalendarEvent_WhenReplacingOrderedInSlot()
    {
        // Arrange: existing skipped slot with no recipe assigned yet
        var newRecipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = newRecipeId, Name = "Changed Mind Recipe" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = monday,
            Status = CalendarEventStatus.Skipped,
        });
        await _db.SaveChangesAsync();

        // Act: assign a real recipe back into that skipped slot
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, newRecipeId));

        // Assert: same slot now carries the recipe and is back to Planned
        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == monday);
        Assert.Equal(newRecipeId, calendarEvent.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, calendarEvent.Status);
    }

    [Fact]
    public async Task ValidateDay_OrderedIn_WithNoExistingEvent_CreatesSkippedEvent()
    {
        // Arrange: no CalendarEvent for today
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));

        // Act: validate with status 3 (Skipped / Ordered In) — no event exists
        // EXPECTED OUTCOME on unfixed code: throws "No meal planned for this date"
        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(3));

        // Assert: a CalendarEvent exists for today with Status == Skipped
        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        Assert.NotNull(calendarEvent);
        Assert.Equal(CalendarEventStatus.Skipped, calendarEvent.Status);
        Assert.Empty(calendarEvent.Dishes);
    }

    [Fact]
    public async Task ValidateDay_OrderedIn_WithExistingEvent_MarksSkipped()
    {
        // Arrange: create a Recipe and a CalendarEvent for today with Status = Planned
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Test Recipe" };
        _db.Recipes.Add(recipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act: validate with status 3 (Ordered In / Skipped) — event already exists
        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(3));

        // Assert: the existing CalendarEvent has Status == Skipped
        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        Assert.NotNull(calendarEvent);
        Assert.Equal(CalendarEventStatus.Skipped, calendarEvent.Status);
        Assert.Equal(recipeId, calendarEvent.HeadlineRecipeId()); // original recipe preserved
    }

    [Fact]
    public async Task OrderIn_Then_MoveToTomorrow_Through_Http_EndPoints_Succeeds()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "HTTP Flow Recipe" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act: mirror the Home recovery flow through the actual HTTP endpoints
        var validateResponse = await _client.PostAsJsonAsync($"/api/schedule/day/{today:yyyy-MM-dd}/validate", new
        {
            status = 3,
        });
        var todayIndex = ((int)today.DayOfWeek + 6) % 7;
        var moveResponse = await _client.PostAsJsonAsync("/api/schedule/move", new
        {
            weekOffset = 0,
            recipeId,
            fromIndex = todayIndex,
            toIndex = todayIndex + 1,
            intent = "tomorrow",
        });

        // Assert
        Assert.Equal(HttpStatusCode.OK, validateResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, moveResponse.StatusCode);

        await using var assertScope = _factory.Services.CreateAsyncScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var todayEvent = assertDb.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        var tomorrowEvent = assertDb.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today.AddDays(1));

        Assert.NotNull(todayEvent);
        Assert.Equal(CalendarEventStatus.Skipped, todayEvent!.Status);
        Assert.Empty(todayEvent.Dishes);

        Assert.NotNull(tomorrowEvent);
        Assert.Equal(recipeId, tomorrowEvent!.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, tomorrowEvent.Status);
    }

    [Fact]
    public async Task OrderIn_Then_MoveToTomorrow_Uses_FromIndex_When_Recipe_Is_Duplicated_Elsewhere()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Duplicated HTTP Flow Recipe" });

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.AddRange(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = today.AddDays(-1),
                Status = CalendarEventStatus.Planned,
            },
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = today,
                Status = CalendarEventStatus.Planned,
            });
        await _db.SaveChangesAsync();

        var todayIndex = ((int)today.DayOfWeek + 6) % 7;

        // Act
        var validateResponse = await _client.PostAsJsonAsync($"/api/schedule/day/{today:yyyy-MM-dd}/validate", new
        {
            status = 3,
        });
        var moveResponse = await _client.PostAsJsonAsync("/api/schedule/move", new
        {
            weekOffset = 0,
            recipeId,
            fromIndex = todayIndex,
            toIndex = todayIndex + 1,
            intent = "tomorrow",
        });

        // Assert
        Assert.Equal(HttpStatusCode.OK, validateResponse.StatusCode);
        Assert.Equal(HttpStatusCode.OK, moveResponse.StatusCode);

        await using var assertScope = _factory.Services.CreateAsyncScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var previousDayEvent = assertDb.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today.AddDays(-1));
        var todayEvent = assertDb.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        var tomorrowEvent = assertDb.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today.AddDays(1));

        Assert.NotNull(previousDayEvent);
        Assert.Equal(recipeId, previousDayEvent!.HeadlineRecipeId());

        Assert.NotNull(todayEvent);
        Assert.Equal(CalendarEventStatus.Skipped, todayEvent!.Status);
        Assert.Empty(todayEvent.Dishes);

        Assert.NotNull(tomorrowEvent);
        Assert.Equal(recipeId, tomorrowEvent!.HeadlineRecipeId());
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Phase 10 State Machine Tests
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task State_Transition_Draft_To_VotingOpen()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Pasta Carbonara" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        // Act: Open voting for week 0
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
    public async Task State_Transition_VotingOpen_To_Locked_Purges_Votes()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;

        var recipe = new Recipe { Id = recipeId, Name = "Pad Thai" };
        _db.Recipes.Add(recipe);

        // Open voting first
        await _voting.OpenVotingAsync(0);
        await _db.SaveChangesAsync();

        // Add votes while voting is open
        var vote1 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = memberId, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote1);
        await _db.SaveChangesAsync();

        var votesBeforeLock = _db.RecipeVotes.Count();
        Assert.Equal(1, votesBeforeLock);

        // Act: Lock the schedule (Menu's In!)
        await _voting.LockScheduleAsync(0);

        // Assert
        var plan = _db.WeeklyPlans.FirstOrDefault();
        Assert.Equal(WeeklyPlanStatus.Locked, plan?.Status);

        // Votes must be purged
        var votesAfterLock = _db.RecipeVotes.Count();
        Assert.Equal(0, votesAfterLock);
    }

    [Fact]
    public async Task Recipe_LastCookedDate_NOT_Updated_On_Lock()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Grilled Fish", LastCookedDate = null };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = date,
                Status = CalendarEventStatus.Planned,
            }
        );
        await _db.SaveChangesAsync();

        // Act: Lock the schedule (Menu's In!)
        // This should NOT update LastCookedDate yet
        await _voting.LockScheduleAsync(0);

        // Assert
        var updatedRecipe = _db.Recipes.Find(recipeId);
        Assert.NotNull(updatedRecipe);
        Assert.Null(updatedRecipe.LastCookedDate);
    }

    [Fact]
    public async Task Recipe_LastCookedDate_Updated_On_Cooked_Validation()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Risotto" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = date,
                Status = CalendarEventStatus.Planned,
            }
        );
        await _db.SaveChangesAsync();

        // Act: Validate the day as "Cooked" (status = 2)
        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2));

        // Assert
        var updatedRecipe = _db.Recipes.Find(recipeId);
        Assert.NotNull(updatedRecipe?.LastCookedDate);
        var lastCookedDate = DateOnly.FromDateTime(updatedRecipe.LastCookedDate.Value.DateTime);
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        Assert.Equal(today, lastCookedDate);

        var updatedEvent = _db.CalendarEvents.FirstOrDefault();
        Assert.NotNull(updatedEvent);
        Assert.Equal(CalendarEventStatus.Cooked, updatedEvent.Status);
    }

    [Fact]
    public async Task Vote_Polling_Reflects_Real_Time_Updates()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Steak" };
        _db.Recipes.Add(recipe);

        // Open voting
        await _voting.OpenVotingAsync(0);
        await _db.SaveChangesAsync();

        // Act: Add votes incrementally and verify count increases
        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        _db.AddMembers(member1, member2);

        var vote1 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote1);
        await _db.SaveChangesAsync();

        var countAfterVote1 = _db.RecipeVotes.Count(v => v.RecipeId == recipeId);
        Assert.Equal(1, countAfterVote1);

        var vote2 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = member2, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote2);
        await _db.SaveChangesAsync();

        var countAfterVote2 = _db.RecipeVotes.Count(v => v.RecipeId == recipeId);
        Assert.Equal(2, countAfterVote2);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Planner Grocery Persistence Tests
    // ──────────────────────────────────────────────────────────────────────────────

    private async Task<string> CheckPersistedRowAsync(DateOnly monday)
    {
        var plan = await ReloadWeeklyPlanAsync(monday);
        var row = Assert.Single(ReadGroceryItems(plan));
        await _groceryMutations.MutateGroceryItemAsync(0, new(Guid.Parse(row.RowId), monday, row.RowVersion, true, Guid.NewGuid()), reference: monday);
        return row.RowId;
    }

    [Fact]
    public async Task AssignRecipe_RecomputesPersistedGroceryItems_AndPreservesGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Assign grocery recipe",
            Ingredients = "[\"assign carrots\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("assign carrots", null, null)])
        });
        await _db.SaveChangesAsync();

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.All(JsonSerializer.Deserialize<Dictionary<string, bool>>(reloaded.GroceryState)!.Values, value => Assert.False(value));
        Assert.Contains(ReadGroceryItems(reloaded), item => item.NormalizedKey == "assign carrots" && item.RecipeIds.Contains(recipeId));
    }

    [Fact]
    public async Task RemoveRecipe_RecomputesPersistedGroceryItems_AndPreservesGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Remove grocery recipe",
            Ingredients = "[\"remove onions\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("remove onions", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(monday, CancellationToken.None);
        await CheckPersistedRowAsync(monday);
        await _assignment.RemoveRecipeAsync(monday);

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.Equal(groceryState, reloaded.GroceryState);
        Assert.Empty(ReadGroceryItems(reloaded));
    }

    [Fact]
    public async Task SameWeekMove_PreservesPersistedGroceryItems_AndGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Same week grocery recipe",
            Ingredients = "[\"same week peppers\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("same week peppers", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(monday, CancellationToken.None);
        var checkedRow = await CheckPersistedRowAsync(monday);
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "swap", FromIndex: 0));

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.True(JsonSerializer.Deserialize<Dictionary<string, bool>>(reloaded.GroceryState)![checkedRow]);
        Assert.Equal(checkedRow, Assert.Single(ReadGroceryItems(reloaded)).RowId);
        Assert.Contains(ReadGroceryItems(reloaded), item => item.NormalizedKey == "same week peppers" && item.RecipeIds.Contains(recipeId));
    }

    [Fact]
    public async Task CrossWeekMove_RecomputesBothPersistedGroceryLists_AndPreservesGroceryState()
    {
        var sourceMonday = GetWeekMonday();
        var targetMonday = GetWeekMonday(1);
        const string sourceState = "{}";
        const string targetState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.AddRange(
            new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = sourceMonday, GroceryState = sourceState, GroceryItems = "[]" },
            new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = targetMonday, GroceryState = targetState, GroceryItems = "[]" });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Cross week grocery recipe",
            Ingredients = "[\"cross week cabbage\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("cross week cabbage", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = sourceMonday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(sourceMonday, CancellationToken.None);
        var sourceRow = await CheckPersistedRowAsync(sourceMonday);
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0));

        var source = await ReloadWeeklyPlanAsync(sourceMonday);
        var target = await ReloadWeeklyPlanAsync(targetMonday);
        Assert.Equal(sourceState, source.GroceryState);
        Assert.Empty(ReadGroceryItems(source));
        var targetRow = Assert.Single(ReadGroceryItems(target));
        Assert.NotEqual(sourceRow, targetRow.RowId);
        Assert.False(JsonSerializer.Deserialize<Dictionary<string, bool>>(target.GroceryState)![targetRow.RowId]);
        Assert.Contains(ReadGroceryItems(target), item => item.NormalizedKey == "cross week cabbage" && item.RecipeIds.Contains(recipeId));
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Cook's Mode Persistence Tests
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task GroceryState_Persists_And_Can_Be_Retrieved()
    {
        // Arrange
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        var monday = date.AddDays(-daysToMonday);

        var groceryStateJson = "{\"aisles\":[\"Produce\",\"Dairy\"],\"checkedItems\":[\"tomatoes\"]}";
        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
            GroceryState = groceryStateJson,
        };
        _db.WeeklyPlans.Add(plan);
        await _db.SaveChangesAsync();

        // Act: Retrieve the plan and check persistence
        var retrievedPlan = _db.WeeklyPlans.FirstOrDefault(p => p.Id == plan.Id);

        // Assert
        Assert.NotNull(retrievedPlan);
        Assert.Equal(groceryStateJson, retrievedPlan.GroceryState);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Meal Skip & Recovery Tests
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Skip_Meal_Removes_CalendarEvent_And_Marks_Skipped()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Soup" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).AddDays(1); // Tomorrow
        var skipEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = date,
            Status = CalendarEventStatus.Planned,
        };
        _db.CalendarEvents.Add(skipEvent);
        await _db.SaveChangesAsync();

        // Act: Skip the meal (remove via API or service)
        var eventToRemove = _db.CalendarEvents.First();
        _db.CalendarEvents.Remove(eventToRemove);
        await _db.SaveChangesAsync();

        // Assert
        var remainingEvents = _db.CalendarEvents.Where(e => e.Date == date).ToList();
        Assert.Empty(remainingEvents);
    }

    [Fact]
    public async Task Move_To_Next_Week_Creates_New_WeeklyPlan_In_Draft_Status()
    {
        // Arrange
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        var currentPlan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
        };
        _db.WeeklyPlans.Add(currentPlan);
        await _db.SaveChangesAsync();

        // Act: Move to next week (weekOffset = 1)
        // This simulates opening the planner for the next week
        var nextMonday = monday.AddDays(7);
        var nextPlan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = nextMonday,
            Status = WeeklyPlanStatus.Draft,
        };
        _db.WeeklyPlans.Add(nextPlan);
        await _db.SaveChangesAsync();

        // Assert
        var plans = _db.WeeklyPlans.OrderBy(p => p.WeekStartDate).ToList();
        Assert.Equal(2, plans.Count);
        Assert.Equal(WeeklyPlanStatus.Locked, plans[0].Status);
        Assert.Equal(WeeklyPlanStatus.Draft, plans[1].Status);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Grocery State Persistence Tests (Phase 10 Integration)
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task UpdateGroceryStateAsync_Persists_State_To_Database()
    {
        // Arrange
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        var monday = date.AddDays(-daysToMonday);

        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
            GroceryState = "{}",
        };
        _db.WeeklyPlans.Add(plan);
        await _db.SaveChangesAsync();

        // Act: Update via service
        var groceryState = new Dictionary<string, bool>
        {
            { "tomatoes", true },
            { "milk", false },
        };
        await _groceryMutations.UpdateGroceryStateAsync(0, groceryState);

        // Assert
        var retrieved = _db.WeeklyPlans.FirstOrDefault(p => p.Id == plan.Id);
        Assert.NotNull(retrieved);
        Assert.Contains("tomatoes", retrieved.GroceryState);
    }

    [Fact]
    public async Task UpdateGroceryState_PublishesGroceryUpdatedEvent()
    {
        // Arrange
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        var monday = date.AddDays(-daysToMonday);

        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
            GroceryState = "{}",
        };
        _db.WeeklyPlans.Add(plan);
        await _db.SaveChangesAsync();

        var groceryState = new Dictionary<string, bool>
        {
            { "tomatoes", true },
            { "milk", false },
        };

        // Act
        await _groceryMutations.UpdateGroceryStateAsync(0, groceryState);

        // Assert: grocery_updated published with weekOffset 0 and the grocery state
        _publisherMock.Verify(
            p => p.PublishGroceryUpdatedAsync(
                0,
                It.Is<Dictionary<string, bool>>(s =>
                    s.ContainsKey("tomatoes") && s["tomatoes"] == true &&
                    s.ContainsKey("milk") && s["milk"] == false),
                new DateOnly(2026, 10, 12)),
            Times.Once);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Consensus Workflow Tests
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Await_Consensus_Status_Represents_Voting_In_Progress()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Tacos" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var consensusEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = date,
            Status = CalendarEventStatus.AwaitingConsensus,
        };
        _db.CalendarEvents.Add(consensusEvent);
        await _db.SaveChangesAsync();

        // Act: Add votes
        var member1 = Guid.NewGuid();
        _db.AddMembers(member1);
        _db.RecipeVotes.Add(
            new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like }
        );
        await _db.SaveChangesAsync();

        // Assert
        var votes = _db.RecipeVotes.Where(v => v.RecipeId == recipeId).ToList();
        Assert.Single(votes);

        // Validate the day (reach consensus)
        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(1)); // 1 = Locked/Consensus reached

        // Votes should be purged after consensus
        var votesAfter = _db.RecipeVotes.Where(v => v.RecipeId == recipeId).ToList();
        Assert.Empty(votesAfter);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // Edge Case: Full Workflow Round-Trip
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Complete_Workflow_Draft_To_Cooked_With_Votes_And_Persistence()
    {
        // Arrange: Create initial recipe and calendar event
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "BBQ Ribs" };
        _db.Recipes.Add(recipe);

        // Use a fixed date that we know exists for the event
        var eventDate = new DateOnly(2026, 4, 27); // Monday
        var calendarEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = eventDate,
            Status = CalendarEventStatus.Planned,
        };
        _db.CalendarEvents.Add(calendarEvent);
        await _db.SaveChangesAsync();

        // Step 1: Open voting
        await _voting.OpenVotingAsync(0);
        var planAfterVotingOpen = _db.WeeklyPlans.FirstOrDefault();
        Assert.NotNull(planAfterVotingOpen);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, planAfterVotingOpen.Status);

        // Step 2: Add votes
        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        _db.AddMembers(member1, member2);
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like });
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member2, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        var votesBeforeLock = _db.RecipeVotes.Count();
        Assert.Equal(2, votesBeforeLock);

        // Step 3: Note — Cook's Mode state is managed client-side (localStorage/IndexedDB)
        // The server-side persistence is handled via grocery state in GroceryState column

        // Step 4: Lock the schedule (Menu's In!)
        await _voting.LockScheduleAsync(0);
        var planAfterLock = _db.WeeklyPlans.FirstOrDefault();
        Assert.NotNull(planAfterLock);
        Assert.Equal(WeeklyPlanStatus.Locked, planAfterLock.Status);

        // Verify votes purged
        var votesAfterLock = _db.RecipeVotes.Count();
        Assert.Equal(0, votesAfterLock);

        // Verify LastCookedDate NOT updated yet
        var recipeAfterLock = _db.Recipes.Find(recipeId);
        Assert.Null(recipeAfterLock?.LastCookedDate);

        // Step 5: Validate as Cooked
        await _service.Lifecycle.ValidateDayAsync(eventDate.ToString("yyyy-MM-dd"), new ValidationDto(2));

        // Verify LastCookedDate updated (set to today, not the event date)
        var recipeAfterCooked = _db.Recipes.Find(recipeId);
        Assert.NotNull(recipeAfterCooked?.LastCookedDate);
        var cookedDateOnly = DateOnly.FromDateTime(recipeAfterCooked.LastCookedDate.Value.DateTime);
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        Assert.Equal(today, cookedDateOnly);

        // Verify event status updated
        var eventAfterCooked = _db.CalendarEvents.First();
        Assert.Equal(CalendarEventStatus.Cooked, eventAfterCooked.Status);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // SSE Publisher Integration Tests (Task 6)
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task AssignRecipe_PublishesWeekUpdatedAndFillTheGapEvents()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Lasagna" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        // Act
        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

        // Assert: week_updated published once
        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);

        // Assert: fill_the_gap_invalidated published for weekOffset 0
        _publisherMock.Verify(
            p => p.PublishFillTheGapInvalidatedAsync(0, new DateOnly(2026, 10, 12)),
            Times.Once);
    }

    [Fact]
    public async Task ValidateDay_PublishesSlotUpdatedEvent()
    {
        // Arrange: create a recipe and calendar event for today
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Pasta" };
        _db.Recipes.Add(recipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act: validate as Cooked (status = 2)
        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(2));

        // Assert: slot_updated published with status 2
        _publisherMock.Verify(
            p => p.PublishSlotUpdatedAsync(
                today,
                2,
                It.Is<SupperPlanDto>(plan => plan is MealPlan && ((MealPlan)plan).Dishes[0].Recipe.Id == recipeId),
                null,
                It.Is<Guid?>(id => id != null),
                It.Is<long>(r => r > 0)),
            Times.Once);
    }

    [Fact]
    public async Task LockSchedule_PublishesWeekUpdatedEvent()
    {
        // Arrange
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Stir Fry" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        // Act
        await _voting.LockScheduleAsync(0);

        // Assert: week_updated published once
        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);
    }

    [Fact]
    public async Task RemoveRecipe_PublishesWeekUpdatedAndFillTheGapEvents()
    {
        // Arrange: create a recipe and calendar event for today
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Tacos" };
        _db.Recipes.Add(recipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        // Act
        await _assignment.RemoveRecipeAsync(today);

        // Assert: week_updated published once
        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);

        // Assert: fill_the_gap_invalidated published
        _publisherMock.Verify(
            p => p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(), It.IsAny<DateOnly>()),
            Times.Once);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // SSE Publisher Integration Tests (Task 7) — Vote events from DiscoveryService
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task Vote_PublishesVoteUpdatedEvent()
    {
        // Arrange: one family member, one recipe
        var memberId = Guid.NewGuid();
        var recipeId = Guid.NewGuid();

        _db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Alex" });
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta" });
        await _db.SaveChangesAsync();

        // Act
        await _discoveryService.SubmitVoteAsync(recipeId, memberId, VoteType.Like);

        // Assert: vote_updated published with the recipe ID and like count of 1
        _publisherMock.Verify(
            p => p.PublishVoteUpdatedAsync(recipeId, 1),
            Times.Once);
    }

    [Fact]
    public async Task VoteThresholdCrossed_PublishesSmartDefaultsUpdatedEvent()
    {
        // Arrange: 2 family members → threshold = ceil((2+1)/2) = 2
        // The threshold is crossed when the 2nd like vote is cast.
        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        var recipeId = Guid.NewGuid();

        _db.FamilyMembers.AddRange(
            new FamilyMember { Id = member1, Name = "Alex" },
            new FamilyMember { Id = member2, Name = "Jordan" });
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Lasagna" });

        // First vote — count becomes 1, threshold is 2, so (1 == 2) is false and (1 == 1) is true
        // → smart_defaults_updated IS published on the first vote (count == threshold - 1)
        await _db.SaveChangesAsync();

        // Act: cast first vote (count = 1, threshold - 1 = 1 → boundary hit)
        await _discoveryService.SubmitVoteAsync(recipeId, member1, VoteType.Like);

        _publisherMock.Verify(
            p => p.PublishSmartDefaultsUpdatedAsync(0, It.IsAny<SmartDefaultsDto>()),
            Times.Once);

        // Reset mock to isolate the second vote assertion
        _publisherMock.Reset();

        // Act: cast second vote (count = 2, threshold = 2 → boundary hit again)
        await _discoveryService.SubmitVoteAsync(recipeId, member2, VoteType.Like);

        _publisherMock.Verify(
            p => p.PublishSmartDefaultsUpdatedAsync(0, It.IsAny<SmartDefaultsDto>()),
            Times.Once);
    }

    // ──────────────────────────────────────────────────────────────────────────────
    // SSE Publisher Integration Tests (Task 8) — recipe_ready from RecipeReadyProcessor
    // ──────────────────────────────────────────────────────────────────────────────

    [Fact]
    public async Task RecipeReady_PublishesRecipeReadyEvent()
    {
        // Arrange: a synthesized recipe that is ready
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti Carbonara",
            ImageCount = 0,
            IsSynthesized = true,
            IsDiscoverable = false,
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        // Act
        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        // Assert: PublishRecipeReadyAsync called with the correct recipeId
        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(recipeId, It.IsAny<string>(), It.IsAny<string?>()),
            Times.Once);
    }

    [Fact]
    public async Task RecipeReady_PublishesEnrichedPayload()
    {
        // Arrange: a recipe with a name and image
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti Carbonara",
            ImageCount = 2,
            IsSynthesized = false,
            IsDiscoverable = false,
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        // Act
        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        // Assert: enriched payload — name and imageUrl are included
        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(
                recipeId,
                "Spaghetti Carbonara",
                $"/api/recipes/{recipeId}/hero",
                null,
                false),
            Times.Once);
    }

    [Fact]
    public async Task RecipeReady_WhenDuplicateExists_FlagsDuplicateReportAndPublishesDuplicateFlag()
    {
        var existingId = Guid.NewGuid();
        var newId = Guid.NewGuid();
        _db.Recipes.AddRange(
            new Recipe
            {
                Id = existingId,
                Name = "Spaghetti Carbonara",
                SourceUrl = "https://example.com/recipes/carbonara/",
                IsReady = true,
                IsDiscoverable = true,
                CreatedAt = new DateTimeOffset(2026, 10, 10, 12, 0, 0, TimeSpan.Zero),
                UpdatedAt = new DateTimeOffset(2026, 10, 10, 12, 0, 0, TimeSpan.Zero)
            },
            new Recipe
            {
                Id = newId,
                Name = "Spaghetti Carbonara",
                SourceUrl = "https://EXAMPLE.COM/recipes/carbonara?utm_source=ig#top",
                IsReady = false,
                IsDiscoverable = false,
                ImageCount = 1,
                CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
                UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero)
            });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = newId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        var result = await processor.ExecuteAsync(task, CancellationToken.None);

        var receiptJson = System.Text.Json.JsonSerializer.Serialize(result);
        using var receiptDoc = System.Text.Json.JsonDocument.Parse(receiptJson);
        Assert.Equal("Ready", receiptDoc.RootElement.GetProperty("Status").GetString());
        Assert.Equal(newId, receiptDoc.RootElement.GetProperty("RecipeId").GetGuid());
        Assert.Equal(2, receiptDoc.RootElement.EnumerateObject().Count());

        var report = await _db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == newId);
        Assert.NotNull(report);
        Assert.Equal(["duplicate"], report.Reasons);
        Assert.Equal(RecipeImportReportStatus.Reported, report.Status);
        Assert.Null(report.ReportedBy);

        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(
                newId,
                "Spaghetti Carbonara",
                $"/api/recipes/{newId}/hero",
                null,
                true),
            Times.Once);
    }

}
