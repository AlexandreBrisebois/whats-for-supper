using System.Data.Common;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed partial class GroceryExtraPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime, IDisposable
{
    private readonly string database = $"wfs_grocery_extra_{Guid.NewGuid():N}";
    private NpgsqlConnection admin = null!;
    private string connection = null!;

    public async Task InitializeAsync()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        admin = new(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, database);
        try
        {
            settings.Database = database;
            connection = settings.ConnectionString;
            await using var sql = new NpgsqlConnection(connection);
            await sql.OpenAsync();
            var root = new DirectoryInfo(AppContext.BaseDirectory);
            while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql"))) root = root.Parent;
            await PostgresScript.ExecuteAsync(sql, await File.ReadAllTextAsync(Path.Combine(root!.FullName, "database", "schema.sql")));
        }
        catch
        {
            await DisposeAsync();
            throw;
        }
    }

    public async Task DisposeAsync()
    {
        if (admin is null) return;
        await PostgresScript.DropDatabaseAsync(admin, database);
        await admin.DisposeAsync();
        admin = null!;
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    private void Dispose(bool disposing)
    {
        if (!disposing) return;
        admin?.Dispose();
        admin = null!;
    }

    private RecipeDbContext Context(DbCommandInterceptor? interceptor = null)
    {
        var options = new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(connection);
        if (interceptor is not null) options.AddInterceptors(interceptor);
        return new(options.Options);
    }
    private static readonly DateTimeOffset Now = new(2026, 10, 20, 12, 0, 0, TimeSpan.Zero);
    private static GroceryExtraService Service(RecipeDbContext db) =>
        new(db, new FixedClock(), new DeploymentCalendar(new ConfigurationBuilder().Build()), new AisleMapper());

    [PostgresFact]
    public async Task ConcurrentRolloverConvergesAndPreservesSnapshotsAndEndedLineages()
    {
        var lineage = Guid.NewGuid();
        var ended = Guid.NewGuid();
        await using (var seed = Context())
        {
            seed.GroceryExtraOccurrences.Add(GroceryExtraOccurrence.Create(Guid.NewGuid(), lineage, new(2026, 9, 28),
                "Coffee", "coffee", "Beverages", Now.AddDays(-22)));
            var checkedRow = GroceryExtraOccurrence.Create(Guid.NewGuid(), ended, new(2026, 10, 5),
                "Soap", "soap", "Grocery", Now.AddDays(-15));
            checkedRow.Checked = true;
            seed.GroceryExtraOccurrences.Add(checkedRow);
            await seed.SaveChangesAsync();
        }

        await using var firstDb = Context();
        await using var secondDb = Context();
        var first = new GroceryExtraRolloverService(firstDb, new FixedClock(), new DeploymentCalendar(new ConfigurationBuilder().Build()));
        var second = new GroceryExtraRolloverService(secondDb, new FixedClock(), new DeploymentCalendar(new ConfigurationBuilder().Build()));
        await Task.WhenAll(first.ReconcileCurrentAsync(), second.ReconcileCurrentAsync());

        await using var verify = Context();
        var carried = await verify.GroceryExtraOccurrences.Where(row => row.LineageId == lineage).OrderBy(row => row.WeekStartDate).ToListAsync();
        Assert.Equal(4, carried.Count);
        Assert.Equal(4, carried.Select(row => row.WeekStartDate).Distinct().Count());
        Assert.Equal("Coffee", carried[0].Name);
        Assert.All(carried, row => Assert.Equal("Coffee", row.Name));
        Assert.All(carried, row => Assert.Equal("Beverages", row.GrocerySection));
        Assert.Null(carried[0].PredecessorId);
        for (var index = 1; index < carried.Count; index++)
            Assert.Equal(carried[index - 1].Id, carried[index].PredecessorId);
        Assert.Single(await verify.GroceryExtraOccurrences.Where(row => row.LineageId == ended).ToListAsync());
    }

    [PostgresFact]
    public async Task DatabaseConstraintsRejectDuplicateLineageWeekAndSuccessor()
    {
        await using var db = Context();
        var lineage = Guid.NewGuid();
        var predecessor = GroceryExtraOccurrence.Create(Guid.NewGuid(), lineage, new(2026, 10, 12), "Coffee", "coffee", "Grocery", Now);
        db.GroceryExtraOccurrences.Add(predecessor);
        await db.SaveChangesAsync();
        db.GroceryExtraOccurrences.AddRange(
            GroceryExtraOccurrence.Create(Guid.NewGuid(), lineage, new(2026, 10, 19), "Coffee", "coffee", "Grocery", Now, predecessor.Id),
            GroceryExtraOccurrence.Create(Guid.NewGuid(), lineage, new(2026, 10, 19), "Coffee", "coffee", "Grocery", Now, predecessor.Id));
        await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
    }

    [PostgresFact]
    public async Task GroceryExtra_VersionIsAnOptimisticConcurrencyToken()
    {
        var row = GroceryExtraOccurrence.Create(Guid.NewGuid(), Guid.NewGuid(), new(2026, 10, 19),
            "Coffee", "coffee", "Grocery", Now);
        await using (var seed = Context())
        {
            seed.GroceryExtraOccurrences.Add(row);
            await seed.SaveChangesAsync();
        }

        await using var first = Context();
        await using var second = Context();
        var firstCopy = await first.GroceryExtraOccurrences.SingleAsync(extra => extra.Id == row.Id);
        var secondCopy = await second.GroceryExtraOccurrences.SingleAsync(extra => extra.Id == row.Id);
        firstCopy.Name = "Coffee beans";
        firstCopy.Version++;
        secondCopy.Name = "Ground coffee";
        secondCopy.Version++;

        await first.SaveChangesAsync();
        await Assert.ThrowsAsync<DbUpdateConcurrencyException>(() => second.SaveChangesAsync());
    }

    [PostgresFact]
    public async Task ConcurrentSameClientCreateConvergesToOneIdempotentOccurrence()
    {
        var id = Guid.NewGuid();
        var request = new RecipeApi.Dto.CreateGroceryExtraRequest(id, new(2026, 10, 19), "Coffee");
        await using var firstDb = Context();
        await using var secondDb = Context();

        var results = await Task.WhenAll(Service(firstDb).CreateAsync(request), Service(secondDb).CreateAsync(request));

        Assert.Single(results, result => result.Created);
        Assert.Single(results, result => !result.Created);
        await using var verify = Context();
        Assert.Equal(id, (await verify.GroceryExtraOccurrences.SingleAsync()).Id);
    }

    [PostgresFact]
    public async Task ConcurrentExpectedVersionMutationsCommitExactlyOneWinner()
    {
        var id = Guid.NewGuid();
        await using (var seed = Context())
        {
            seed.GroceryExtraOccurrences.Add(GroceryExtraOccurrence.Create(id, id, new(2026, 10, 19),
                "Coffee", "coffee", "Beverages", Now));
            await seed.SaveChangesAsync();
        }
        var barrier = new GroceryExtraReadBarrier();
        await using var firstDb = Context(barrier);
        await using var secondDb = Context(barrier);

        static async Task<bool> Mutate(GroceryExtraService service, Guid occurrenceId, string section)
        {
            try
            {
                await service.UpdateAsync(occurrenceId, new(new(2026, 10, 19), 1, GrocerySection: section));
                return true;
            }
            catch (GroceryExtraConflictException)
            {
                return false;
            }
        }

        var results = await Task.WhenAll(Mutate(Service(firstDb), id, "Pantry"), Mutate(Service(secondDb), id, "Grocery"));

        Assert.Single(results, result => result);
        Assert.Single(results, result => !result);
        await using var verify = Context();
        var saved = await verify.GroceryExtraOccurrences.SingleAsync(row => row.Id == id);
        Assert.Equal(2, saved.Version);
        Assert.Contains(saved.GrocerySection, new[] { "Pantry", "Grocery" });
    }

    [PostgresFact]
    public async Task CompatibilityMigrationCreatesExtrasIdempotentlyWithoutResettingExistingData()
    {
        await using var sql = new NpgsqlConnection(connection);
        await sql.OpenAsync();
        await using (var setupCmd = new NpgsqlCommand("INSERT INTO ingredient_categories (normalized_key, grocery_section, source) VALUES ('coffee', 'Beverages', 'manual'); DROP TABLE grocery_extra_occurrences", sql))
            await setupCmd.ExecuteNonQueryAsync();
        var compatibility = ReadDatabaseFile("compatibility.sql");

        await PostgresScript.ExecuteAsync(sql, compatibility);
        await using (var insertCmd = new NpgsqlCommand("INSERT INTO grocery_extra_occurrences (id, lineage_id, week_start_date, name, normalized_key, grocery_section) VALUES (gen_random_uuid(), gen_random_uuid(), '2026-10-19', 'Coffee', 'coffee', 'Beverages')", sql))
            await insertCmd.ExecuteNonQueryAsync();
        await using (var alterCmd = new NpgsqlCommand("ALTER TABLE grocery_extra_occurrences DROP COLUMN creation_name", sql))
            await alterCmd.ExecuteNonQueryAsync();
        await PostgresScript.ExecuteAsync(sql, compatibility);

        await using (var countCmd = new NpgsqlCommand("SELECT count(*) FROM grocery_extra_occurrences", sql))
            Assert.Equal(1L, await countCmd.ExecuteScalarAsync());
        await using (var sectionCmd = new NpgsqlCommand("SELECT grocery_section FROM ingredient_categories WHERE normalized_key = 'coffee'", sql))
            Assert.Equal("Beverages", await sectionCmd.ExecuteScalarAsync());
    }

    private static string ReadDatabaseFile(string name)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", name))) root = root.Parent;
        return File.ReadAllText(Path.Combine(root!.FullName, "database", name));
    }

    private sealed class GroceryExtraReadBarrier : DbCommandInterceptor
    {
        private readonly TaskCompletionSource bothRead = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int arrivals;

        public override async ValueTask<DbDataReader> ReaderExecutedAsync(DbCommand command,
            CommandExecutedEventData eventData, DbDataReader result, CancellationToken cancellationToken = default)
        {
            if (command.CommandText.Contains("FROM grocery_extra_occurrences") && Interlocked.Increment(ref arrivals) <= 2)
            {
                if (arrivals == 2) bothRead.TrySetResult();
                await bothRead.Task.WaitAsync(TimeSpan.FromSeconds(10), cancellationToken);
            }
            return result;
        }
    }

    private sealed class FixedClock : IClock { public DateTimeOffset UtcNow => Now; }
}
