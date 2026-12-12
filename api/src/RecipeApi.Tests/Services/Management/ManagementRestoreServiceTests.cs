using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using CalendarEventBackupEntry = global::RecipeApi.Services.Management.CalendarEventBackupEntry;
using HostingGuestTokenBackupDto = global::RecipeApi.Services.Management.HostingGuestTokenBackupDto;
using HostingOccasionBackupDto = global::RecipeApi.Services.Management.HostingOccasionBackupDto;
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
        Func<string, CancellationToken, Task<List<CalendarEventBackupEntry>>>? readCalendarEvents = null)
    {
        return _restoreService.RestoreAsync(
            readSupperServings ?? (_ => Task.CompletedTask),
            restoreSupperServings ?? (_ => Task.CompletedTask),
            restoreInterest ?? ((_, _, _) => Task.CompletedTask),
            readCalendarEvents ?? ReadDefaultCalendarEventsAsync,
            CancellationToken.None);
    }

    private static async Task<List<CalendarEventBackupEntry>> ReadDefaultCalendarEventsAsync(string path, CancellationToken ct)
    {
        var json = await File.ReadAllTextAsync(path, ct);
        return JsonSerializer.Deserialize<List<CalendarEventBackupEntry>>(json, JsonDefaults.CamelCase) ?? [];
    }

    [Fact]
    public async Task RestoreAsync_RestoresWeeklyPlans_CalendarEventsWithDishes_AndInitializesMissingWeeklyPlans()
    {
        var recipeId = Guid.NewGuid();
        var missingRecipeId = Guid.NewGuid();
        await _recipeStore.WriteInfoAsync(new RecipeInfo { Id = recipeId, Name = "Tacos" });

        var planId = Guid.NewGuid();
        var planMonday = new DateOnly(2026, 11, 30);
        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "weekly-plans.json"),
            JsonSerializer.Serialize(new[]
            {
                new WeeklyPlan { Id = planId, WeekStartDate = planMonday, Status = WeeklyPlanStatus.VotingOpen }
            }, JsonDefaults.CamelCase));

        var eventId = Guid.NewGuid();
        var eventDate = new DateOnly(2026, 12, 9); // Wednesday -> Monday 2026-12-07
        var calendarEvent = new CalendarEvent { Id = eventId, Date = eventDate, MealSlot = 0 };
        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "calendar-events.json"),
            JsonSerializer.Serialize(new[]
            {
                new CalendarEventBackupEntry(calendarEvent, null)
            }, JsonDefaults.CamelCase));

        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "supper-dishes.json"),
            JsonSerializer.Serialize(new[]
            {
                new SupperDishBackupDto(eventId, missingRecipeId, "main", 0, null, null),
                new SupperDishBackupDto(eventId, recipeId, "side", 1, null, null),
            }, JsonDefaults.CamelCase));

        var result = await RunRestoreAsync();

        Assert.Equal(0, result.Errors);
        Assert.Equal(1, result.WeeklyPlansRestored);
        Assert.Equal(1, result.CalendarEventsRestored);

        var dishes = await _db.SupperDishes.Where(d => d.OccurrenceId == eventId).ToListAsync();
        var dish = Assert.Single(dishes);
        Assert.Equal(recipeId, dish.RecipeId);
        // Promoted to position 0 since position 0 dish was missing
        Assert.Equal((short)0, dish.Position);

        // Forward-compatibility weekly plan initialized for 2026-12-07
        var expectedMonday = new DateOnly(2026, 12, 7);
        var autoPlan = await _db.WeeklyPlans.FirstOrDefaultAsync(p => p.WeekStartDate == expectedMonday);
        Assert.NotNull(autoPlan);
        Assert.Equal(WeeklyPlanStatus.Locked, autoPlan.Status);
    }

    [Fact]
    public async Task RestoreAsync_InvalidSupperDishesForPreparedEvent_IncrementsErrorsAndSkipsEvents()
    {
        var eventId = Guid.NewGuid();
        var preparedEvent = new CalendarEvent
        {
            Id = eventId,
            Date = new DateOnly(2026, 12, 8),
            MealSlot = 0,
            PreparedOn = new DateOnly(2026, 12, 8),
            PreparedAtUtc = DateTimeOffset.UtcNow,
        };

        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "calendar-events.json"),
            JsonSerializer.Serialize(new[]
            {
                new CalendarEventBackupEntry(preparedEvent, null)
            }, JsonDefaults.CamelCase));

        // Empty supper-dishes array -> prepared event has no dishes
        await File.WriteAllTextAsync(Path.Combine(_dataRoot, "supper-dishes.json"), "[]");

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

        // A token can only outlive its occasion's schedule entry, so the occasion row already exists.
        _db.HostingOccasions.Add(new HostingOccasion { Id = occasionId, SupperDate = new DateOnly(2026, 12, 10) });
        _db.HostingGuestTokens.Add(new HostingGuestToken
        {
            TokenSha256 = "stale-hash",
            OccasionId = occasionId,
            ParticipantId = participantId,
        });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "hosting-occasions.json"),
            JsonSerializer.Serialize(new[]
            {
                new HostingOccasionBackupDto(
                    occasionId,
                    missingEntryId,
                    new DateOnly(2026, 12, 10),
                    "open",
                    1,
                    "{}",
                    DateTimeOffset.UtcNow,
                    DateTimeOffset.UtcNow)
            }, JsonDefaults.CamelCase));

        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "hosting-guest-tokens.json"),
            JsonSerializer.Serialize(new[]
            {
                new HostingGuestTokenBackupDto("fresh-hash", occasionId, participantId),
                new HostingGuestTokenBackupDto("orphan-hash", Guid.NewGuid(), participantId),
            }, JsonDefaults.CamelCase));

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
        await File.WriteAllTextAsync(
            Path.Combine(_dataRoot, "hosting-occasions.json"),
            JsonSerializer.Serialize(new[]
            {
                new HostingOccasionBackupDto(
                    Guid.NewGuid(),
                    null,
                    new DateOnly(2026, 12, 10),
                    "open",
                    1,
                    "[]",
                    DateTimeOffset.UtcNow,
                    DateTimeOffset.UtcNow)
            }, JsonDefaults.CamelCase));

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
