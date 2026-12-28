using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using HostingGuestTokenBackupDto = global::RecipeApi.Services.Management.HostingGuestTokenBackupDto;
using ManagementRestoreService = global::RecipeApi.Services.Management.ManagementRestoreService;
using SupperDishBackupDto = global::RecipeApi.Services.Management.SupperDishBackupDto;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Management;

public class ManagementRestoreServiceTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private IRecipeStore _recipeStore = null!;
    private ManagementRestoreService _restoreService = null!;
    private string _dataRoot = null!;
    private string SyncDir => Path.Combine(_dataRoot, "sync");
    private string HouseholdStatePath => Path.Combine(SyncDir, "household-state.json");
    private string WeeklyPlansPath => Path.Combine(SyncDir, "weekly-plans.jsonl");

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _recipeStore = _scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        _restoreService = _scope.ServiceProvider.GetRequiredService<ManagementRestoreService>();
        _dataRoot = _scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root;
        Directory.CreateDirectory(_dataRoot);
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    private Task<SeedResult> RunRestoreAsync(
        Func<CancellationToken, Task>? readSupperServings = null,
        Func<CancellationToken, Task>? restoreSupperServings = null,
        Func<string, bool, CancellationToken, Task>? restoreInterest = null,
        Func<string, CancellationToken, Task<List<CalendarEvent>>>? readCalendarEvents = null)
    {
        return _restoreService.RestoreAsync(
            readSupperServings ?? (_ => Task.CompletedTask),
            restoreSupperServings ?? (_ => Task.CompletedTask),
            restoreInterest ?? ((_, _, _) => Task.CompletedTask),
            readCalendarEvents ?? ReadDefaultCalendarEventsAsync,
            CancellationToken.None);
    }

    private static async Task<List<CalendarEvent>> ReadDefaultCalendarEventsAsync(string path, CancellationToken ct)
    {
        var json = await File.ReadAllTextAsync(path, ct);
        return JsonSerializer.Deserialize<List<CalendarEvent>>(json, JsonDefaults.CamelCase) ?? [];
    }

    private async Task WriteHouseholdStateAsync(object payload)
    {
        Directory.CreateDirectory(SyncDir);
        await File.WriteAllTextAsync(HouseholdStatePath, JsonSerializer.Serialize(payload, JsonDefaults.CamelCase));
    }

    [Fact]
    public async Task RestoreAsync_RestoresWeeklyPlans_CalendarEventsWithDishes_AndInitializesMissingWeeklyPlans()
    {
        var recipeId = Guid.NewGuid();
        var missingRecipeId = Guid.NewGuid();
        await _recipeStore.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Tacos" });

        var planId = Guid.NewGuid();
        var planMonday = new DateOnly(2026, 11, 30);
        Directory.CreateDirectory(SyncDir);
        await File.WriteAllTextAsync(
            WeeklyPlansPath,
            JsonSerializer.Serialize(
                new WeeklyPlan
                {
                    Id = planId,
                    WeekStartDate = planMonday,
                    Status = WeeklyPlanStatus.VotingOpen,
                    GroceryDemandEvidence = "{\"items\":[{\"key\":\"tacos\"}]}"
                },
                new JsonSerializerOptions(JsonDefaults.CamelCase) { WriteIndented = false }) + Environment.NewLine);

        var eventId = Guid.NewGuid();
        var eventDate = new DateOnly(2026, 12, 9);
        await WriteHouseholdStateAsync(new
        {
            schemaVersion = 1,
            exportedAtUtc = DateTimeOffset.UtcNow,
            calendarEvents = new[]
            {
                new
                {
                    id = eventId,
                    date = eventDate,
                    status = CalendarEventStatus.Planned,
                    mealSlot = (short)0,
                    dishes = new[]
                    {
                        new SupperDishBackupDto(eventId, missingRecipeId, "main", 0, null, null),
                        new SupperDishBackupDto(eventId, recipeId, "side", 1, null, null),
                    }
                }
            }
        });

        var result = await RunRestoreAsync();

        Assert.Equal(0, result.Errors);
        Assert.Equal(1, result.WeeklyPlansRestored);
        Assert.Equal(1, result.CalendarEventsRestored);

        var restoredPlan = await _db.WeeklyPlans.SingleAsync(p => p.Id == planId);
        Assert.Equal("{\"items\":[{\"key\":\"tacos\"}]}", restoredPlan.GroceryDemandEvidence);

        var dishes = await _db.SupperDishes.Where(d => d.OccurrenceId == eventId).ToListAsync();
        var dish = Assert.Single(dishes);
        Assert.Equal(recipeId, dish.RecipeId);
        Assert.Equal((short)0, dish.Position);

        var expectedMonday = new DateOnly(2026, 12, 7);
        var autoPlan = await _db.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == expectedMonday);
        Assert.NotNull(autoPlan);
        Assert.Equal(WeeklyPlanStatus.Locked, autoPlan.Status);
    }

    [Fact]
    public async Task RestoreAsync_InvalidSupperDishesForPreparedEvent_IncrementsErrorsAndSkipsEvents()
    {
        var eventId = Guid.NewGuid();
        await WriteHouseholdStateAsync(new
        {
            schemaVersion = 1,
            exportedAtUtc = DateTimeOffset.UtcNow,
            calendarEvents = new[]
            {
                new
                {
                    id = eventId,
                    date = new DateOnly(2026, 12, 8),
                    status = CalendarEventStatus.Cooked,
                    mealSlot = (short)0,
                    preparedOn = new DateOnly(2026, 12, 8),
                    preparedAtUtc = DateTimeOffset.UtcNow,
                    dishes = Array.Empty<SupperDishBackupDto>()
                }
            }
        });

        var result = await RunRestoreAsync();

        Assert.True(result.Errors >= 1);
        Assert.Equal(0, result.CalendarEventsRestored);
        Assert.Empty(await _db.CalendarEvents.ToListAsync());
    }

    [Fact]
    public async Task RestoreAsync_HostingOccasionWithMissingScheduleEntry_DowngradesToCancelled_AndPrunesStaleTokens()
    {
        var occasionId = Guid.NewGuid();
        var missingEntryId = Guid.NewGuid();
        var participantId = Guid.NewGuid();

        _db.HostingOccasions.Add(new HostingOccasion { Id = occasionId, SupperDate = new DateOnly(2026, 12, 10) });
        _db.HostingGuestTokens.Add(new HostingGuestToken
        {
            TokenSha256 = "stale-hash",
            OccasionId = occasionId,
            ParticipantId = participantId,
        });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await WriteHouseholdStateAsync(new
        {
            schemaVersion = 1,
            exportedAtUtc = DateTimeOffset.UtcNow,
            hostingOccasions = new[]
            {
                new
                {
                    id = occasionId,
                    scheduleEntryId = missingEntryId,
                    supperDate = new DateOnly(2026, 12, 10),
                    status = "open",
                    version = 1,
                    document = "{}",
                    createdAt = DateTimeOffset.UtcNow,
                    updatedAt = DateTimeOffset.UtcNow,
                    guestTokens = new[]
                    {
                        new HostingGuestTokenBackupDto("fresh-hash", occasionId, participantId),
                        new HostingGuestTokenBackupDto("orphan-hash", Guid.NewGuid(), participantId),
                    }
                }
            }
        });

        var result = await RunRestoreAsync();

        Assert.Equal(0, result.Errors);
        var occasion = await _db.HostingOccasions.SingleAsync(o => o.Id == occasionId);
        Assert.Equal("cancelled", occasion.Status);
        Assert.Null(occasion.ScheduleEntryId);

        var tokens = await _db.HostingGuestTokens.ToListAsync();
        var token = Assert.Single(tokens);
        Assert.Equal("fresh-hash", token.TokenSha256);
    }

    [Fact]
    public async Task RestoreAsync_InvalidHostingOccasionDocument_IncrementsErrors()
    {
        await WriteHouseholdStateAsync(new
        {
            schemaVersion = 1,
            exportedAtUtc = DateTimeOffset.UtcNow,
            hostingOccasions = new[]
            {
                new
                {
                    id = Guid.NewGuid(),
                    scheduleEntryId = (Guid?)null,
                    supperDate = new DateOnly(2026, 12, 10),
                    status = "open",
                    version = 1,
                    document = "[]",
                    createdAt = DateTimeOffset.UtcNow,
                    updatedAt = DateTimeOffset.UtcNow,
                    guestTokens = Array.Empty<HostingGuestTokenBackupDto>()
                }
            }
        });

        var result = await RunRestoreAsync();

        Assert.True(result.Errors >= 1);
    }

    [Fact]
    public async Task RestoreAsync_BackfillsFinishedDishIndex_WhenStructuredContentIsNull()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Legacy Soup",
            FinishedDishIndex = -1,
            StructuredContent = null,
        });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Legacy Soup",
            FinishedDishImageIndex = 2,
        });

        var result = await RunRestoreAsync();

        Assert.Equal(0, result.Errors);
        Assert.Equal(1, result.FinishedDishIndicesBackfilled);
        _db.ChangeTracker.Clear();
        var saved = await _db.Recipes.SingleAsync(r => r.Id == recipeId);
        Assert.Equal(2, saved.FinishedDishIndex);
    }

    [Fact]
    public async Task RestoreAsync_PreservesFinishedDishIndex_WhenSeedSkipsUnfinishedRecipe()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Unfinished Soup",
            FinishedDishIndex = -1,
            StructuredContent = null,
        });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "",
            IsReady = true,
            FinishedDishImageIndex = 2,
        });

        var result = await RunRestoreAsync();

        Assert.Equal(1, result.Errors);
        Assert.Equal(0, result.RecipesUpdated);
        Assert.Equal(1, result.FinishedDishIndicesBackfilled);
        _db.ChangeTracker.Clear();
        var saved = await _db.Recipes.SingleAsync(r => r.Id == recipeId);
        Assert.Equal(2, saved.FinishedDishIndex);
    }

    [Fact]
    public async Task RestoreAsync_InvalidSupperServingsCallback_IncrementsErrorsAndStillCompletes()
    {
        var restoreCalled = false;
        var result = await RunRestoreAsync(
            readSupperServings: _ => throw new InvalidDataException("corrupt servings"),
            restoreSupperServings: _ =>
            {
                restoreCalled = true;
                return Task.CompletedTask;
            });

        Assert.Equal(1, result.Errors);
        Assert.True(restoreCalled);
    }
}
