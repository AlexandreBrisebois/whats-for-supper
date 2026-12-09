using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class SupperDishServiceTests : ScheduleServiceTestBase
{
    private static readonly DateOnly FutureDate = new(2026, 10, 19);
    private static readonly DateOnly PastDate = new(2026, 10, 5);

    private SupperDishService CreateSupperDishService()
    {
        var clock = _scope.ServiceProvider.GetRequiredService<IClock>();
        var calendar = new DeploymentCalendar(new ConfigurationBuilder().Build());
        var groceryRecompute = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<SupperDishService>>();
        var readService = new ScheduleReadService(_db, clock, calendar, null, null, null);
        return new SupperDishService(
            _db,
            logger,
            _publisherMock.Object,
            groceryRecompute,
            clock,
            calendar,
            new SupperProjectionInvalidation(_db, clock, calendar),
            readService);
    }

    private async Task<Recipe> AddRecipeAsync(string name, params string[] mealTypes)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            MealTypes = [.. mealTypes],
            Servings = 4,
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        return recipe;
    }

    private async Task<CalendarEvent> AddPlannedSupperAsync(
        DateOnly date,
        params (Recipe Recipe, string Role, short Position, DateTimeOffset? PreparedAtUtc)[] dishes)
    {
        var eventId = Guid.NewGuid();
        var entry = new CalendarEvent
        {
            Id = eventId,
            Date = date,
            MealSlot = 0,
            Status = CalendarEventStatus.Planned,
            Dishes = dishes.Select(d => new SupperDish
            {
                OccurrenceId = eventId,
                RecipeId = d.Recipe.Id,
                Role = d.Role,
                Position = d.Position,
                PreparedAtUtc = d.PreparedAtUtc,
                PreparedOn = d.PreparedAtUtc.HasValue ? date : null,
            }).ToList(),
        };
        _db.CalendarEvents.Add(entry);
        await _db.SaveChangesAsync();
        return entry;
    }

    [Fact]
    public async Task UpsertSupperDish_ThrowsKeyNotFound_WhenRecipeMissing()
    {
        var main = await AddRecipeAsync("Roast Chicken", "Dinner");
        var entry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var sut = CreateSupperDishService();

        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            sut.UpsertSupperDishAsync(FutureDate, Guid.NewGuid(), new UpsertSupperDishDto(entry.Id)));
    }

    [Fact]
    public async Task UpsertSupperDish_ThrowsConflict_ForMissingSupperOrStaleOccurrenceOrPastDate()
    {
        var main = await AddRecipeAsync("Pasta", "Dinner");
        var side = await AddRecipeAsync("Salad", "Sides");
        var futureEntry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var pastEntry = await AddPlannedSupperAsync(PastDate, (main, "main", 0, null));
        var sut = CreateSupperDishService();

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate.AddDays(1), side.Id, new UpsertSupperDishDto(Guid.NewGuid())));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate, side.Id, new UpsertSupperDishDto(Guid.NewGuid())));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(PastDate, side.Id, new UpsertSupperDishDto(pastEntry.Id)));
    }

    [Fact]
    public async Task UpsertSupperDish_ThrowsConflict_ForCookedNonCookingOrAllPreparedSupper()
    {
        var main = await AddRecipeAsync("Soup", "Dinner");
        var side = await AddRecipeAsync("Bread", "Sides");
        var sut = CreateSupperDishService();

        var cooked = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = FutureDate,
            MealSlot = 0,
            Status = CalendarEventStatus.Cooked,
            PreparedAtUtc = DateTimeOffset.UtcNow,
            Dishes = [new SupperDish { RecipeId = main.Id, Role = "main", Position = 0 }],
        };
        var nonCooking = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Date = FutureDate.AddDays(1),
            MealSlot = 0,
            Status = CalendarEventStatus.Skipped,
            NonCookingKind = "eating_out",
        };
        _db.CalendarEvents.AddRange(cooked, nonCooking);
        await _db.SaveChangesAsync();

        var allPrepared = await AddPlannedSupperAsync(
            FutureDate.AddDays(2),
            (main, "main", 0, DateTimeOffset.UtcNow));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate, side.Id, new UpsertSupperDishDto(cooked.Id)));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate.AddDays(1), side.Id, new UpsertSupperDishDto(nonCooking.Id)));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate.AddDays(2), side.Id, new UpsertSupperDishDto(allPrepared.Id)));
    }

    [Fact]
    public async Task UpsertSupperDish_AddsSideAfterMain_AndDerivesRole()
    {
        var main = await AddRecipeAsync("Steak", "Dinner");
        var side = await AddRecipeAsync("Potatoes", "Sides");
        var entry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var sut = CreateSupperDishService();

        var day = await sut.UpsertSupperDishAsync(FutureDate, side.Id, new UpsertSupperDishDto(entry.Id));

        var meal = Assert.IsType<MealPlan>(day.Plan);
        Assert.Equal(2, meal.Dishes.Count);
        Assert.Equal(main.Id, meal.Dishes[0].Recipe.Id);
        Assert.Equal("main", meal.Dishes[0].Role);
        Assert.Equal(side.Id, meal.Dishes[1].Recipe.Id);
        Assert.Equal("side", meal.Dishes[1].Role);
    }

    [Fact]
    public async Task UpsertSupperDish_PromotesAddedMainOverSideHeadline_AndSupportsExplicitHeadline()
    {
        var side = await AddRecipeAsync("Coleslaw", "Sides");
        var main = await AddRecipeAsync("Burgers", "Dinner");
        var dessert = await AddRecipeAsync("Pie", "Dessert");
        var entry = await AddPlannedSupperAsync(FutureDate, (side, "side", 0, null));
        var sut = CreateSupperDishService();

        // Adding a main dish to a side-only supper automatically promotes the main to headline.
        var afterMain = await sut.UpsertSupperDishAsync(FutureDate, main.Id, new UpsertSupperDishDto(entry.Id));
        var mealAfterMain = Assert.IsType<MealPlan>(afterMain.Plan);
        Assert.Equal([main.Id, side.Id], mealAfterMain.Dishes.Select(d => d.Recipe.Id));

        // Adding a dessert with Headline = true promotes it to position 0.
        var afterDessert = await sut.UpsertSupperDishAsync(FutureDate, dessert.Id, new UpsertSupperDishDto(entry.Id, Headline: true));
        var mealAfterDessert = Assert.IsType<MealPlan>(afterDessert.Plan);
        Assert.Equal(dessert.Id, mealAfterDessert.Dishes[0].Recipe.Id);

        // Promoting an existing non-headline dish moves it back to position 0.
        var afterPromoteMain = await sut.UpsertSupperDishAsync(FutureDate, main.Id, new UpsertSupperDishDto(entry.Id, Headline: true));
        var mealAfterPromote = Assert.IsType<MealPlan>(afterPromoteMain.Plan);
        Assert.Equal(main.Id, mealAfterPromote.Dishes[0].Recipe.Id);
    }

    [Fact]
    public async Task UpsertSupperDish_ExistingDishWithoutPromotion_IsNoOp()
    {
        var main = await AddRecipeAsync("Tacos", "Dinner");
        var entry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var sut = CreateSupperDishService();

        var day = await sut.UpsertSupperDishAsync(FutureDate, main.Id, new UpsertSupperDishDto(entry.Id, Headline: true));

        var meal = Assert.IsType<MealPlan>(day.Plan);
        Assert.Single(meal.Dishes);
        _publisherMock.Verify(
            p => p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(), It.IsAny<DateOnly>(), It.IsAny<string?>()),
            Times.Never);
    }

    [Fact]
    public async Task UpsertSupperDish_EnforcesHostingInvariants_AndBumpsChosenHostingVersion()
    {
        var main = await AddRecipeAsync("Brisket", "Dinner");
        var side = await AddRecipeAsync("Cornbread", "Sides");
        var otherMain = await AddRecipeAsync("Ribs", "Dinner");
        var openEntry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var chosenEntry = await AddPlannedSupperAsync(FutureDate.AddDays(1), (side, "side", 0, null));

        var openHosting = new HostingOccasion
        {
            Id = Guid.NewGuid(),
            ScheduleEntryId = openEntry.Id,
            SupperDate = FutureDate,
            Status = "voting",
            Version = 1,
            Document = "{}",
        };
        var chosenHosting = new HostingOccasion
        {
            Id = Guid.NewGuid(),
            ScheduleEntryId = chosenEntry.Id,
            SupperDate = FutureDate.AddDays(1),
            Status = "chosen",
            Version = 2,
            Document = "{}",
        };
        _db.HostingOccasions.AddRange(openHosting, chosenHosting);
        await _db.SaveChangesAsync();

        var sut = CreateSupperDishService();

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate, side.Id, new UpsertSupperDishDto(openEntry.Id)));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.UpsertSupperDishAsync(FutureDate.AddDays(1), otherMain.Id, new UpsertSupperDishDto(chosenEntry.Id, Headline: true)));

        // Even when adding a main dish to a chosen hosting supper, it must not replace the chosen headline.
        var day = await sut.UpsertSupperDishAsync(FutureDate.AddDays(1), otherMain.Id, new UpsertSupperDishDto(chosenEntry.Id));
        var hostingPlan = Assert.IsType<HostingPlanDto>(day.Plan);
        Assert.NotNull(hostingPlan.Dishes);
        Assert.Equal([side.Id, otherMain.Id], hostingPlan.Dishes!.Select(d => d.Recipe.Id));

        var reloaded = await _db.HostingOccasions.AsNoTracking().SingleAsync(h => h.Id == chosenHosting.Id);
        Assert.Equal(3, reloaded.Version);
        _publisherMock.Verify(
            p => p.PublishHostingUpdatedAsync(chosenHosting.Id, FutureDate.AddDays(1), FutureDate, It.IsAny<long?>(), 3, It.IsAny<string?>()),
            Times.Once);
    }

    [Fact]
    public async Task RemoveSupperDish_EnforcesMissingAndSingleDishAndHostingHeadlineInvariants()
    {
        var main = await AddRecipeAsync("Chili", "Dinner");
        var side = await AddRecipeAsync("Chips", "Sides");
        var singleEntry = await AddPlannedSupperAsync(FutureDate, (main, "main", 0, null));
        var chosenEntry = await AddPlannedSupperAsync(FutureDate.AddDays(1), (main, "main", 0, null), (side, "side", 1, null));

        var chosenHosting = new HostingOccasion
        {
            Id = Guid.NewGuid(),
            ScheduleEntryId = chosenEntry.Id,
            SupperDate = FutureDate.AddDays(1),
            Status = "chosen",
            Version = 1,
            Document = "{}",
        };
        _db.HostingOccasions.Add(chosenHosting);
        await _db.SaveChangesAsync();

        var sut = CreateSupperDishService();

        await Assert.ThrowsAsync<KeyNotFoundException>(() =>
            sut.RemoveSupperDishAsync(FutureDate, side.Id, singleEntry.Id));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.RemoveSupperDishAsync(FutureDate, main.Id, singleEntry.Id));

        await Assert.ThrowsAsync<DishConflictException>(() =>
            sut.RemoveSupperDishAsync(FutureDate.AddDays(1), main.Id, chosenEntry.Id));

        // Removing the side on a chosen hosting occasion succeeds and bumps version.
        var day = await sut.RemoveSupperDishAsync(FutureDate.AddDays(1), side.Id, chosenEntry.Id);
        var hostingPlan = Assert.IsType<HostingPlanDto>(day.Plan);
        Assert.Single(hostingPlan.Dishes!);
        Assert.Equal(2, (await _db.HostingOccasions.AsNoTracking().SingleAsync(h => h.Id == chosenHosting.Id)).Version);
    }

    [Fact]
    public async Task RemoveSupperDish_PromotesNextMainOrByCourseRank_AndRenumbers()
    {
        var main1 = await AddRecipeAsync("Main 1", "Dinner");
        var side = await AddRecipeAsync("Side", "Sides");
        var main2 = await AddRecipeAsync("Main 2", "Dinner");
        var dessert = await AddRecipeAsync("Dessert", "Dessert");
        var entry = await AddPlannedSupperAsync(
            FutureDate,
            (main1, "main", 0, null),
            (side, "side", 1, null),
            (main2, "main", 2, null),
            (dessert, "dessert", 3, null));
        var sut = CreateSupperDishService();

        // Removing headline main1 promotes main2 (not side) to position 0.
        var afterFirstRemove = await sut.RemoveSupperDishAsync(FutureDate, main1.Id, entry.Id);
        var meal1 = Assert.IsType<MealPlan>(afterFirstRemove.Plan);
        Assert.Equal(main2.Id, meal1.Dishes[0].Recipe.Id);

        // Removing headline main2 when no main remains promotes by CourseRank (side before dessert).
        var afterSecondRemove = await sut.RemoveSupperDishAsync(FutureDate, main2.Id, entry.Id);
        var meal2 = Assert.IsType<MealPlan>(afterSecondRemove.Plan);
        Assert.Equal([side.Id, dessert.Id], meal2.Dishes.Select(d => d.Recipe.Id));

        var persisted = await _db.SupperDishes
            .Where(d => d.OccurrenceId == entry.Id)
            .OrderBy(d => d.Position)
            .ToListAsync();
        Assert.Equal([(short)0, (short)1], persisted.Select(d => d.Position));
    }

    [Fact]
    public async Task RemoveSupperDish_MarksSupperCooked_WhenAllRemainingDishesArePrepared()
    {
        var main = await AddRecipeAsync("Salmon", "Dinner");
        var side = await AddRecipeAsync("Asparagus", "Sides");
        var preparedAt = new DateTimeOffset(2026, 10, 19, 17, 30, 0, TimeSpan.Zero);
        var entry = await AddPlannedSupperAsync(
            FutureDate,
            (main, "main", 0, preparedAt),
            (side, "side", 1, null));
        var sut = CreateSupperDishService();

        await sut.RemoveSupperDishAsync(FutureDate, side.Id, entry.Id);

        var reloaded = await _db.CalendarEvents.AsNoTracking().SingleAsync(e => e.Id == entry.Id);
        Assert.Equal(CalendarEventStatus.Cooked, reloaded.Status);
        Assert.Equal(preparedAt, reloaded.PreparedAtUtc);
        Assert.Equal(FutureDate, reloaded.PreparedOn);
        Assert.NotNull(reloaded.PreparationPlanToken);
    }
}
