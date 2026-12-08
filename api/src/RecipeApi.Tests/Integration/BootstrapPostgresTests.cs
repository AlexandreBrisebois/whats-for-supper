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
        try
        {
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
        catch
        {
            await DisposeAsync();
            throw;
        }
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
            MealTypes = ["Supper"],
            SupperSuitable = true,
            IsDiscoverable = true,
            IsReady = true,
        };
        var lunchRecipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Postgres Lunch",
            MealTypes = ["Lunch"],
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

            var scheduleVoting = scope.ServiceProvider.GetRequiredService<ScheduleVotingService>();
            await scheduleVoting.OpenVotingAsync(1);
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

    [PostgresFact]
    public async Task CompatibilityMigration_BackfillsMealTypesFromCategoryAndDropsRetiredColumnAndIndex()
    {
        var compatDb = "wfs_compat_cat_" + Guid.NewGuid().ToString("N");
        await PostgresScript.CreateDatabaseAsync(_admin!, compatDb);
        try
        {
            var builder = new NpgsqlConnectionStringBuilder(_connection) { Database = compatDb };
            await using var conn = new NpgsqlConnection(builder.ConnectionString);
            await conn.OpenAsync();

            await PostgresScript.ExecuteAsync(conn, """
                CREATE TABLE family_members (
                    id uuid PRIMARY KEY,
                    name varchar(100) NOT NULL,
                    browse_view_mode text DEFAULT 'list' NOT NULL,
                    created_at timestamptz DEFAULT now() NOT NULL,
                    updated_at timestamptz DEFAULT now() NOT NULL
                );
                CREATE TABLE recipes (
                    id uuid PRIMARY KEY,
                    rating smallint NOT NULL DEFAULT 0,
                    added_by uuid REFERENCES family_members(id) ON DELETE SET NULL,
                    notes text,
                    description text,
                    name text,
                    total_time text,
                    source_url text,
                    image_count integer DEFAULT 0 NOT NULL,
                    is_synthesized boolean DEFAULT false NOT NULL,
                    is_discoverable boolean NOT NULL DEFAULT false,
                    rotation_human_off boolean NOT NULL DEFAULT false,
                    rotation_source text NOT NULL DEFAULT 'Unknown',
                    cooked_suppressed boolean NOT NULL DEFAULT false,
                    supper_suitable boolean,
                    category text,
                    is_vegetarian boolean,
                    raw_metadata jsonb,
                    canonical_content jsonb,
                    food_mapping_evidence jsonb,
                    ingredients jsonb,
                    cuisine_type text,
                    meal_types text[],
                    created_at timestamptz DEFAULT now() NOT NULL,
                    updated_at timestamptz DEFAULT now() NOT NULL,
                    last_cooked_date timestamptz,
                    finished_dish_index integer DEFAULT -1 NOT NULL,
                    deleted_at timestamptz DEFAULT NULL,
                    deleted_by uuid DEFAULT NULL,
                    delete_note text DEFAULT NULL,
                    is_ready boolean DEFAULT false NOT NULL,
                    servings integer
                );
                CREATE TABLE recipe_votes (
                    recipe_id uuid NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
                    family_member_id uuid NOT NULL REFERENCES family_members(id) ON DELETE CASCADE,
                    vote smallint NOT NULL,
                    voted_at timestamptz DEFAULT now() NOT NULL,
                    PRIMARY KEY (recipe_id, family_member_id)
                );
                CREATE INDEX idx_recipes_discovery_lookup ON recipes (category, id) WHERE (is_discoverable = true);
                CREATE OR REPLACE VIEW vw_discovery_recipes AS
                SELECT r.id, r.name, r.category, r.cuisine_type, r.meal_types, r.description, r.ingredients, r.image_count, r.total_time, r.is_vegetarian, r.last_cooked_date, r.created_at, r.finished_dish_index,
                COALESCE(v.vote_count, 0) AS vote_count, r.supper_suitable, r.servings
                FROM recipes r
                LEFT JOIN (SELECT recipe_id, count(recipe_id) AS vote_count FROM recipe_votes WHERE vote = 1 GROUP BY recipe_id) v ON r.id = v.recipe_id
                WHERE r.is_discoverable = true AND r.is_ready = true AND r.deleted_at IS NULL;
                """);

            var dinnerEmptyArr = Guid.NewGuid();
            var dinnerNull = Guid.NewGuid();
            var lunchNull = Guid.NewGuid();
            var keepExisting = Guid.NewGuid();
            var invalidCategory = Guid.NewGuid();

            await using (var seed = new NpgsqlCommand("""
                INSERT INTO recipes (id, name, category, meal_types, is_discoverable, is_ready) VALUES
                    (@d1, 'Dinner Empty Array', 'Dinner', ARRAY[]::text[], true, true),
                    (@d2, 'Dinner Null', '  dinner ', NULL, true, true),
                    (@l1, 'Lunch Null', 'Lunch', NULL, true, true),
                    (@k1, 'Keep Existing', 'Dinner', ARRAY['Lunch']::text[], true, true),
                    (@i1, 'Invalid Legacy', 'ProteinFoods', NULL, false, true);
                """, conn))
            {
                seed.Parameters.AddWithValue("d1", dinnerEmptyArr);
                seed.Parameters.AddWithValue("d2", dinnerNull);
                seed.Parameters.AddWithValue("l1", lunchNull);
                seed.Parameters.AddWithValue("k1", keepExisting);
                seed.Parameters.AddWithValue("i1", invalidCategory);
                await seed.ExecuteNonQueryAsync();
            }

            var compatibilitySql = await File.ReadAllTextAsync(Path.Combine(FindDatabaseDir(), "compatibility.sql"));
            await PostgresScript.ExecuteAsync(conn, compatibilitySql);
            // Must remain idempotent when re-run after category has been dropped.
            await PostgresScript.ExecuteAsync(conn, compatibilitySql);

            await using (var colCheck = new NpgsqlCommand("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name IN ('recipes', 'vw_discovery_recipes') AND column_name = 'category'
                """, conn))
                Assert.Equal(0L, await colCheck.ExecuteScalarAsync());

            await using (var idxCheck = new NpgsqlCommand("""
                SELECT COUNT(*) FROM pg_indexes
                WHERE schemaname = 'public' AND indexname = 'idx_recipes_discovery_lookup'
                """, conn))
                Assert.Equal(0L, await idxCheck.ExecuteScalarAsync());

            await using (var viewColCheck = new NpgsqlCommand("""
                SELECT COUNT(*) FROM information_schema.columns
                WHERE table_schema = 'public' AND table_name = 'vw_discovery_recipes'
                """, conn))
                Assert.True((long)(await viewColCheck.ExecuteScalarAsync())! > 0);

            async Task<string[]?> ReadMealTypes(Guid id)
            {
                await using var cmd = new NpgsqlCommand("SELECT meal_types FROM recipes WHERE id = @id", conn);
                cmd.Parameters.AddWithValue("id", id);
                var val = await cmd.ExecuteScalarAsync();
                return val is DBNull or null ? null : (string[])val;
            }

            Assert.Equal<string>(["Supper"], (await ReadMealTypes(dinnerEmptyArr))!);
            Assert.Equal<string>(["Supper"], (await ReadMealTypes(dinnerNull))!);
            Assert.Equal<string>(["Lunch"], (await ReadMealTypes(lunchNull))!);
            Assert.Equal<string>(["Lunch"], (await ReadMealTypes(keepExisting))!);
            Assert.Null(await ReadMealTypes(invalidCategory));
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(_admin!, compatDb);
        }
    }

    private static string FindDatabaseDir()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql")))
            root = root.Parent;
        return Path.Combine(root!.FullName, "database");
    }
}
