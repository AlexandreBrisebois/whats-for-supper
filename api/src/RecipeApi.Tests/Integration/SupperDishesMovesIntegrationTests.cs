using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class SupperDishesMovesIntegrationTests : IAsyncLifetime
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-14T12:00:00Z"); // Wednesday 2026-10-14
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Wednesday = new(2026, 10, 14);
    private static readonly DateOnly Thursday = new(2026, 10, 15);
    private static readonly DateOnly Friday = new(2026, 10, 16);
    private static readonly DateOnly Saturday = new(2026, 10, 17);
    private static readonly DateOnly Sunday = new(2026, 10, 18);
    private static readonly DateOnly NextMonday = new(2026, 10, 19);

    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private Mock<IScheduleEventPublisher> _publisherMock = null!;

    public async Task InitializeAsync()
    {
        _publisherMock = new Mock<IScheduleEventPublisher>();
        _factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new TestClock(FixedUtc),
            new() { ["Calendar:TimeZone"] = "UTC" },
            configureServices: services =>
            {
                services.AddScoped<IScheduleEventPublisher>(_ => _publisherMock.Object);
            });
        _client = _factory.CreateAuthenticatedClient();
        _client.DefaultRequestHeaders.Add("X-SSE-Connection-ID", "conn-moves-1");
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<Recipe> SeedRecipeAsync(string name, string[]? mealTypes = null)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            MealTypes = mealTypes ?? ["Supper"],
            Servings = 4,
            IsReady = true,
            IsDiscoverable = true,
            Ingredients = "[]",
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        return recipe;
    }

    private async Task<Guid> SeedThreeDishSupperAsync(DateOnly date, Recipe main, Recipe side, Recipe dessert)
    {
        var dayIndex = ((int)date.DayOfWeek + 6) % 7;
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        await schedule.AssignRecipeAsync(new AssignScheduleDto(0, dayIndex, main.Id), referenceWeekStartDate: Monday);
        var occId = (await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == date)).Id;

        var r1 = await _client.PutAsJsonAsync($"/api/schedule/day/{date:yyyy-MM-dd}/dishes/{side.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
        var r2 = await _client.PutAsJsonAsync($"/api/schedule/day/{date:yyyy-MM-dd}/dishes/{dessert.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
        return occId;
    }

    private async Task<JsonElement> GetDayAsync(int weekOffset, DateOnly date)
    {
        var resp = await _client.GetAsync($"/api/schedule?weekOffset={weekOffset}&referenceWeekStartDate={Monday:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        var days = (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("days");
        return days.EnumerateArray().Single(d => d.GetProperty("date").GetString() == date.ToString("yyyy-MM-dd"));
    }

    private static (Guid Id, string Role)[] ReadDishes(JsonElement day)
    {
        var plan = day.GetProperty("plan");
        if (plan.GetProperty("kind").GetString() != "meal") return [];
        return plan.GetProperty("dishes").EnumerateArray()
            .Select(d => (d.GetProperty("recipe").GetProperty("id").GetGuid(), d.GetProperty("role").GetString()!))
            .ToArray();
    }

    [Fact]
    public async Task SameWeekSwap_ThreeDishSupper_OntoEmpty_OntoTacos_OntoOrderIn_CarriesAllDishesAndLeavesNoOrphans()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var tacos = await SeedRecipeAsync("Tacos", ["Supper"]);

        await SeedThreeDishSupperAsync(Thursday, lasagna, caesar, tiramisu);
        var expected = new[] { (lasagna.Id, "main"), (caesar.Id, "side"), (tiramisu.Id, "dessert") };

        // 1. Swap onto empty Friday (3 -> 4)
        var swapEmpty = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 3,
            toIndex = 4,
            intent = "swap",
        });
        Assert.Equal(HttpStatusCode.OK, swapEmpty.StatusCode);
        Assert.Equal(expected, ReadDishes(await GetDayAsync(0, Friday)));
        Assert.Equal("empty", (await GetDayAsync(0, Thursday)).GetProperty("plan").GetProperty("kind").GetString());

        // 2. Seed Tacos on Saturday and swap Friday <-> Saturday (4 -> 5)
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        await schedule.AssignRecipeAsync(new AssignScheduleDto(0, 5, tacos.Id), referenceWeekStartDate: Monday);

        var swapTacos = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 4,
            toIndex = 5,
            intent = "swap",
        });
        Assert.Equal(HttpStatusCode.OK, swapTacos.StatusCode);
        Assert.Equal(expected, ReadDishes(await GetDayAsync(0, Saturday)));
        Assert.Equal(new[] { (tacos.Id, "main") }, ReadDishes(await GetDayAsync(0, Friday)));

        // 3. Seed Order In on Sunday and swap Saturday <-> Sunday (5 -> 6)
        var orderInResp = await _client.PostAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/validate", new
        {
            status = 3,
            nonCooking = new { kind = "order_in" },
        });
        Assert.Equal(HttpStatusCode.OK, orderInResp.StatusCode);

        var swapOrderIn = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 5,
            toIndex = 6,
            intent = "swap",
        });
        Assert.Equal(HttpStatusCode.OK, swapOrderIn.StatusCode);
        Assert.Equal(expected, ReadDishes(await GetDayAsync(0, Sunday)));
        var satAfter = await GetDayAsync(0, Saturday);
        Assert.Equal("notCooking", satAfter.GetProperty("plan").GetProperty("kind").GetString());

        // Verify zero orphaned supper_dishes on Saturday's Order In row in DB
        _db.ChangeTracker.Clear();
        var satEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Saturday);
        Assert.Empty(satEvent.Dishes);
    }

    [Fact]
    public async Task MoveToTomorrow_InPlaceAndLeavingOrderInBehind_CarriesAllThreeDishes()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var expected = new[] { (lasagna.Id, "main"), (caesar.Id, "side"), (tiramisu.Id, "dessert") };

        await SeedThreeDishSupperAsync(Wednesday, lasagna, caesar, tiramisu);

        // 1. In-place Move to Tomorrow (Wednesday -> Thursday)
        var moveInPlace = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 2,
            toIndex = 3,
            intent = "tomorrow",
        });
        Assert.Equal(HttpStatusCode.OK, moveInPlace.StatusCode);
        Assert.Equal(expected, ReadDishes(await GetDayAsync(0, Thursday)));
        Assert.Equal("empty", (await GetDayAsync(0, Wednesday)).GetProperty("plan").GetProperty("kind").GetString());

        // 2. Move to Tomorrow leaving Order In behind (Thursday -> Friday)
        var moveOrderIn = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 3,
            toIndex = 4,
            intent = "tomorrow",
            sourceNonCooking = new { kind = "order_in" },
        });
        Assert.Equal(HttpStatusCode.OK, moveOrderIn.StatusCode);
        Assert.Equal(expected, ReadDishes(await GetDayAsync(0, Friday)));
        Assert.Equal("notCooking", (await GetDayAsync(0, Thursday)).GetProperty("plan").GetProperty("kind").GetString());

        _db.ChangeTracker.Clear();
        var thuEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Thursday);
        Assert.Empty(thuEvent.Dishes);
    }

    [Fact]
    public async Task SaveForNextWeek_InPlaceAndLeavingOrderInBehind_CarriesAllThreeDishesAndNamesWholeMeal()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var expected = new[] { (lasagna.Id, "main"), (caesar.Id, "side"), (tiramisu.Id, "dessert") };

        // 1. In-place defer from Thursday -> NextMonday
        await SeedThreeDishSupperAsync(Thursday, lasagna, caesar, tiramisu);
        var deferInPlace = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 3,
            intent = "defer",
            targetWeekOffset = 1,
        });
        Assert.Equal(HttpStatusCode.OK, deferInPlace.StatusCode);
        var deferBody = (await deferInPlace.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data");
        Assert.Contains("Homemade Lasagna + 2 dishes", deferBody.GetProperty("message").GetString());
        Assert.Equal(expected, ReadDishes(await GetDayAsync(1, NextMonday)));
        Assert.Equal("empty", (await GetDayAsync(0, Thursday)).GetProperty("plan").GetProperty("kind").GetString());

        // 2. Defer leaving Order In behind from Friday -> NextTuesday
        var pasta = await SeedRecipeAsync("Pesto Pasta", ["Supper"]);
        var garlicBread = await SeedRecipeAsync("Garlic Bread", ["Sides"]);
        var gelato = await SeedRecipeAsync("Gelato", ["Dessert"]);
        await SeedThreeDishSupperAsync(Friday, pasta, garlicBread, gelato);

        var deferOrderIn = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = pasta.Id,
            weekOffset = 0,
            fromIndex = 4,
            intent = "defer",
            targetWeekOffset = 1,
            sourceNonCooking = new { kind = "order_in" },
        });
        Assert.Equal(HttpStatusCode.OK, deferOrderIn.StatusCode);
        var nextTuesday = NextMonday.AddDays(1);
        Assert.Equal(
            new[] { (pasta.Id, "main"), (garlicBread.Id, "side"), (gelato.Id, "dessert") },
            ReadDishes(await GetDayAsync(1, nextTuesday)));
        Assert.Equal("notCooking", (await GetDayAsync(0, Friday)).GetProperty("plan").GetProperty("kind").GetString());

        _db.ChangeTracker.Clear();
        var friEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Friday);
        Assert.Empty(friEvent.Dishes);
    }

    [Fact]
    public async Task SundayAssignCarryForward_MovesAllDishesToMonday_AndValidateReplaceRecipe_ClearsDishesAndRecalculatesLastCooked()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var roast = await SeedRecipeAsync("Roast Chicken", ["Supper"]);

        await SeedThreeDishSupperAsync(Sunday, lasagna, caesar, tiramisu);

        // Replace Sunday with Roast Chicken -> carries all 3 dishes to NextMonday
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        var displaced = await schedule.AssignRecipeAsync(new AssignScheduleDto(0, 6, roast.Id), referenceWeekStartDate: Monday);
        Assert.NotNull(displaced);
        Assert.Equal(lasagna.Id, displaced!.Id);

        Assert.Equal(new[] { (roast.Id, "main") }, ReadDishes(await GetDayAsync(0, Sunday)));
        Assert.Equal(
            new[] { (lasagna.Id, "main"), (caesar.Id, "side"), (tiramisu.Id, "dessert") },
            ReadDishes(await GetDayAsync(1, NextMonday)));

        // Mark Tiramisu prepared on NextMonday and replace NextMonday with Order In via ValidateDayAsync (replaceRecipe: true)
        _db.ChangeTracker.Clear();
        var nextMonEvt = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == NextMonday);
        var tiramisuDish = nextMonEvt.Dishes.Single(d => d.RecipeId == tiramisu.Id);
        var preparedUtc = DateTimeOffset.Parse("2026-10-16T18:00:00Z");
        tiramisuDish.PreparedOn = Friday;
        tiramisuDish.PreparedAtUtc = preparedUtc;
        var tiramisuRecipe = await _db.Recipes.SingleAsync(r => r.Id == tiramisu.Id);
        tiramisuRecipe.LastCookedDate = preparedUtc;
        await _db.SaveChangesAsync();

        var replaceResp = await _client.PostAsJsonAsync($"/api/schedule/day/{NextMonday:yyyy-MM-dd}/validate", new
        {
            status = 3,
            replaceRecipe = true,
            nonCooking = new { kind = "order_in" },
        });
        Assert.Equal(HttpStatusCode.OK, replaceResp.StatusCode);

        _db.ChangeTracker.Clear();
        var monAfter = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == NextMonday);
        Assert.Empty(monAfter.Dishes);
        var tiramisuAfter = await _db.Recipes.AsNoTracking().SingleAsync(r => r.Id == tiramisu.Id);
        Assert.Null(tiramisuAfter.LastCookedDate);
    }

    [Fact]
    public async Task DeferPartlyPreparedSupper_PreserveKeepsPreparedDish_ResetClearsAndRecalculatesLastCooked()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var preparedUtc = DateTimeOffset.Parse("2026-10-16T18:00:00Z");

        // Case 1: Preserve keeps Tiramisu prepared on Saturday -> NextMonday
        var satOccId = await AssignSingleAndAddDessertAsync(Saturday, lasagna, tiramisu, preparedUtc);

        var deferPreserve = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 0,
            fromIndex = 5,
            intent = "defer",
            targetWeekOffset = 1,
            cookedDisposition = "preserve",
        });
        Assert.Equal(HttpStatusCode.OK, deferPreserve.StatusCode);

        var nextMonDay = await GetDayAsync(1, NextMonday);
        var nextMonDishes = nextMonDay.GetProperty("plan").GetProperty("dishes").EnumerateArray().ToArray();
        Assert.Equal(2, nextMonDishes.Length);
        Assert.Equal(JsonValueKind.Null, nextMonDishes[0].GetProperty("preparation").ValueKind);
        Assert.Equal(Friday.ToString("yyyy-MM-dd"), nextMonDishes[1].GetProperty("preparation").GetProperty("preparedOn").GetString());
        _db.ChangeTracker.Clear();
        Assert.Equal(preparedUtc, (await _db.Recipes.AsNoTracking().SingleAsync(r => r.Id == tiramisu.Id)).LastCookedDate);

        // Case 2: Reset clears Tiramisu's preparation and recalculates LastCookedDate
        var deferReset = await _client.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Monday:yyyy-MM-dd}", new
        {
            recipeId = lasagna.Id,
            weekOffset = 1,
            fromIndex = 0,
            intent = "defer",
            targetWeekOffset = 2,
            cookedDisposition = "reset",
        });
        Assert.Equal(HttpStatusCode.OK, deferReset.StatusCode);

        var week2Monday = NextMonday.AddDays(7);
        var week2Day = await GetDayAsync(2, week2Monday);
        var week2Dishes = week2Day.GetProperty("plan").GetProperty("dishes").EnumerateArray().ToArray();
        Assert.Equal(2, week2Dishes.Length);
        Assert.Equal(JsonValueKind.Null, week2Dishes[0].GetProperty("preparation").ValueKind);
        Assert.Equal(JsonValueKind.Null, week2Dishes[1].GetProperty("preparation").ValueKind);

        _db.ChangeTracker.Clear();
        Assert.Null((await _db.Recipes.AsNoTracking().SingleAsync(r => r.Id == tiramisu.Id)).LastCookedDate);
    }

    [Fact]
    public async Task RemovePartlyPreparedSupper_RecalculatesLastCookedDateForPreparedDish()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var preparedUtc = DateTimeOffset.Parse("2026-10-16T18:00:00Z");

        await AssignSingleAndAddDessertAsync(Saturday, lasagna, tiramisu, preparedUtc);

        var satDay = await GetDayAsync(0, Saturday);
        var token = satDay.GetProperty("removalToken").GetString()!;

        var del = await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/remove?expectedPlanToken={Uri.EscapeDataString(token)}");
        Assert.Equal(HttpStatusCode.NoContent, del.StatusCode);

        _db.ChangeTracker.Clear();
        Assert.Null((await _db.Recipes.AsNoTracking().SingleAsync(r => r.Id == tiramisu.Id)).LastCookedDate);
    }

    private async Task<Guid> AssignSingleAndAddDessertAsync(DateOnly date, Recipe main, Recipe dessert, DateTimeOffset preparedUtc)
    {
        var dayIndex = ((int)date.DayOfWeek + 6) % 7;
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        await schedule.AssignRecipeAsync(new AssignScheduleDto(0, dayIndex, main.Id), referenceWeekStartDate: Monday);
        var occId = (await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == date)).Id;
        var addResp = await _client.PutAsJsonAsync($"/api/schedule/day/{date:yyyy-MM-dd}/dishes/{dessert.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, addResp.StatusCode);

        _db.ChangeTracker.Clear();
        var evt = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Id == occId);
        var dessertDish = evt.Dishes.Single(d => d.RecipeId == dessert.Id);
        dessertDish.PreparedOn = Friday;
        dessertDish.PreparedAtUtc = preparedUtc;
        var dessertRecipe = await _db.Recipes.SingleAsync(r => r.Id == dessert.Id);
        dessertRecipe.LastCookedDate = preparedUtc;
        await _db.SaveChangesAsync();
        return occId;
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
