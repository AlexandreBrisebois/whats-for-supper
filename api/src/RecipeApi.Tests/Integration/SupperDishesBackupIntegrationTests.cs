using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class SupperDishesBackupIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private ManagementService _management = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?>
        {
            ["Tests:LocalRecipeStore"] = "true"
        });
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _management = _scope.ServiceProvider.GetRequiredService<ManagementService>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task BackupAndRestore_RoundTripsMultiDishSupper_WithRolesOrderAndPreparation()
    {
        var lasagna = new Recipe { Name = "Lasagna", IsReady = true, ImageCount = 1, MealTypes = ["Supper"] };
        var salad = new Recipe { Name = "Caesar Salad", IsReady = true, ImageCount = 1, MealTypes = ["Sides"] };
        var tiramisu = new Recipe { Name = "Tiramisu", IsReady = true, ImageCount = 1, MealTypes = ["Dessert"] };
        _db.Recipes.AddRange(lasagna, salad, tiramisu);

        var occurrenceId = Guid.NewGuid();
        var saturday = new DateOnly(2026, 10, 17);
        var yesterday = new DateOnly(2026, 10, 16);
        var yesterdayUtc = DateTimeOffset.Parse("2026-10-16T18:30:00Z");

        var supper = new CalendarEvent
        {
            Id = occurrenceId,
            Date = saturday,
            Status = CalendarEventStatus.Planned
        };
        _db.CalendarEvents.Add(supper);
        _db.SupperDishes.AddRange(
            new SupperDish { OccurrenceId = occurrenceId, RecipeId = lasagna.Id, Role = "main", Position = 0 },
            new SupperDish { OccurrenceId = occurrenceId, RecipeId = salad.Id, Role = "side", Position = 1 },
            new SupperDish
            {
                OccurrenceId = occurrenceId,
                RecipeId = tiramisu.Id,
                Role = "dessert",
                Position = 2,
                PreparedOn = yesterday,
                PreparedAtUtc = yesterdayUtc
            });
        await _db.SaveChangesAsync();

        await _management.BackupAsync();

        var dishesPath = Path.Combine(_scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root, "supper-dishes.json");
        Assert.True(File.Exists(dishesPath), "BackupAsync should write supper-dishes.json");
        var wire = await File.ReadAllTextAsync(dishesPath);
        Assert.Contains("\"occurrenceId\"", wire);
        Assert.Contains("\"recipeId\"", wire);
        Assert.Contains("\"preparedOn\"", wire);
        Assert.Contains("\"preparedAtUtc\"", wire);

        _db.SupperDishes.RemoveRange(_db.SupperDishes);
        _db.CalendarEvents.RemoveRange(_db.CalendarEvents);
        await _db.SaveChangesAsync();

        for (var attempt = 0; attempt < 2; attempt++)
        {
            var result = await _management.RestoreAsync();
            Assert.Equal(0, result.Errors);

            _db.ChangeTracker.Clear();
            var restoredEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync();
            Assert.Equal(occurrenceId, restoredEvent.Id);
            Assert.Equal(lasagna.Id, restoredEvent.HeadlineRecipeId());

            var dishes = await _db.SupperDishes
                .Where(d => d.OccurrenceId == occurrenceId)
                .OrderBy(d => d.Position)
                .ToListAsync();
            Assert.Equal(3, dishes.Count);

            Assert.Equal(lasagna.Id, dishes[0].RecipeId);
            Assert.Equal("main", dishes[0].Role);
            Assert.Equal((short)0, dishes[0].Position);
            Assert.Null(dishes[0].PreparedOn);
            Assert.Null(dishes[0].PreparedAtUtc);

            Assert.Equal(salad.Id, dishes[1].RecipeId);
            Assert.Equal("side", dishes[1].Role);
            Assert.Equal((short)1, dishes[1].Position);
            Assert.Null(dishes[1].PreparedOn);
            Assert.Null(dishes[1].PreparedAtUtc);

            Assert.Equal(tiramisu.Id, dishes[2].RecipeId);
            Assert.Equal("dessert", dishes[2].Role);
            Assert.Equal((short)2, dishes[2].Position);
            Assert.Equal(yesterday, dishes[2].PreparedOn);
            Assert.Equal(yesterdayUtc, dishes[2].PreparedAtUtc);
        }
    }

    [Fact]
    public async Task Restore_LegacyPreDishBackup_RestoresRecipeBearingEventAsSingleMainDish()
    {
        var pasta = new Recipe { Name = "Baked Ziti", IsReady = true, ImageCount = 1, MealTypes = ["Supper"] };
        var sideRecipe = new Recipe { Name = "Garlic Bread", IsReady = true, ImageCount = 1, MealTypes = ["Sides"] };
        _db.Recipes.AddRange(pasta, sideRecipe);
        await _db.SaveChangesAsync();

        var cookedEvent = PreparedCalendarMergeTests.Entry(pasta.Id);
        var cookedLegacyNode = JsonSerializer.SerializeToNode(cookedEvent, JsonDefaults.CamelCase)!.AsObject();
        cookedLegacyNode["recipeId"] = pasta.Id;
        var plannedEventId = Guid.NewGuid();
        var nonCookingEventId = Guid.NewGuid();
        var missingRecipeEventId = Guid.NewGuid();

        var legacyRows = new JsonArray(
            cookedLegacyNode,
            new JsonObject
            {
                ["id"] = plannedEventId,
                ["recipeId"] = sideRecipe.Id,
                ["date"] = "2026-10-17",
                ["status"] = "planned",
                ["mealSlot"] = 0
            },
            new JsonObject
            {
                ["id"] = nonCookingEventId,
                ["recipeId"] = null,
                ["date"] = "2026-10-18",
                ["status"] = "skipped",
                ["mealSlot"] = 0,
                ["nonCookingKind"] = "order_in",
                ["nonCookingLabel"] = "Pizza"
            },
            new JsonObject
            {
                ["id"] = missingRecipeEventId,
                ["recipeId"] = Guid.NewGuid(),
                ["date"] = "2026-10-19",
                ["status"] = "planned",
                ["mealSlot"] = 0
            });

        var dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        var dishesPath = Path.Combine(dataRoot, "supper-dishes.json");
        if (File.Exists(dishesPath)) File.Delete(dishesPath);
        await File.WriteAllTextAsync(Path.Combine(dataRoot, "calendar-events.json"), legacyRows.ToJsonString());

        var result = await _management.RestoreAsync();
        Assert.Equal(0, result.Errors);

        _db.ChangeTracker.Clear();
        var events = await _db.CalendarEvents.OrderBy(e => e.Date).ToListAsync();
        Assert.Equal(3, events.Count);
        Assert.DoesNotContain(events, e => e.Id == missingRecipeEventId);

        var restoredCookedDish = await _db.SupperDishes.SingleAsync(d => d.OccurrenceId == cookedEvent.Id);
        Assert.Equal(pasta.Id, restoredCookedDish.RecipeId);
        Assert.Equal("main", restoredCookedDish.Role);
        Assert.Equal((short)0, restoredCookedDish.Position);
        Assert.Equal(cookedEvent.PreparedOn, restoredCookedDish.PreparedOn);
        Assert.Equal(cookedEvent.PreparedAtUtc, restoredCookedDish.PreparedAtUtc);

        var restoredPlannedDish = await _db.SupperDishes.SingleAsync(d => d.OccurrenceId == plannedEventId);
        Assert.Equal(sideRecipe.Id, restoredPlannedDish.RecipeId);
        Assert.Equal("main", restoredPlannedDish.Role);
        Assert.Equal((short)0, restoredPlannedDish.Position);
        Assert.Null(restoredPlannedDish.PreparedOn);
        Assert.Null(restoredPlannedDish.PreparedAtUtc);

        Assert.Empty(await _db.SupperDishes.Where(d => d.OccurrenceId == nonCookingEventId).ToListAsync());
        Assert.Empty(events.Single(e => e.Id == nonCookingEventId).Dishes);
    }

    [Fact]
    public async Task Restore_MultiDishBackup_SkipsMissingRecipeDishes_AndPromotesRemainingHeadline()
    {
        var salad = new Recipe { Name = "Caesar Salad", IsReady = true, ImageCount = 1, MealTypes = ["Sides"] };
        _db.Recipes.Add(salad);
        await _db.SaveChangesAsync();

        var partialEventId = Guid.NewGuid();
        var allMissingEventId = Guid.NewGuid();
        var missingRecipeId = Guid.NewGuid();

        var eventsJson = new JsonArray(
            new JsonObject
            {
                ["id"] = partialEventId,
                ["date"] = "2026-10-17",
                ["status"] = "planned",
                ["mealSlot"] = 0
            },
            new JsonObject
            {
                ["id"] = allMissingEventId,
                ["date"] = "2026-10-18",
                ["status"] = "planned",
                ["mealSlot"] = 0
            });

        var dishesJson = new JsonArray(
            new JsonObject
            {
                ["occurrenceId"] = partialEventId,
                ["recipeId"] = missingRecipeId,
                ["role"] = "main",
                ["position"] = 0
            },
            new JsonObject
            {
                ["occurrenceId"] = partialEventId,
                ["recipeId"] = salad.Id,
                ["role"] = "side",
                ["position"] = 1
            },
            new JsonObject
            {
                ["occurrenceId"] = allMissingEventId,
                ["recipeId"] = missingRecipeId,
                ["role"] = "main",
                ["position"] = 0
            });

        var dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        await File.WriteAllTextAsync(Path.Combine(dataRoot, "calendar-events.json"), eventsJson.ToJsonString());
        await File.WriteAllTextAsync(Path.Combine(dataRoot, "supper-dishes.json"), dishesJson.ToJsonString());

        var result = await _management.RestoreAsync();
        Assert.Equal(0, result.Errors);

        _db.ChangeTracker.Clear();
        var restoredEvent = await _db.CalendarEvents.Include(e => e.Dishes).SingleAsync();
        Assert.Equal(partialEventId, restoredEvent.Id);
        Assert.Equal(salad.Id, restoredEvent.HeadlineRecipeId());

        var restoredDish = await _db.SupperDishes.SingleAsync();
        Assert.Equal(partialEventId, restoredDish.OccurrenceId);
        Assert.Equal(salad.Id, restoredDish.RecipeId);
        Assert.Equal("side", restoredDish.Role);
        Assert.Equal((short)0, restoredDish.Position);
    }
}
