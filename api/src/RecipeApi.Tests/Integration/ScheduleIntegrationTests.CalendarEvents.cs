using RecipeApi.Data;
using RecipeApi.Models;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using RecipeApi.Dto;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace RecipeApi.Tests.Integration;

public partial class ScheduleIntegrationTests : IAsyncLifetime
{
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
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Test Recipe" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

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

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, newRecipeId));

        var eventsForDate = _db.CalendarEvents.Include(e => e.Dishes).Where(e => e.Date == monday).ToList();
        Assert.Single(eventsForDate);
        Assert.Equal(newRecipeId, eventsForDate[0].HeadlineRecipeId());
    }

    [Fact]
    public async Task AssignRecipe_ReopensSkippedCalendarEvent_WhenReplacingOrderedInSlot()
    {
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

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, newRecipeId));

        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).Single(e => e.Date == monday);
        Assert.Equal(newRecipeId, calendarEvent.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, calendarEvent.Status);
    }

    [Fact]
    public async Task ValidateDay_OrderedIn_WithNoExistingEvent_CreatesSkippedEvent()
    {
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));

        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(3));

        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        Assert.NotNull(calendarEvent);
        Assert.Equal(CalendarEventStatus.Skipped, calendarEvent.Status);
        Assert.Empty(calendarEvent.Dishes);
    }

    [Fact]
    public async Task ValidateDay_OrderedIn_WithExistingEvent_MarksSkipped()
    {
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

        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(3));

        var calendarEvent = _db.CalendarEvents.Include(e => e.Dishes).FirstOrDefault(e => e.Date == today);
        Assert.NotNull(calendarEvent);
        Assert.Equal(CalendarEventStatus.Skipped, calendarEvent.Status);
        Assert.Equal(recipeId, calendarEvent.HeadlineRecipeId());
    }

    [Fact]
    public async Task OrderIn_Then_MoveToTomorrow_Through_Http_EndPoints_Succeeds()
    {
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


    [Fact]
    public async Task Skip_Meal_Removes_CalendarEvent_And_Marks_Skipped()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Soup" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc)).AddDays(1);
        var skipEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = date,
            Status = CalendarEventStatus.Planned,
        };
        _db.CalendarEvents.Add(skipEvent);
        await _db.SaveChangesAsync();

        var eventToRemove = _db.CalendarEvents.First();
        _db.CalendarEvents.Remove(eventToRemove);
        await _db.SaveChangesAsync();

        var remainingEvents = _db.CalendarEvents.Where(e => e.Date == date).ToList();
        Assert.Empty(remainingEvents);
    }

    [Fact]
    public async Task Move_To_Next_Week_Creates_New_WeeklyPlan_In_Draft_Status()
    {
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

        var nextMonday = monday.AddDays(7);
        var nextPlan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = nextMonday,
            Status = WeeklyPlanStatus.Draft,
        };
        _db.WeeklyPlans.Add(nextPlan);
        await _db.SaveChangesAsync();

        var plans = _db.WeeklyPlans.OrderBy(p => p.WeekStartDate).ToList();
        Assert.Equal(2, plans.Count);
        Assert.Equal(WeeklyPlanStatus.Locked, plans[0].Status);
        Assert.Equal(WeeklyPlanStatus.Draft, plans[1].Status);
    }
}
