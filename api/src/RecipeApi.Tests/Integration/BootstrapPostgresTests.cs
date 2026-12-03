using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class BootstrapPostgresTests : IAsyncLifetime, IDisposable
{
    private readonly string _database = "wfs_bootstrap_test_" + Guid.NewGuid().ToString("N");
    private NpgsqlConnection? _admin;
    private string _connection = string.Empty;
    private TestWebApplicationFactory? _app;

    public async Task InitializeAsync()
    {
        var rawConnection = Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION");
        if (string.IsNullOrWhiteSpace(rawConnection))
            return;

        var settings = new NpgsqlConnectionStringBuilder(rawConnection) { Pooling = false };
        _admin = new NpgsqlConnection(settings.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _database);
        settings.Database = _database;
        _connection = settings.ConnectionString;

        await using var sql = new NpgsqlConnection(_connection);
        await sql.OpenAsync();
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql")))
            root = root.Parent;
        await PostgresScript.ExecuteAsync(sql, await File.ReadAllTextAsync(Path.Combine(root!.FullName, "database", "schema.sql")));

        _app = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock: new DeploymentCalendarIntegrationTests.CalendarClock(),
            configurationOverrides: new()
            {
                ["Tests:PostgresConnectionString"] = _connection,
                ["DEMO_MODE"] = "true",
                ["Recovery:WaitSeconds"] = "1",
            });
    }

    public async Task DisposeAsync()
    {
        if (_app is not null)
            await _app.DisposeAsync();
        if (_admin is not null)
        {
            await PostgresScript.DropDatabaseAsync(_admin, _database);
            await _admin.DisposeAsync();
            _admin = null;
        }
    }

    public void Dispose()
    {
        _admin?.Dispose();
    }

    [PostgresFact]
    public async Task GetBootstrap_UsesRealPostgresDiscoveryViewAndDemoGeneration()
    {
        var expectedGeneration = Guid.NewGuid();
        var maya = new FamilyMember { Id = Guid.NewGuid(), Name = "Maya" };
        var supperRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Postgres Supper",
            Category = "Supper",
            SupperSuitable = true,
            IsDiscoverable = true,
            IsReady = true,
        };
        var lunchRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Postgres Lunch",
            Category = "Lunch",
            SupperSuitable = false,
            IsDiscoverable = true,
            IsReady = true,
        };

        using (var scope = _app!.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.RecoveryPublications.Add(new RecoveryPublication
            {
                OperationId = expectedGeneration,
                SnapshotId = Guid.NewGuid(),
            });
            db.FamilyMembers.Add(maya);
            db.Recipes.AddRange(supperRecipe, lunchRecipe);
            await db.SaveChangesAsync();

            // Alex votes on the Supper recipe (and leaves Lunch unvoted); Maya votes on neither.
            db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = supperRecipe.Id,
                FamilyMemberId = _app.DefaultFamilyMemberId,
                Vote = VoteType.Dislike,
            });
            await db.SaveChangesAsync();

            var schedule = scope.ServiceProvider.GetRequiredService<ScheduleService>();
            await schedule.OpenVotingAsync(1);
        }

        using var client = _app.CreateAuthenticatedClient();
        using var request = new HttpRequestMessage(HttpMethod.Get, "/api/bootstrap");
        request.Headers.Add("X-Family-Member-Id", maya.Id.ToString());

        var response = await client.SendAsync(request);
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal(
            expectedGeneration.ToString(),
            Assert.Single(response.Headers.GetValues(DemoGenerationProtocol.Header)));

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var data = doc.RootElement.GetProperty("data");
        Assert.Equal(maya.Id, data.GetProperty("currentMemberId").GetGuid());
        Assert.True(data.GetProperty("demoMode").GetBoolean());

        var voting = data.GetProperty("votingSession");
        Assert.Equal("collecting", voting.GetProperty("phase").GetString());
        var pending = voting.GetProperty("pendingDiscoveryMemberIds")
            .EnumerateArray()
            .Select(e => e.GetGuid())
            .ToList();
        Assert.Contains(maya.Id, pending);
        Assert.DoesNotContain(_app.DefaultFamilyMemberId, pending);
    }

    [PostgresFact]
    public async Task GetBootstrap_WhenPostgresRecoveryAdvisoryLockHeld_Returns503WithRetryAfter()
    {
        await using var publisher = new NpgsqlConnection(_connection);
        await publisher.OpenAsync();
        await using (var lockCmd = new NpgsqlCommand("SELECT pg_advisory_lock(244001)", publisher))
            await lockCmd.ExecuteNonQueryAsync();

        using var client = _app!.CreateAuthenticatedClient();
        var response = await client.GetAsync("/api/bootstrap");

        Assert.Equal(HttpStatusCode.ServiceUnavailable, response.StatusCode);
        Assert.Equal("5", Assert.Single(response.Headers.GetValues("Retry-After")));
    }
}
