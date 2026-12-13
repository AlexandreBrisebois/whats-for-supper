using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class SupperDishesCookingIntegrationTests : IAsyncLifetime
{
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Friday = new(2026, 10, 16);
    private static readonly DateOnly Saturday = new(2026, 10, 17);
    private static readonly DateTimeOffset FridayNoonUtc = DateTimeOffset.Parse("2026-10-16T12:00:00Z");
    private static readonly DateTimeOffset SaturdayNoonUtc = DateTimeOffset.Parse("2026-10-17T12:00:00Z");
    private static readonly DateTimeOffset SundayMorningUtc = DateTimeOffset.Parse("2026-10-18T08:00:00Z");

    private DeploymentCalendarIntegrationTests.CalendarClock _clock = null!;
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private Mock<IScheduleEventPublisher> _publisherMock = null!;

    public async Task InitializeAsync()
    {
        _clock = new DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = FridayNoonUtc };
        _publisherMock = new Mock<IScheduleEventPublisher>();
        _factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            _clock,
            new() { ["Calendar:TimeZone"] = "UTC" },
            configureServices: services =>
            {
                services.AddScoped<IScheduleEventPublisher>(_ => _publisherMock.Object);
            });
        _client = _factory.CreateAuthenticatedClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    private async Task<Recipe> SeedRecipeAsync(string name, string[]? mealTypes, int servings, params (string name, string amount, string? unit)[] lines)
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

    private async Task<Guid> AssignDayAsync(DateOnly date, Guid recipeId)
    {
        var dayIndex = ((int)date.DayOfWeek + 6) % 7;
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
        await schedule.AssignRecipeAsync(new AssignScheduleDto(0, dayIndex, recipeId), referenceWeekStartDate: Monday);
        return (await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Date == date)).Id;
    }

    private async Task AddDishAsync(DateOnly date, Guid occurrenceId, Guid recipeId)
    {
        var resp = await _client.PutAsJsonAsync($"/api/schedule/day/{date:yyyy-MM-dd}/dishes/{recipeId}", new { occurrenceId });
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
    }

    private async Task<JsonElement> GetProjectionAsync(Guid recipeId, DateOnly date, Guid occurrenceId)
    {
        var resp = await _client.GetAsync($"/api/recipes/{recipeId}/ingredient-projection?supperDate={date:yyyy-MM-dd}&context=assigned&occurrenceId={occurrenceId}");
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).Clone();
    }

    private async Task<JsonElement> PrepareDishAsync(DateOnly date, Guid occurrenceId, Guid recipeId, JsonElement projection)
    {
        var body = new
        {
            expectedOccurrenceId = occurrenceId,
            recipeId,
            expectedPlanToken = projection.GetProperty("preparationPlanToken").GetString()!,
            expectedServingVersion = projection.GetProperty("preparationServingVersion").GetString()!,
        };
        var resp = await _client.PostAsJsonAsync($"/api/schedule/day/{date:yyyy-MM-dd}/prepare", body);
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await resp.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").Clone();
    }

    [Fact]
    public async Task IngredientProjection_ReturnsScaledLinesAndDishPreparationForNonHeadlineSideAndDessert()
    {
        _db.FamilySettings.Add(new FamilySetting { Key = SupperServingsService.DefaultKey, Value = JsonSerializer.SerializeToElement(new { servings = 6 }) });
        await _db.SaveChangesAsync();

        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"], 4, ("pasta sheets", "200", "g"));
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"], 2, ("romaine", "100", "g"));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 4, ("mascarpone", "200", "g"));
        var occId = await AssignDayAsync(Saturday, lasagna.Id);
        await AddDishAsync(Saturday, occId, caesar.Id);
        await AddDishAsync(Saturday, occId, tiramisu.Id);

        // Non-headline side and dessert both resolve against supper_dishes with scaled quantities
        var caesarProj = await GetProjectionAsync(caesar.Id, Saturday, occId);
        Assert.Equal(6, caesarProj.GetProperty("targetServings").GetInt32());
        Assert.Equal(300, caesarProj.GetProperty("lines")[0].GetProperty("quantity").GetDouble());
        Assert.Equal(JsonValueKind.Null, caesarProj.GetProperty("dishPreparation").ValueKind);
        Assert.Equal(JsonValueKind.Null, caesarProj.GetProperty("preparation").ValueKind);

        var tiramisuProj = await GetProjectionAsync(tiramisu.Id, Saturday, occId);
        Assert.Equal(6, tiramisuProj.GetProperty("targetServings").GetInt32());
        Assert.Equal(300, tiramisuProj.GetProperty("lines")[0].GetProperty("quantity").GetDouble());

        // Complete Tiramisu on Friday; re-reading projection returns dishPreparation while supper preparation stays null
        await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);
        var tiramisuAfter = await GetProjectionAsync(tiramisu.Id, Saturday, occId);
        Assert.Equal("2026-10-16", tiramisuAfter.GetProperty("dishPreparation").GetProperty("preparedOn").GetString());
        Assert.Equal(JsonValueKind.Null, tiramisuAfter.GetProperty("preparation").ValueKind);
    }

    [Fact]
    public async Task ParallelCooks_SiblingCompletionAndAddedDishDoNotInvalidateOtherCooks()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"], 4, ("pasta", "400", "g"));
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"], 4, ("romaine", "200", "g"));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 4, ("mascarpone", "250", "g"));
        var garlicBread = await SeedRecipeAsync("Garlic Bread", ["Sides"], 4, ("baguette", "1", null));
        var occId = await AssignDayAsync(Saturday, lasagna.Id);
        await AddDishAsync(Saturday, occId, caesar.Id);
        await AddDishAsync(Saturday, occId, tiramisu.Id);

        // Three cooks open their dishes simultaneously
        var lasagnaProj = await GetProjectionAsync(lasagna.Id, Saturday, occId);
        var caesarProj = await GetProjectionAsync(caesar.Id, Saturday, occId);
        var tiramisuProj = await GetProjectionAsync(tiramisu.Id, Saturday, occId);

        // Cook 2 completes Caesar Salad first
        var caesarRes = await PrepareDishAsync(Saturday, occId, caesar.Id, caesarProj);
        Assert.False(caesarRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal("2026-10-16", caesarRes.GetProperty("dishPreparation").GetProperty("preparedOn").GetString());
        Assert.Equal(JsonValueKind.Null, caesarRes.GetProperty("preparation").ValueKind);

        // Someone adds Garlic Bread mid-bake (changes whole-meal PlanToken)
        await AddDishAsync(Saturday, occId, garlicBread.Id);

        // Cook 1 (Lasagna) and Cook 3 (Tiramisu) still complete using their originally captured tokens without 409
        var lasagnaRes = await PrepareDishAsync(Saturday, occId, lasagna.Id, lasagnaProj);
        Assert.False(lasagnaRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal(JsonValueKind.Null, lasagnaRes.GetProperty("preparation").ValueKind);

        var tiramisuRes = await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);
        Assert.False(tiramisuRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal(JsonValueKind.Null, tiramisuRes.GetProperty("preparation").ValueKind);

        // Completing the final added dish (Garlic Bread) completes the whole supper
        var garlicProj = await GetProjectionAsync(garlicBread.Id, Saturday, occId);
        var garlicRes = await PrepareDishAsync(Saturday, occId, garlicBread.Id, garlicProj);
        Assert.False(garlicRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal(JsonValueKind.Object, garlicRes.GetProperty("preparation").ValueKind);
        Assert.Equal("2026-10-16", garlicRes.GetProperty("preparation").GetProperty("preparedOn").GetString());
    }

    [Fact]
    public async Task MakeAheadCompletion_SetsPerDishLastCookedDate_CompletesSupperOnLastDish_AndIsIdempotent()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"], 4, ("pasta", "400", "g"));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 4, ("mascarpone", "250", "g"));
        var occId = await AssignDayAsync(Saturday, lasagna.Id);
        await AddDishAsync(Saturday, occId, tiramisu.Id);

        // Friday: prepare Tiramisu ahead
        _clock.UtcNow = FridayNoonUtc;
        var tiramisuProj = await GetProjectionAsync(tiramisu.Id, Saturday, occId);
        var tiramisuRes = await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);
        Assert.False(tiramisuRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal("2026-10-16", tiramisuRes.GetProperty("dishPreparation").GetProperty("preparedOn").GetString());
        Assert.Equal(JsonValueKind.Null, tiramisuRes.GetProperty("preparation").ValueKind);

        _db.ChangeTracker.Clear();
        Assert.Equal(FridayNoonUtc, (await _db.Recipes.FindAsync(tiramisu.Id))!.LastCookedDate);
        Assert.Null((await _db.Recipes.FindAsync(lasagna.Id))!.LastCookedDate);
        Assert.Equal(CalendarEventStatus.Planned, (await _db.CalendarEvents.SingleAsync(e => e.Id == occId)).Status);

        // Second completion of Tiramisu returns alreadyPrepared = true without writing
        var revBefore = await ScheduleRevisionClock.ReadAsync(_db, CancellationToken.None);
        var tiramisuRetry = await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);
        var revAfter = await ScheduleRevisionClock.ReadAsync(_db, CancellationToken.None);
        Assert.True(tiramisuRetry.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal("2026-10-16", tiramisuRetry.GetProperty("dishPreparation").GetProperty("preparedOn").GetString());
        Assert.Equal(JsonValueKind.Null, tiramisuRetry.GetProperty("preparation").ValueKind);
        Assert.Equal(revBefore, revAfter);

        // Saturday: complete Lasagna (the last unprepared dish) -> supper becomes Cooked with SupperPreparation
        _clock.UtcNow = SaturdayNoonUtc;
        var lasagnaProj = await GetProjectionAsync(lasagna.Id, Saturday, occId);
        var lasagnaRes = await PrepareDishAsync(Saturday, occId, lasagna.Id, lasagnaProj);
        Assert.False(lasagnaRes.GetProperty("alreadyPrepared").GetBoolean());
        Assert.Equal("2026-10-17", lasagnaRes.GetProperty("dishPreparation").GetProperty("preparedOn").GetString());
        Assert.Equal("2026-10-17", lasagnaRes.GetProperty("preparation").GetProperty("preparedOn").GetString());

        _db.ChangeTracker.Clear();
        Assert.Equal(FridayNoonUtc, (await _db.Recipes.FindAsync(tiramisu.Id))!.LastCookedDate);
        Assert.Equal(SaturdayNoonUtc, (await _db.Recipes.FindAsync(lasagna.Id))!.LastCookedDate);
        var saturdayEvent = await _db.CalendarEvents.SingleAsync(e => e.Id == occId);
        Assert.Equal(CalendarEventStatus.Cooked, saturdayEvent.Status);
        Assert.Equal(Saturday, saturdayEvent.PreparedOn);
    }

    [Fact]
    public async Task FinalizeOverdueMeals_RecordsUnmarkedDishesOnSupperDate_PreservesEarlierDish_AndUpdatesSideCooldown()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"], 4, ("pasta", "400", "g"));
        var caesar = await SeedRecipeAsync("Caesar Salad", ["Sides"], 4, ("romaine", "200", "g"));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 4, ("mascarpone", "250", "g"));
        var occId = await AssignDayAsync(Saturday, lasagna.Id);
        await AddDishAsync(Saturday, occId, caesar.Id);
        await AddDishAsync(Saturday, occId, tiramisu.Id);

        // Prepare Tiramisu on Friday; leave Lasagna and Caesar Salad unmarked
        _clock.UtcNow = FridayNoonUtc;
        var tiramisuProj = await GetProjectionAsync(tiramisu.Id, Saturday, occId);
        await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);

        // Advance to Sunday morning and run FinalizeOverdueMealsAsync
        _clock.UtcNow = SundayMorningUtc;
        var schedule = _scope.ServiceProvider.GetRequiredService<ScheduleLifecycleService>();
        await schedule.FinalizeOverdueMealsAsync();

        _db.ChangeTracker.Clear();
        var saturdayEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Id == occId);
        Assert.Equal(CalendarEventStatus.Cooked, saturdayEvent.Status);

        var lasagnaDish = saturdayEvent.Dishes.Single(d => d.RecipeId == lasagna.Id);
        var caesarDish = saturdayEvent.Dishes.Single(d => d.RecipeId == caesar.Id);
        var tiramisuDish = saturdayEvent.Dishes.Single(d => d.RecipeId == tiramisu.Id);

        Assert.Equal(Saturday, lasagnaDish.PreparedOn);
        Assert.Equal(Saturday, caesarDish.PreparedOn);
        Assert.Equal(Friday, tiramisuDish.PreparedOn);
        Assert.Equal(FridayNoonUtc, tiramisuDish.PreparedAtUtc);

        var saturdayMidnightUtc = new DateTimeOffset(Saturday.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero);
        Assert.Equal(saturdayMidnightUtc, (await _db.Recipes.FindAsync(lasagna.Id))!.LastCookedDate);
        Assert.Equal(saturdayMidnightUtc, (await _db.Recipes.FindAsync(caesar.Id))!.LastCookedDate);
        Assert.Equal(FridayNoonUtc, (await _db.Recipes.FindAsync(tiramisu.Id))!.LastCookedDate);

        // Run ReconcileRecipeRotationProcessor -> cooldown applies to sides and mains alike
        var calendar = _scope.ServiceProvider.GetRequiredService<DeploymentCalendar>();
        var processor = new ReconcileRecipeRotationProcessor(
            _db, _clock, calendar,
            new RecipeRotationOptions(new ConfigurationBuilder().Build()),
            _publisherMock.Object,
            NullLogger<ReconcileRecipeRotationProcessor>.Instance);
        await processor.ExecuteAsync(new WorkflowTask(), CancellationToken.None);

        _db.ChangeTracker.Clear();
        Assert.True((await _db.Recipes.FindAsync(lasagna.Id))!.CookedSuppressed);
        Assert.True((await _db.Recipes.FindAsync(caesar.Id))!.CookedSuppressed);
        Assert.True((await _db.Recipes.FindAsync(tiramisu.Id))!.CookedSuppressed);
    }

    [Fact]
    public async Task RemoveUnpreparedDish_WhenRemainingDishesArePrepared_PromotesSupperToCooked()
    {
        var lasagna = await SeedRecipeAsync("Homemade Lasagna", ["Supper"], 4, ("pasta", "400", "g"));
        var tiramisu = await SeedRecipeAsync("Tiramisu", ["Dessert"], 4, ("mascarpone", "250", "g"));
        var occId = await AssignDayAsync(Saturday, lasagna.Id);
        await AddDishAsync(Saturday, occId, tiramisu.Id);

        _clock.UtcNow = FridayNoonUtc;
        var tiramisuProj = await GetProjectionAsync(tiramisu.Id, Saturday, occId);
        await PrepareDishAsync(Saturday, occId, tiramisu.Id, tiramisuProj);

        var deleteResp = await _client.DeleteAsync(
            $"/api/schedule/day/{Saturday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={occId}");
        Assert.Equal(HttpStatusCode.OK, deleteResp.StatusCode);

        var dayJson = JsonDocument.Parse(await deleteResp.Content.ReadAsStringAsync()).RootElement.GetProperty("data");
        Assert.Equal(JsonValueKind.Object, dayJson.GetProperty("preparation").ValueKind);
        Assert.Equal("2026-10-16", dayJson.GetProperty("preparation").GetProperty("preparedOn").GetString());

        _db.ChangeTracker.Clear();
        var saturdayEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Id == occId);
        Assert.Equal(CalendarEventStatus.Cooked, saturdayEvent.Status);
        Assert.Equal(Friday, saturdayEvent.PreparedOn);
        Assert.Equal(FridayNoonUtc, saturdayEvent.PreparedAtUtc);
        Assert.NotNull(saturdayEvent.PreparationPlanToken);
        Assert.NotNull(saturdayEvent.PreparationServingVersion);
    }
}
