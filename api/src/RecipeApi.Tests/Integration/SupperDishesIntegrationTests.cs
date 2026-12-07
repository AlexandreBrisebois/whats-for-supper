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

public sealed class SupperDishesIntegrationTests : IAsyncLifetime
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-14T12:00:00Z"); // Wednesday 2026-10-14
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Tuesday = new(2026, 10, 13);   // past
    private static readonly DateOnly Wednesday = new(2026, 10, 14); // today
    private static readonly DateOnly Thursday = new(2026, 10, 15);
    private static readonly DateOnly Friday = new(2026, 10, 16);
    private static readonly DateOnly Saturday = new(2026, 10, 17);
    private static readonly DateOnly Sunday = new(2026, 10, 18);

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
        _client.DefaultRequestHeaders.Add("X-SSE-Connection-ID", "conn-dishes-1");
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<Recipe> SeedRecipeAsync(string name, string[]? mealTypes, int servings = 4, params (string name, string amount, string? unit)[] lines)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            MealTypes = mealTypes,
            Servings = servings,
            IsReady = true,
            IsDiscoverable = true,
            Ingredients = JsonSerializer.Serialize(lines.Select(l => string.IsNullOrWhiteSpace(l.unit) ? $"{l.amount} {l.name}" : $"{l.amount} {l.unit} {l.name}")),
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent(lines.Select(l => (l.name, (string?)l.amount, l.unit)), servings),
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        return recipe;
    }

    private async Task<Guid> AssignDayAsync(DateOnly date, Guid recipeId, CalendarEventStatus status = CalendarEventStatus.Planned)
    {
        var dayIndex = ((int)date.DayOfWeek + 6) % 7;
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        await schedule.AssignRecipeAsync(new AssignScheduleDto(0, dayIndex, recipeId), referenceWeekStartDate: Monday);
        if (status != CalendarEventStatus.Planned)
        {
            var evt = await _db.CalendarEvents.SingleAsync(e => e.Date == date);
            evt.Status = status;
            await _db.SaveChangesAsync();
        }
        return (await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == date)).Id;
    }

    private async Task<JsonElement> GetScheduleAsync()
    {
        var resp = await _client.GetAsync("/api/schedule?weekOffset=0");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data");
    }

    [Fact]
    public async Task AddSideDessertAppetizerBeverage_DerivesRolesAndOrdersCanonically()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);
        var bruschetta = await SeedRecipeAsync("Bruschetta", ["Appetizer"]);
        var spritz = await SeedRecipeAsync("Lemon Spritz", ["Beverage"]);
        var occId = await AssignDayAsync(Saturday, lasagna.Id);

        var r1 = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r1.StatusCode);

        var r2 = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{tiramisu.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r2.StatusCode);
        var d2 = (await r2.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(
            new[] { (lasagna.Id, "main"), (caesar.Id, "side"), (tiramisu.Id, "dessert") },
            d2.EnumerateArray().Select(x => (x.GetProperty("recipe").GetProperty("id").GetGuid(), x.GetProperty("role").GetString()!)).ToArray());

        var r3 = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{bruschetta.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r3.StatusCode);
        var d3 = (await r3.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(
            new[] { (lasagna.Id, "main"), (bruschetta.Id, "appetizer"), (caesar.Id, "side"), (tiramisu.Id, "dessert") },
            d3.EnumerateArray().Select(x => (x.GetProperty("recipe").GetProperty("id").GetGuid(), x.GetProperty("role").GetString()!)).ToArray());

        var r4 = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{spritz.Id}", new { occurrenceId = occId });
        Assert.Equal(HttpStatusCode.OK, r4.StatusCode);
        var d4 = (await r4.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(
            new[] { (lasagna.Id, "main"), (bruschetta.Id, "appetizer"), (caesar.Id, "side"), (tiramisu.Id, "dessert"), (spritz.Id, "beverage") },
            d4.EnumerateArray().Select(x => (x.GetProperty("recipe").GetProperty("id").GetGuid(), x.GetProperty("role").GetString()!)).ToArray());
    }

    [Fact]
    public async Task HeadlineSelection_KeepsFirstMain_AutoPromotesMainOverNonMain_AndHonorsHeadlineTrue()
    {
        var eggs = await SeedRecipeAsync("Eggs Benedict", ["Breakfast"]);
        var shakshuka = await SeedRecipeAsync("Shakshuka", ["Supper"]);
        var sunOccId = await AssignDayAsync(Sunday, eggs.Id);

        // Two mains: Breakfast (main) + Supper (main) keeps Eggs Benedict first
        var addShak = await _client.PutAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/dishes/{shakshuka.Id}", new { occurrenceId = sunOccId });
        Assert.Equal(HttpStatusCode.OK, addShak.StatusCode);
        var sunDishes = (await addShak.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(
            new[] { (eggs.Id, "main"), (shakshuka.Id, "main") },
            sunDishes.EnumerateArray().Select(x => (x.GetProperty("recipe").GetProperty("id").GetGuid(), x.GetProperty("role").GetString()!)).ToArray());

        // headline: true promotes Shakshuka to headline
        var promote = await _client.PutAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/dishes/{shakshuka.Id}", new { occurrenceId = sunOccId, headline = true });
        Assert.Equal(HttpStatusCode.OK, promote.StatusCode);
        var promotedDishes = (await promote.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(new[] { shakshuka.Id, eggs.Id }, promotedDishes.EnumerateArray().Select(x => x.GetProperty("recipe").GetProperty("id").GetGuid()).ToArray());

        // Non-main headline (side) + main -> promotes main automatically
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var curry = await SeedRecipeAsync("Curry", null); // untagged -> main
        var thuOccId = await AssignDayAsync(Thursday, caesar.Id);
        var addCurry = await _client.PutAsJsonAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{curry.Id}", new { occurrenceId = thuOccId });
        Assert.Equal(HttpStatusCode.OK, addCurry.StatusCode);
        var thuDishes = (await addCurry.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(
            new[] { (curry.Id, "main"), (caesar.Id, "side") },
            thuDishes.EnumerateArray().Select(x => (x.GetProperty("recipe").GetProperty("id").GetGuid(), x.GetProperty("role").GetString()!)).ToArray());
    }

    [Fact]
    public async Task RemoveDish_PromotesNextMain_ElseNextInCourseOrder_AndRefusesLastDishWith409()
    {
        var lasagna = await SeedRecipeAsync("Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var roast = await SeedRecipeAsync("Roast Chicken", ["Supper"]);
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"]);

        // Case 1: Lasagna + Caesar + Roast Chicken -> remove Lasagna -> Roast Chicken becomes headline
        var satOccId = await AssignDayAsync(Saturday, lasagna.Id);
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = satOccId });
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{roast.Id}", new { occurrenceId = satOccId });

        var removeMain = await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={satOccId}");
        Assert.Equal(HttpStatusCode.OK, removeMain.StatusCode);
        var satAfter = (await removeMain.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(new[] { roast.Id, caesar.Id }, satAfter.EnumerateArray().Select(x => x.GetProperty("recipe").GetProperty("id").GetGuid()).ToArray());

        // Case 2: No main left: Lasagna + Tiramisu + Caesar -> remove Lasagna -> Caesar (side) beats Tiramisu (dessert)
        var thuOccId = await AssignDayAsync(Thursday, lasagna.Id);
        await _client.PutAsJsonAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{tiramisu.Id}", new { occurrenceId = thuOccId });
        await _client.PutAsJsonAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = thuOccId });
        var removeLasagna = await _client.DeleteAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={thuOccId}");
        Assert.Equal(HttpStatusCode.OK, removeLasagna.StatusCode);
        var thuAfter = (await removeLasagna.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("plan").GetProperty("dishes");
        Assert.Equal(new[] { caesar.Id, tiramisu.Id }, thuAfter.EnumerateArray().Select(x => x.GetProperty("recipe").GetProperty("id").GetGuid()).ToArray());

        // Removing down to 1 dish works, then removing last dish returns 409
        var removeTiramisu = await _client.DeleteAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{tiramisu.Id}?occurrenceId={thuOccId}");
        Assert.Equal(HttpStatusCode.OK, removeTiramisu.StatusCode);
        var removeLast = await _client.DeleteAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{caesar.Id}?occurrenceId={thuOccId}");
        Assert.Equal(HttpStatusCode.Conflict, removeLast.StatusCode);
    }

    [Fact]
    public async Task IdempotentNoOp_DoesNotBumpRevisionOrPublish()
    {
        var lasagna = await SeedRecipeAsync("Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var satOccId = await AssignDayAsync(Saturday, lasagna.Id);

        var firstAdd = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = satOccId });
        Assert.Equal(HttpStatusCode.OK, firstAdd.StatusCode);

        var revBefore = (await GetScheduleAsync()).GetProperty("revision").GetInt64();
        _publisherMock.Invocations.Clear();

        // Repeated add without headline promotion
        var repeatAdd = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = satOccId });
        Assert.Equal(HttpStatusCode.OK, repeatAdd.StatusCode);

        // headline: true on current headline (Lasagna)
        var repeatHeadline = await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{lasagna.Id}", new { occurrenceId = satOccId, headline = true });
        Assert.Equal(HttpStatusCode.OK, repeatHeadline.StatusCode);

        var revAfter = (await GetScheduleAsync()).GetProperty("revision").GetInt64();
        Assert.Equal(revBefore, revAfter);
        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), It.IsAny<string?>()), Times.Never);
        _publisherMock.Verify(p => p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(), It.IsAny<DateOnly>(), It.IsAny<string?>()), Times.Never);
    }

    [Fact]
    public async Task Guards_RejectPastCookedPreparedEmptyNonCookingStaleOccurrenceWith409_AndMissingOrDeletedRecipeWith404()
    {
        var lasagna = await SeedRecipeAsync("Lasagna", ["Supper"]);
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"]);
        var deleted = await SeedRecipeAsync("Deleted Side", ["Sides"]);
        deleted.DeletedAt = FixedUtc;
        await _db.SaveChangesAsync();

        var pastOcc = await AssignDayAsync(Tuesday, lasagna.Id);
        var cookedOcc = await AssignDayAsync(Thursday, lasagna.Id, CalendarEventStatus.Cooked);
        var preparedOcc = await AssignDayAsync(Friday, lasagna.Id);
        var friEvt = await _db.CalendarEvents.SingleAsync(e => e.Id == preparedOcc);
        friEvt.PreparedOn = Wednesday;
        friEvt.PreparedAtUtc = FixedUtc;
        friEvt.PreparedServings = 4;
        friEvt.PreparationPlanToken = "v1." + new string('A', 43);
        friEvt.PreparationServingVersion = new string('A', 64);
        await _db.SaveChangesAsync();

        // Order In on Wednesday
        await _client.PostAsJsonAsync($"/api/schedule/day/{Wednesday:yyyy-MM-dd}/validate", new { status = 3, nonCooking = new { kind = "order_in" } });
        var orderInOcc = (await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == Wednesday)).Id;

        var satOcc = await AssignDayAsync(Saturday, lasagna.Id);

        // 409 cases on PUT
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Tuesday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = pastOcc })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = cookedOcc })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Friday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = preparedOcc })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Sunday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = satOcc })).StatusCode); // empty date
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Wednesday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = orderInOcc })).StatusCode); // non-cooking
        Assert.Equal(HttpStatusCode.Conflict, (await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = Guid.NewGuid() })).StatusCode); // stale occurrenceId

        // 404 cases on PUT and DELETE
        Assert.Equal(HttpStatusCode.NotFound, (await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{Guid.NewGuid()}", new { occurrenceId = satOcc })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{deleted.Id}", new { occurrenceId = satOcc })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}?occurrenceId={satOcc}")).StatusCode);

        // 409 cases on DELETE
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Tuesday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={pastOcc}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Thursday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={cookedOcc}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Friday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={preparedOcc}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Wednesday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={orderInOcc}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={Guid.NewGuid()}")).StatusCode);
    }

    [Fact]
    public async Task PlanToken_ChangesWithDishesAndHeadline_AndGuardsRemoval_WhilePublicationAndGroceriesWork()
    {
        var lasagna = await SeedRecipeAsync("Lasagna", ["Supper"], 4, ("pasta sheets", "400", "g"));
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"], 2, ("romaine lettuce", "1", null));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 6, ("mascarpone", "300", "g"));
        var roast = await SeedRecipeAsync("Roast Chicken", ["Supper"], 4, ("chicken", "1", null));

        _db.FamilySettings.Add(new FamilySetting
        {
            Key = SupperServingsService.DefaultKey,
            Value = JsonSerializer.SerializeToElement(new { servings = 8 })
        });
        await _db.SaveChangesAsync();

        var satOccId = await AssignDayAsync(Saturday, lasagna.Id);
        var beforeToken = (await GetScheduleAsync()).GetProperty("days")[5].GetProperty("removalToken").GetString()!;

        _publisherMock.Invocations.Clear();
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = satOccId });
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{tiramisu.Id}", new { occurrenceId = satOccId });
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{roast.Id}", new { occurrenceId = satOccId });

        _publisherMock.Verify(p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>(), "conn-dishes-1"), Times.AtLeast(3));
        _publisherMock.Verify(p => p.PublishFillTheGapInvalidatedAsync(0, Monday, "conn-dishes-1"), Times.AtLeast(3));

        var afterAdd = await GetScheduleAsync();
        var afterAddToken = afterAdd.GetProperty("days")[5].GetProperty("removalToken").GetString()!;
        Assert.NotEqual(beforeToken, afterAddToken);

        // Groceries scaled all dishes to 8 portions
        var items = afterAdd.GetProperty("groceryItems").EnumerateArray().ToList();
        Assert.Equal(800, items.Single(i => i.GetProperty("normalizedKey").GetString() == "pasta sheets").GetProperty("quantity").ExactScalar(), 3);
        Assert.Equal(4, items.Single(i => i.GetProperty("normalizedKey").GetString() == "romaine lettuce").GetProperty("quantity").ExactScalar(), 3);
        Assert.Equal(400, items.Single(i => i.GetProperty("normalizedKey").GetString() == "mascarpone").GetProperty("quantity").ExactScalar(), 3);

        // Promoting Roast Chicken changes removalToken
        await _client.PutAsJsonAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{roast.Id}", new { occurrenceId = satOccId, headline = true });
        var afterPromoteToken = (await GetScheduleAsync()).GetProperty("days")[5].GetProperty("removalToken").GetString()!;
        Assert.NotEqual(afterAddToken, afterPromoteToken);

        // Stale removal token is rejected with 409; current removal token succeeds
        Assert.Equal(HttpStatusCode.Conflict, (await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/remove?expectedPlanToken={afterAddToken}")).StatusCode);
        Assert.Equal(HttpStatusCode.NoContent, (await _client.DeleteAsync($"/api/schedule/day/{Saturday:yyyy-MM-dd}/remove?expectedPlanToken={afterPromoteToken}")).StatusCode);
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
