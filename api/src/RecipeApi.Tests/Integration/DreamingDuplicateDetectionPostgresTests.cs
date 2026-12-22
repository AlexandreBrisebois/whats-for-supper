using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.ImportReports;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class DreamingDuplicateDetectionPostgresTests : IAsyncLifetime, IDisposable
{
    private const string ConnectionVariable = "WFS_TEST_POSTGRES_CONNECTION";
    private readonly string _databaseName = $"wfs_dup_sweep_test_{Guid.NewGuid():N}";
    private NpgsqlConnection _admin = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        var connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable(ConnectionVariable))
        {
            Pooling = false
        };
        _admin = new NpgsqlConnection(connection.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _databaseName);
        connection.Database = _databaseName;
        _db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>()
            .UseNpgsql(connection.ConnectionString).Options);
        await using var schemaConnection = new NpgsqlConnection(connection.ConnectionString);
        await schemaConnection.OpenAsync();
        await PostgresScript.ExecuteAsync(schemaConnection, ReadDatabaseFile("schema.sql"));
    }

    public async Task DisposeAsync()
    {
        if (_db is not null) await _db.DisposeAsync();
        if (_admin is not null)
        {
            if (_admin.State == System.Data.ConnectionState.Open)
                await PostgresScript.DropDatabaseAsync(_admin, _databaseName);
            await _admin.DisposeAsync();
        }
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (!disposing) return;
        _db?.Dispose();
        _admin?.Dispose();
    }

    [PostgresFact]
    public async Task SweepAsync_FlagsNewerDuplicateWithoutEmbeddingsAndExposesViaReportedFilter()
    {
        var olderTime = new DateTimeOffset(2026, 10, 1, 12, 0, 0, TimeSpan.Zero);
        var newerTime = olderTime.AddDays(5);

        var olderUrl = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Weeknight Pasta",
            SourceUrl = "https://example.com/recipes/pasta/",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = olderTime,
            UpdatedAt = olderTime
        };
        var newerUrl = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Imported Pasta Copy",
            SourceUrl = "https://example.com/recipes/pasta?utm_source=newsletter",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = newerTime,
            UpdatedAt = newerTime
        };
        var distinct = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Chocolate Cake",
            SourceUrl = "https://example.com/recipes/cake",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = newerTime,
            UpdatedAt = newerTime
        };

        _db.Recipes.AddRange(olderUrl, newerUrl, distinct);
        await _db.SaveChangesAsync();

        var clock = new FixedClock(newerTime.AddHours(1));
        var sweep = new DuplicateLibrarySweepService(_db, clock, NullLogger<DuplicateLibrarySweepService>.Instance);

        var result = await sweep.SweepAsync();

        Assert.Equal(1, result.NewlyFlagged);
        Assert.Equal(1, result.TotalOpenDuplicateReports);

        var newerReport = await _db.RecipeImportReports.AsNoTracking().SingleOrDefaultAsync(r => r.RecipeId == newerUrl.Id);
        Assert.NotNull(newerReport);
        Assert.Equal(RecipeImportReportStatus.DuplicateDetected, newerReport.Status);
        Assert.Equal(["duplicate"], newerReport.Reasons);
        Assert.Null(await _db.RecipeImportReports.AsNoTracking().SingleOrDefaultAsync(r => r.RecipeId == olderUrl.Id));

        var reportedIds = await RecipeSearchPredicate.Apply(
                _db.Recipes.AsNoTracking().Where(r => r.IsReady && r.DeletedAt == null),
                new RecipeSearchFiltersDto { ReportedOnly = true },
                _db,
                clock.UtcNow)
            .Select(r => r.Id)
            .ToListAsync();

        Assert.Equal([newerUrl.Id], reportedIds);
    }

    [PostgresFact]
    public async Task SweepAsync_RespectsKeepBothDismissal_AndDoesNotDismissWhenCounterpartDeleted()
    {
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Alex" };
        var olderTime = new DateTimeOffset(2026, 10, 1, 12, 0, 0, TimeSpan.Zero);
        var newerTime = olderTime.AddDays(2);

        var older = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Grandma Apple Pie",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = olderTime,
            UpdatedAt = olderTime
        };
        var newer = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "grandma apple pie",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = newerTime,
            UpdatedAt = newerTime
        };
        _db.FamilyMembers.Add(member);
        _db.Recipes.AddRange(older, newer);
        await _db.SaveChangesAsync();

        var clock = new FixedClock(newerTime.AddHours(1));
        var sweep = new DuplicateLibrarySweepService(_db, clock, NullLogger<DuplicateLibrarySweepService>.Instance);

        var first = await sweep.SweepAsync();
        Assert.Equal(1, first.NewlyFlagged);

        var reportService = new RecipeImportReportService(clock, _db);

        await reportService.DeleteAsync(newer.Id, member.Id);

        var (aId, bId) = DuplicateReviewDismissalStore.CanonicalPair(older.Id, newer.Id);
        Assert.True(await _db.DuplicateReviewDismissals.AnyAsync(d => d.RecipeAId == aId && d.RecipeBId == bId));

        var second = await sweep.SweepAsync();
        Assert.Equal(0, second.NewlyFlagged);

        var softDeletedOlder = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Beef Stew",
            IsReady = true,
            IsDiscoverable = true,
            DeletedAt = newerTime,
            CreatedAt = olderTime,
            UpdatedAt = olderTime
        };
        var activeNewer = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Beef Stew",
            IsReady = true,
            IsDiscoverable = true,
            CreatedAt = newerTime,
            UpdatedAt = newerTime
        };
        _db.Recipes.AddRange(softDeletedOlder, activeNewer);
        _db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = activeNewer.Id,
            Reasons = ["duplicate"],
            Status = RecipeImportReportStatus.DuplicateDetected,
            CreatedAt = newerTime,
            UpdatedAt = newerTime
        });
        await _db.SaveChangesAsync();

        await reportService.DeleteAsync(activeNewer.Id, member.Id);

        var (cId, dId) = DuplicateReviewDismissalStore.CanonicalPair(softDeletedOlder.Id, activeNewer.Id);
        Assert.False(await _db.DuplicateReviewDismissals.AnyAsync(d => d.RecipeAId == cId && d.RecipeBId == dId));
    }

    [PostgresFact]
    public async Task CompatibilitySql_SucceedsOnFreshEmptyDatabase_AndCreatesDismissalsOnExistingDatabase()
    {
        var connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable(ConnectionVariable))
        {
            Pooling = false
        };
        var tempDatabase = $"wfs_compat_empty_{Guid.NewGuid():N}";
        await PostgresScript.CreateDatabaseAsync(_admin, tempDatabase);
        try
        {
            connection.Database = tempDatabase;
            await using var tempConnection = new NpgsqlConnection(connection.ConnectionString);
            await tempConnection.OpenAsync();

            var compatibilitySql = ReadDatabaseFile("compatibility.sql");

            await PostgresScript.ExecuteAsync(tempConnection, compatibilitySql);
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(_admin, tempDatabase);
        }

        connection.Database = _databaseName;
        await using var existingConnection = new NpgsqlConnection(connection.ConnectionString);
        await existingConnection.OpenAsync();

        await using (var dropCmd = new NpgsqlCommand("DROP TABLE duplicate_review_dismissals;", existingConnection))
            await dropCmd.ExecuteNonQueryAsync();

        var existingCompatibilitySql = ReadDatabaseFile("compatibility.sql");
        await PostgresScript.ExecuteAsync(existingConnection, existingCompatibilitySql);
        await PostgresScript.ExecuteAsync(existingConnection, existingCompatibilitySql);

        await using var checkCmd = new NpgsqlCommand("SELECT to_regclass('public.duplicate_review_dismissals') IS NOT NULL;", existingConnection);
        Assert.Equal(true, await checkCmd.ExecuteScalarAsync());
    }

    private static string ReadDatabaseFile(string name)
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            var candidate = Path.Combine(dir.FullName, "api", "database", name);
            if (File.Exists(candidate))
                return File.ReadAllText(candidate);
            dir = dir.Parent;
        }
        throw new FileNotFoundException($"Could not locate api/database/{name}.");
    }

    private sealed class FixedClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
