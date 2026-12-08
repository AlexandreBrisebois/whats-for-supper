using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

// Isolated disposable databases only; the supplied connection is used to create/drop them.
public class NonCookingPostgresTests
{
    [NonCookingPostgresTheory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task InstallAndCompatibility_PersistLabelsLockSwapAndRejectInvalidRows(bool upgrade)
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        var database = $"wfs_noncooking_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, database);
        try
        {
            settings.Database = database;
            await using var connection = new NpgsqlConnection(settings.ConnectionString);
            await connection.OpenAsync();
            var schema = ReadSql("schema.sql");
            if (upgrade)
                schema = string.Join('\n', schema.Split('\n').Where(line => !line.Contains("non_cooking_")));
            await PostgresScript.ExecuteAsync(connection, schema);
            var monday = new DateOnly(2026, 10, 12);
            await using (var insertCmd = new NpgsqlCommand("INSERT INTO calendar_events (date, status) VALUES ('2026-10-14', 3)", connection))
                await insertCmd.ExecuteNonQueryAsync();
            if (upgrade)
            {
                await PostgresScript.ExecuteAsync(connection, ReadSql("compatibility.sql"));
                // Simulate an existing installation with the previous constraint that prohibited preset notes.
                const string oldConstraint = "CONSTRAINT calendar_events_non_cooking_check CHECK ((non_cooking_kind IS NULL AND non_cooking_label IS NULL) OR (non_cooking_kind IS NOT NULL AND status = 3 AND ((non_cooking_kind IN ('order_in', 'eating_out', 'mystery') AND non_cooking_label IS NULL) OR (non_cooking_kind = 'custom' AND non_cooking_label IS NOT NULL AND char_length(btrim(non_cooking_label)) >= 1 AND char_length(btrim(non_cooking_label)) <= 80))))";
                const string downgradeSql = "ALTER TABLE calendar_events DROP CONSTRAINT calendar_events_non_cooking_check; ALTER TABLE calendar_events ADD " + oldConstraint + "; COMMENT ON COLUMN calendar_events.non_cooking_label IS NULL";
                await using (var downgradeCmd = new NpgsqlCommand(downgradeSql, connection))
                    await downgradeCmd.ExecuteNonQueryAsync();
                await PostgresScript.ExecuteAsync(connection, ReadSql("compatibility.sql"));
            }
            // Upgrade the previous marker without rebuilding an already-current constraint.
            object? markedConstraintOid;
            await using (var oidCmd = new NpgsqlCommand("SELECT oid FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'", connection))
                markedConstraintOid = await oidCmd.ExecuteScalarAsync();
            await using (var commentCmd = new NpgsqlCommand("COMMENT ON COLUMN calendar_events.non_cooking_label IS NULL; COMMENT ON CONSTRAINT calendar_events_non_cooking_check ON calendar_events IS 'wfs-non-cooking-optional-notes-v1'", connection))
                await commentCmd.ExecuteNonQueryAsync();
            await PostgresScript.ExecuteAsync(connection, ReadSql("compatibility.sql"));
            await using (var oidCheckCmd = new NpgsqlCommand("SELECT oid FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'", connection))
                Assert.Equal(markedConstraintOid, await oidCheckCmd.ExecuteScalarAsync());
            await using (var objDescCmd = new NpgsqlCommand("SELECT obj_description(oid, 'pg_constraint') FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'", connection))
                Assert.Equal(DBNull.Value, await objDescCmd.ExecuteScalarAsync());
            await using (var colDescCmd = new NpgsqlCommand("SELECT col_description('calendar_events'::regclass, attnum) FROM pg_attribute WHERE attrelid = 'calendar_events'::regclass AND attname = 'non_cooking_label'", connection))
                Assert.Equal("wfs-non-cooking-optional-notes-v1", await colDescCmd.ExecuteScalarAsync());
            await using var db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(settings.ConnectionString).Options);
            var publisher = new Mock<IScheduleEventPublisher>().Object;
            var clock = new FixedClock();
            var emptyConfig = new ConfigurationBuilder().Build();
            var readService = new ScheduleReadService(db, clock, new DeploymentCalendar(emptyConfig), null, null, null);
            var service = RecipeApi.Tests.Infrastructure.TestScheduleService.Create(db, publisher, RecipeApi.Tests.Infrastructure.TestGroceryRecomputeService.Create(db, new AisleMapper(), clock, new DeploymentCalendar(emptyConfig), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.For(db), publisher), clock, new DeploymentCalendar(emptyConfig), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(db, clock, new DeploymentCalendar(emptyConfig)), new SupperProjectionInvalidation(db, clock, new DeploymentCalendar(emptyConfig)), readService);
            var movement = new ScheduleMovementService(db, NullLogger<ScheduleMovementService>.Instance, publisher, RecipeApi.Tests.Infrastructure.TestGroceryRecomputeService.Create(db, new AisleMapper(), clock, new DeploymentCalendar(emptyConfig), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.For(db), publisher), clock, new DeploymentCalendar(emptyConfig), new SupperProjectionInvalidation(db, clock, new DeploymentCalendar(emptyConfig)), readService);
            var voting = new ScheduleVotingService(db, publisher, clock, new DeploymentCalendar(emptyConfig), readService);
            await service.ValidateDayAsync("2026-10-13", new ValidationDto(3, NonCooking: new NonCookingPlanDto("custom", "Supper at Grandma’s")));
            await voting.OpenVotingAsync(0);
            await voting.LockScheduleAsync(0);
            db.ChangeTracker.Clear();
            var plan = await db.CalendarEvents.SingleAsync(e => e.Date == monday.AddDays(1));
            Assert.Equal(CalendarEventStatus.Skipped, plan.Status);
            Assert.Equal("Supper at Grandma’s", plan.NonCookingLabel);
            var recipeId = Guid.NewGuid();
            db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta", Ingredients = "[]" });
            db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = monday, Dishes = SupperDishTestHelpers.SingleDish(recipeId), Status = CalendarEventStatus.Planned });
            await db.SaveChangesAsync();
            await movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, FromIndex: 0));
            db.ChangeTracker.Clear();
            Assert.Equal("Supper at Grandma’s", (await db.CalendarEvents.SingleAsync(e => e.Date == monday)).NonCookingLabel);
            Assert.Null((await db.CalendarEvents.SingleAsync(e => e.Date == monday.AddDays(1))).NonCookingKind);
            var schedule = await service.GetScheduleAsync(0);
            Assert.Equal("order_in", Assert.IsType<NotCookingPlan>(schedule.Days[2].Plan).NotCooking.Kind);
            await service.ValidateDayAsync("2026-10-18", new ValidationDto(3, NonCooking: new NonCookingPlanDto("mystery")));
            db.ChangeTracker.Clear();
            var mystery = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == monday.AddDays(6));
            Assert.Equal("mystery", mystery.NonCookingKind);
            Assert.Null(mystery.NonCookingLabel);
            Assert.Empty(mystery.Dishes);
            await using var invalidCustomCmd = new NpgsqlCommand("INSERT INTO calendar_events (date,status,non_cooking_kind,non_cooking_label) VALUES ('2026-10-15',3,'custom','')", connection);
            var failure = await Assert.ThrowsAsync<PostgresException>(() => invalidCustomCmd.ExecuteNonQueryAsync());
            Assert.Equal("23514", failure.SqlState);

            foreach (var kind in new[] { "order_in", "eating_out" })
            {
                await service.ValidateDayAsync("2026-10-17", new ValidationDto(3, NonCooking: new NonCookingPlanDto(kind, "  Luigi’s  ")));
                db.ChangeTracker.Clear();
                var noted = await db.CalendarEvents.SingleAsync(e => e.Date == monday.AddDays(5));
                Assert.Equal(kind, noted.NonCookingKind);
                Assert.Equal("Luigi’s", noted.NonCookingLabel);
                // Repeated compatibility application preserves saved notes and its installed constraint.
                object? oidBefore;
                await using (var oidBeforeCmd = new NpgsqlCommand("SELECT oid FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'", connection))
                    oidBefore = await oidBeforeCmd.ExecuteScalarAsync();
                await PostgresScript.ExecuteAsync(connection, ReadSql("compatibility.sql"));
                await using (var oidAfterCmd = new NpgsqlCommand("SELECT oid FROM pg_constraint WHERE conname = 'calendar_events_non_cooking_check'", connection))
                    Assert.Equal(oidBefore, await oidAfterCmd.ExecuteScalarAsync());
                Assert.Equal("Luigi’s", Assert.IsType<NotCookingPlan>((await service.GetScheduleAsync(0)).Days[5].Plan).NotCooking.CustomLabel);
                await service.ValidateDayAsync("2026-10-17", new ValidationDto(3, NonCooking: new NonCookingPlanDto(kind, "   ")));
                db.ChangeTracker.Clear();
                Assert.Null((await db.CalendarEvents.SingleAsync(e => e.Date == monday.AddDays(5))).NonCookingLabel);
                await using var invalidLengthCmd = new NpgsqlCommand("UPDATE calendar_events SET non_cooking_label = repeat('x', 81) WHERE date = '2026-10-17'", connection);
                var invalid = await Assert.ThrowsAsync<PostgresException>(() => invalidLengthCmd.ExecuteNonQueryAsync());
                Assert.Equal("23514", invalid.SqlState);
            }

            var barrier = new ConcurrentReadBarrier();
            async Task<bool> ConcurrentSave()
            {
                await using var concurrentDb = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>()
                    .UseNpgsql(settings.ConnectionString).AddInterceptors(barrier).Options);
                var concurrentService = RecipeApi.Tests.Infrastructure.TestScheduleService.Create(concurrentDb, publisher, RecipeApi.Tests.Infrastructure.TestGroceryRecomputeService.Create(concurrentDb, new AisleMapper(), clock, new DeploymentCalendar(emptyConfig), RecipeApi.Tests.Infrastructure.TestGroceryCoordinator.For(concurrentDb), publisher), clock, new DeploymentCalendar(emptyConfig), RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(concurrentDb, clock, new DeploymentCalendar(emptyConfig)), new SupperProjectionInvalidation(concurrentDb, clock, new DeploymentCalendar(emptyConfig)), new ScheduleReadService(concurrentDb, clock, new DeploymentCalendar(emptyConfig), null, null, null));
                try
                {
                    await concurrentService.ValidateDayAsync("2026-10-16", new ValidationDto(3, NonCooking: new NonCookingPlanDto("eating_out")));
                    return true;
                }
                catch (NonCookingPlanConflictException) { return false; }
                catch (PostgresException ex) when (ex.SqlState == "40001") { return false; }
            }
            var saved = await Task.WhenAll(ConcurrentSave(), ConcurrentSave());
            Assert.Single(saved, success => success);
            Assert.Single(saved, success => !success);
            db.ChangeTracker.Clear();
            Assert.Single(await db.CalendarEvents.Where(e => e.Date == new DateOnly(2026, 10, 16)).ToListAsync());
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(admin, database);
        }
    }

    private static string ReadSql(string name)
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            var path = Path.Combine(directory.FullName, "api", "database", name);
            if (File.Exists(path)) return File.ReadAllText(path);
            directory = directory.Parent;
        }
        throw new FileNotFoundException(name);
    }
    private sealed class FixedClock : IClock { public DateTimeOffset UtcNow => new(2026, 10, 12, 12, 0, 0, TimeSpan.Zero); }
    private sealed class ConcurrentReadBarrier : DbCommandInterceptor
    {
        private readonly TaskCompletionSource _bothRead = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _arrivals;
        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command, CommandExecutedEventData eventData,
            DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("FROM calendar_events"))
            {
                if (Interlocked.Increment(ref _arrivals) == 2) _bothRead.TrySetResult();
                await _bothRead.Task.WaitAsync(TimeSpan.FromSeconds(10), cancellationToken);
            }
            return result;
        }
    }

    public sealed class NonCookingPostgresFactAttribute : FactAttribute
    {
        public NonCookingPostgresFactAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")))
                Skip = "Set WFS_TEST_POSTGRES_CONNECTION to an isolated PostgreSQL test admin connection.";
        }
    }
    public sealed class NonCookingPostgresTheoryAttribute : TheoryAttribute
    {
        public NonCookingPostgresTheoryAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")))
                Skip = "Set WFS_TEST_POSTGRES_CONNECTION to an isolated PostgreSQL test admin connection.";
        }
    }
}
