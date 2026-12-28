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

        var statePath = Path.Combine(_scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root, "sync", "household-state.json");
        Assert.True(File.Exists(statePath), "BackupAsync should write sync/household-state.json");
        var wire = await File.ReadAllTextAsync(statePath);
        Assert.Contains("\"dishes\"", wire);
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

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Restore_PreDishCalendarBackup_IsRejected_AndLeavesCalendarUntouched(bool hasDishesFile)
    {
        var pasta = new Recipe { Name = "Baked Ziti", IsReady = true, ImageCount = 1, MealTypes = ["Supper"] };
        _db.Recipes.Add(pasta);
        await _db.SaveChangesAsync();

        var eventObj = new JsonObject
        {
            ["id"] = Guid.NewGuid(),
            ["recipeId"] = pasta.Id,
            ["date"] = "2026-10-17",
            ["status"] = "planned",
            ["mealSlot"] = 0
        };
        if (hasDishesFile) eventObj["dishes"] = new JsonArray();

        var dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        var syncDir = Path.Combine(dataRoot, "sync");
        Directory.CreateDirectory(syncDir);
        var envelope = new JsonObject
        {
            ["schemaVersion"] = 1,
            ["exportedAtUtc"] = DateTimeOffset.UtcNow,
            ["calendarEvents"] = new JsonArray(eventObj)
        };
        await File.WriteAllTextAsync(Path.Combine(syncDir, "household-state.json"), envelope.ToJsonString());

        var result = await _management.RestoreAsync();

        Assert.Equal(1, result.Errors);
        Assert.Equal(0, result.CalendarEventsRestored);
        _db.ChangeTracker.Clear();
        Assert.Empty(await _db.CalendarEvents.ToListAsync());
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
                ["mealSlot"] = 0,
                ["dishes"] = new JsonArray(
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
                    })
            },
            new JsonObject
            {
                ["id"] = allMissingEventId,
                ["date"] = "2026-10-18",
                ["status"] = "planned",
                ["mealSlot"] = 0,
                ["dishes"] = new JsonArray(
                    new JsonObject
                    {
                        ["occurrenceId"] = allMissingEventId,
                        ["recipeId"] = missingRecipeId,
                        ["role"] = "main",
                        ["position"] = 0
                    })
            });

        var dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        var syncDir = Path.Combine(dataRoot, "sync");
        Directory.CreateDirectory(syncDir);
        var envelope = new JsonObject
        {
            ["schemaVersion"] = 1,
            ["exportedAtUtc"] = DateTimeOffset.UtcNow,
            ["calendarEvents"] = eventsJson
        };
        await File.WriteAllTextAsync(Path.Combine(syncDir, "household-state.json"), envelope.ToJsonString());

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
