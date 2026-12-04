using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Workflow;
using Xunit;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class SupperDishesRecoveryPostgresTests : IAsyncLifetime, IDisposable
{
    private readonly string _database = "wfs_dishes_recovery_" + Guid.NewGuid().ToString("N");
    private readonly string _backup = Path.Combine(Path.GetTempPath(), "wfs-dishes-recovery-" + Guid.NewGuid().ToString("N"));
    private NpgsqlConnection _admin = null!;
    private string _connection = null!;
    private TestWebApplicationFactory _app = null!;

    public async Task InitializeAsync()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        _admin = new(settings.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _database);
        settings.Database = _database;
        _connection = settings.ConnectionString;
        await using var sql = new NpgsqlConnection(_connection);
        await sql.OpenAsync();
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql"))) root = root.Parent;
        await PostgresScript.ExecuteAsync(sql, await File.ReadAllTextAsync(Path.Combine(root!.FullName, "database", "schema.sql")));
        _app = await TestWebApplicationFactory.CreateWithAuthAsync(configurationOverrides: new()
        {
            ["Tests:PostgresConnectionString"] = _connection,
            ["Tests:LocalRecipeStore"] = "true",
            ["Recovery:BackupRoot"] = _backup,
            ["Recovery:WaitSeconds"] = "10"
        }, configureServices: RegisterManagement);
    }

    public async Task DisposeAsync()
    {
        if (_app is not null) await _app.DisposeAsync();
        if (_admin is not null)
        {
            await PostgresScript.DropDatabaseAsync(_admin, _database);
            await _admin.DisposeAsync();
            _admin = null!;
        }
        if (Directory.Exists(_backup)) Directory.Delete(_backup, true);
    }

    public void Dispose()
    {
        _admin?.Dispose();
        _admin = null!;
    }

    private static void RegisterManagement(IServiceCollection services)
    {
        services.AddScoped<DemoWorkflowSeeder>();
        services.AddScoped<IWorkflowProcessor, WorkflowProcessor>();
        foreach (var processor in new[] { "CaptureDemoState", "RestoreDemoState" })
            services.AddScoped<IWorkflowProcessor>(sp => new ManagementProcessor(sp.GetRequiredService<ManagementService>(), sp.GetRequiredService<RecipeDbContext>(), processor));
    }

    private static string SelectedDemoBaseline(IServiceScope scope)
    {
        var root = Path.Combine(scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root, "demo");
        var selected = File.ReadAllText(Path.Combine(root, "current")).Trim();
        Assert.True(Guid.TryParseExact(selected, "N", out _));
        return Path.Combine(root, selected);
    }

    [PostgresFact]
    public async Task ExactRecoverySnapshot_RoundTripsMultiDishSupper_WithRolesOrderAndPreparation()
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var lasagna = new Recipe { Name = "Lasagna", IsReady = true, MealTypes = ["Supper"] };
        var salad = new Recipe { Name = "Caesar Salad", IsReady = true, MealTypes = ["Sides"] };
        var tiramisu = new Recipe { Name = "Tiramisu", IsReady = true, MealTypes = ["Dessert"] };
        db.Recipes.AddRange(lasagna, salad, tiramisu);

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
        db.CalendarEvents.Add(supper);
        db.SupperDishes.AddRange(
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
        await db.SaveChangesAsync();

        var recovery = scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>();
        var snapshot = await recovery.CaptureAsync(CancellationToken.None);

        db.SupperDishes.RemoveRange(db.SupperDishes);
        db.CalendarEvents.RemoveRange(db.CalendarEvents);
        var otherOccurrence = Guid.NewGuid();
        db.CalendarEvents.Add(new CalendarEvent
        {
            Id = otherOccurrence,
            Date = new DateOnly(2026, 10, 18),
            Status = CalendarEventStatus.Planned
        });
        db.SupperDishes.Add(new SupperDish { OccurrenceId = otherOccurrence, RecipeId = salad.Id, Role = "side", Position = 0 });
        await db.SaveChangesAsync();

        for (var attempt = 0; attempt < 2; attempt++)
        {
            await recovery.RestoreExactAsync(snapshot.SnapshotId!.Value, CancellationToken.None);
            db.ChangeTracker.Clear();

            var restoredEvent = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync();
            Assert.Equal(occurrenceId, restoredEvent.Id);
            Assert.Equal(lasagna.Id, restoredEvent.HeadlineRecipeId());

            var dishes = await db.SupperDishes.OrderBy(d => d.Position).ToListAsync();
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

    [PostgresFact]
    public async Task DemoCaptureAndReset_ClearsSupperDishesWithCalendar()
    {
        using var scope = _app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var lasagna = new Recipe { Name = "Lasagna", IsReady = true, MealTypes = ["Supper"] };
        var salad = new Recipe { Name = "Caesar Salad", IsReady = true, MealTypes = ["Sides"] };
        db.Recipes.AddRange(lasagna, salad);

        var capturedId = Guid.NewGuid();
        db.CalendarEvents.Add(new CalendarEvent
        {
            Id = capturedId,
            Date = new DateOnly(2026, 10, 17),
            Status = CalendarEventStatus.Planned
        });
        db.SupperDishes.AddRange(
            new SupperDish { OccurrenceId = capturedId, RecipeId = lasagna.Id, Role = "main", Position = 0 },
            new SupperDish { OccurrenceId = capturedId, RecipeId = salad.Id, Role = "side", Position = 1 });
        await db.SaveChangesAsync();

        var management = scope.ServiceProvider.GetRequiredService<ManagementService>();
        await management.CaptureDemoStateAsync();

        var baseline = SelectedDemoBaseline(scope);
        using (var dispositions = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(baseline, "dispositions.json"))))
        {
            Assert.Equal("clear", dispositions.RootElement.GetProperty("supper_dishes").GetString());
        }
        Assert.Equal("[]", await File.ReadAllTextAsync(Path.Combine(baseline, "tables/supper_dishes.json")));

        var visitorId = Guid.NewGuid();
        db.CalendarEvents.Add(new CalendarEvent
        {
            Id = visitorId,
            Date = new DateOnly(2026, 10, 18),
            Status = CalendarEventStatus.Planned
        });
        db.SupperDishes.Add(new SupperDish
        {
            OccurrenceId = visitorId,
            RecipeId = salad.Id,
            Role = "side",
            Position = 0,
            PreparedOn = new DateOnly(2026, 10, 17),
            PreparedAtUtc = DateTimeOffset.Parse("2026-10-17T15:00:00Z")
        });
        await db.SaveChangesAsync();

        var restored = await management.RestoreDemoStateAsync();
        db.ChangeTracker.Clear();

        Assert.Empty(await db.CalendarEvents.ToListAsync());
        Assert.Empty(await db.SupperDishes.ToListAsync());
        Assert.NotNull(restored.StateCounts);
        Assert.Equal(0, restored.StateCounts!["supper_dishes"]);
    }
}
