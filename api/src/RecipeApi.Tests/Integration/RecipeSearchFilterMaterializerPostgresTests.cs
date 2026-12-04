using Microsoft.EntityFrameworkCore;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

/// <summary>Opt-in isolated PostgreSQL coverage for SFD-3 materialization and DDL transitions.</summary>
public class RecipeSearchFilterMaterializerPostgresTests : IAsyncLifetime, IDisposable
{
    private const string ConnectionVariable = "WFS_TEST_POSTGRES_CONNECTION";
    private readonly string _databaseName = $"wfs_filter_materializer_{Guid.NewGuid():N}";
    private NpgsqlConnection _admin = null!;
    private NpgsqlConnectionStringBuilder _connection = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _connection = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable(ConnectionVariable)) { Pooling = false };
        _admin = new NpgsqlConnection(_connection.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _databaseName);
        _connection.Database = _databaseName;
        _db = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(_connection.ConnectionString).Options);
        await using var schemaConnection = new NpgsqlConnection(_connection.ConnectionString);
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
    public async Task CleanInstallAndUpgrade_MaterializeOneAtomicStateAndBoundedRecipeFacts()
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Italian dinner", CuisineType = "Italian", IsReady = true };
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Materializer test member" };
        _db.Recipes.Add(recipe);
        _db.FamilyMembers.Add(member);
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipe.Id, FamilyMemberId = member.Id, Vote = VoteType.Like });
        var cookedEvtId = Guid.NewGuid();
        _db.CalendarEvents.Add(new CalendarEvent { Id = cookedEvtId, Date = new DateOnly(2026, 8, 1), Status = CalendarEventStatus.Cooked, Dishes = [new SupperDish { OccurrenceId = cookedEvtId, RecipeId = recipe.Id, Role = "main", Position = 0 }] });
        await _db.SaveChangesAsync();
        var clock = new FixedClock(new DateTimeOffset(2026, 9, 19, 0, 0, 0, TimeSpan.Zero));

        var snapshot = await new RecipeSearchFilterMaterializer(_db, clock).MaterializeAsync(CancellationToken.None);
        await RecipeApi.Tests.Infrastructure.PostgresScript.ExecuteAsync(_db, ReadDatabaseFile("compatibility.sql"));
        await RecipeApi.Tests.Infrastructure.PostgresScript.ExecuteAsync(_db, ReadDatabaseFile("compatibility.sql"));

        Assert.Equal(["Italian"], snapshot.AllCuisines);
        Assert.Single(await _db.RecipeSearchFilterStates.ToListAsync());
        var fact = await _db.RecipeSearchAffinityFacts.SingleAsync();
        Assert.Equal(recipe.Id, fact.RecipeId);
        Assert.Equal(new DateOnly(2026, 8, 1), fact.LastCookedOn);
    }

    private static string ReadDatabaseFile(string filename)
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !Directory.Exists(Path.Combine(root.FullName, "api", "database"))) root = root.Parent;
        return File.ReadAllText(Path.Combine(root?.FullName ?? throw new DirectoryNotFoundException("Repository root not found."), "api", "database", filename));
    }

    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    private sealed class PostgresFactAttribute : FactAttribute
    {
        public PostgresFactAttribute()
        {
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable(ConnectionVariable)))
                Skip = $"Set {ConnectionVariable} to run isolated PostgreSQL filter materialization verification.";
        }
    }
}
