using RecipeApi.Services.Recipes;
using System.Net;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Infrastructure;
using Npgsql;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services;
using Xunit;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public class RecipeServingsPostgresTests(ITestOutputHelper output)
{
    [PostgresFact]
    public async Task RecipeServings_ManualEditingAndRecoveryKeepAuthoritativeCount()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var backup = Path.Combine(Path.GetTempPath(), "wfs-edit-recovery-" + Guid.NewGuid().ToString("N"));
            try
            {
                await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(configurationOverrides: new()
                {
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    ["Tests:LocalRecipeStore"] = "true",
                    ["Recovery:BackupRoot"] = backup,
                });
                using var scope = factory.Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var recipes = new[] { new Recipe { Name = "Known", Servings = 4, IsSynthesized = true }, new Recipe { Name = "Unknown", Servings = null, IsSynthesized = true } };
                foreach (var row in recipes) { row.RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","name":"Recipe","inLanguage":"en","recipeYield":"4 portions","recipeIngredient":["510 g beef","340 g pasta"],"supply":[{"@type":"HowToSupply","identifier":"supply-01-beef","name":"beef","requiredQuantity":{"@type":"QuantitativeValue","value":510,"unitText":"g"}},{"@type":"HowToSupply","identifier":"supply-02-pasta","name":"pasta","requiredQuantity":{"@type":"QuantitativeValue","value":340,"unitText":"g"}}],"tool":[],"recipeInstructions":[]}"""; }
                db.Recipes.AddRange(recipes); await db.SaveChangesAsync(); using var client = factory.CreateAuthenticatedClient();
                foreach (var row in recipes)
                {
                    using var emptyContent = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
                    using var emptyPatch = await client.PatchAsync($"/api/recipes/{row.Id}", emptyContent);
                    Assert.Equal(HttpStatusCode.OK, emptyPatch.StatusCode);
                    using var originalDoc = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{row.Id}"));
                    var original = originalDoc.RootElement.GetProperty("recipe").GetProperty("servings");
                    Assert.Equal(row.Servings, original.ValueKind == JsonValueKind.Null ? (int?)null : original.GetInt32());
                }
                foreach (var (row, count) in recipes.Zip(new[] { 3, 2 }))
                {
                    using var countContent = new StringContent($"{{\"servings\":{count}}}", System.Text.Encoding.UTF8, "application/json");
                    using var response = await client.PatchAsync($"/api/recipes/{row.Id}", countContent); Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                    using var noopContent = new StringContent("{}", System.Text.Encoding.UTF8, "application/json");
                    using var noopPatch = await client.PatchAsync($"/api/recipes/{row.Id}", noopContent);
                    Assert.Equal(HttpStatusCode.OK, noopPatch.StatusCode);
                    foreach (var invalid in new[] { "null", "0", "-1", "1.5", "2147483648", "\"3\"", "true" })
                    {
                        using var invalidContent = new StringContent("{\"servings\":" + invalid + "}", System.Text.Encoding.UTF8, "application/json");
                        using var invalidPatch = await client.PatchAsync($"/api/recipes/{row.Id}", invalidContent);
                        Assert.Equal(HttpStatusCode.BadRequest, invalidPatch.StatusCode);
                    }
                    using var json = JsonDocument.Parse(await client.GetStringAsync($"/api/recipes/{row.Id}")); Assert.Equal(count, json.RootElement.GetProperty("recipe").GetProperty("servings").GetInt32());
                }
                db.ChangeTracker.Clear(); var management = scope.ServiceProvider.GetRequiredService<ManagementService>();
                await management.BackupAsync();
                var snapshot = await scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>().CaptureAsync(CancellationToken.None);
                for (var attempt = 0; attempt < 2; attempt++)
                {
                    await db.Database.ExecuteSqlRawAsync("UPDATE recipes SET servings=7"); db.ChangeTracker.Clear();
                    Assert.Equal(0, (await management.RestoreAsync()).Errors);
                    foreach (var row in recipes)
                    {
                        await RecipeServingsTests.Sync(db, scope.ServiceProvider.GetRequiredService<IStorageProvider>(), new WorkflowTask { Payload = JsonSerializer.Serialize(new { recipeId = row.Id }) });
                        var saved = await db.Recipes.SingleAsync(r => r.Id == row.Id); Assert.Equal(row.Id == recipes[0].Id ? 3 : 2, saved.Servings); Assert.Equal(RecipeMapper.GetUnscaledIngredientLines(row), RecipeMapper.GetUnscaledIngredientLines(saved));
                        var info = JsonSerializer.Serialize(await scope.ServiceProvider.GetRequiredService<IRecipeStore>().ReadInfoAsync(row.Id), JsonDefaults.CamelCase); Assert.DoesNotContain("servings", info); Assert.DoesNotContain("recipeYield", info);
                    }
                    using var restoreResponse = await client.PostAsync($"/api/management/recovery/restore/{snapshot.SnapshotId}", null);
                    Assert.Equal(HttpStatusCode.OK, restoreResponse.StatusCode);
                    db.ChangeTracker.Clear(); Assert.Equal(3, (await db.Recipes.SingleAsync(r => r.Id == recipes[0].Id)).Servings); Assert.Equal(2, (await db.Recipes.SingleAsync(r => r.Id == recipes[1].Id)).Servings);
                }
            }
            finally { if (Directory.Exists(backup)) Directory.Delete(backup, true); }
        });
    }

    [PostgresFact]
    public async Task RecipeServings_FreshSnapshotRestoresAfterAdditiveUpgradeWithUnchangedPreflight()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var backup = Path.Combine(Path.GetTempPath(), "wfs-servings-schema-" + Guid.NewGuid().ToString("N"));
            try
            {
                await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(configurationOverrides: new()
                {
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    ["Tests:LocalRecipeStore"] = "true",
                    ["Recovery:BackupRoot"] = backup,
                });
                using var scope = factory.Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var known = new Recipe { Name = "Known", Servings = 4, RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","name":"Known","inLanguage":"en","recipeYield":"2 portions","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""" };
                var unknown = new Recipe { Name = "Unknown", Servings = null, RawMetadata = """{"@context":"https://schema.org/","@type":"Recipe","name":"Unknown","inLanguage":"en","recipeYield":"4 portions","recipeIngredient":[],"supply":[],"tool":[],"recipeInstructions":[]}""" };
                db.Recipes.AddRange(known, unknown); await db.SaveChangesAsync();
                var snapshot = await scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>().CaptureAsync(CancellationToken.None);
                await db.Database.ExecuteSqlRawAsync("DROP VIEW vw_discovery_recipes; ALTER TABLE recipes DROP COLUMN servings");
                await PostgresScript.ExecuteAsync(db, await File.ReadAllTextAsync(Path.Combine(TomorrowPushPostgresTests.Root(), "api/database/compatibility.sql")));
                await PostgresScript.ExecuteAsync(db, DiscoveryViewDdl());
                using var client = factory.CreateAuthenticatedClient();
                using var response = await client.PostAsync($"/api/management/recovery/restore/{snapshot.SnapshotId}", null);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);
                db.ChangeTracker.Clear();
                Assert.Equal(4, (await db.Recipes.SingleAsync(r => r.Id == known.Id)).Servings);
                Assert.Null((await db.Recipes.SingleAsync(r => r.Id == unknown.Id)).Servings);
            }
            finally { if (Directory.Exists(backup)) Directory.Delete(backup, true); }
        });
    }

    [PostgresFact]
    public async Task RecipeServings_SharedDiscoveryDtoReadsThePersistedCount()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope(); var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var known = new Recipe { Name = "Known", Servings = 4, IsReady = true, IsDiscoverable = true };
            var unknown = new Recipe { Name = "Unknown", Servings = null, IsReady = true, IsDiscoverable = true };
            db.Recipes.AddRange(known, unknown); await db.SaveChangesAsync();
            using var client = factory.CreateAuthenticatedClient(); client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
            using var response = await client.GetAsync("/api/discovery"); Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var rows = doc.RootElement.GetProperty("data").EnumerateArray().ToList();
            var count = rows.Single(r => r.GetProperty("id").GetGuid() == known.Id).GetProperty("servings");
            Assert.Equal(JsonValueKind.Number, count.ValueKind);
            Assert.Equal(4, count.GetInt32());
            Assert.Equal(JsonValueKind.Null, rows.Single(r => r.GetProperty("id").GetGuid() == unknown.Id).GetProperty("servings").ValueKind);
        });
    }

    [PostgresFact]
    public async Task RecipeServings_FreshPopulatedAndRepeatedSchemaConstraint()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var connection = new NpgsqlConnection(settings.ConnectionString);
            await connection.OpenAsync();
            await using var hasColumnCmd = new NpgsqlCommand("SELECT count(*) FROM information_schema.columns WHERE table_name='recipes' AND column_name='servings'", connection);
            var hasColumn = await hasColumnCmd.ExecuteScalarAsync();
            Assert.Equal(1L, hasColumn);
            async Task RejectNonPositive()
            {
                foreach (var count in new[] { 0, -1 })
                {
                    await using var cmd = new NpgsqlCommand("INSERT INTO recipes (id,rating,is_discoverable,servings) VALUES (@id,0,false,@servings)", connection);
                    cmd.Parameters.AddWithValue("id", Guid.NewGuid());
                    cmd.Parameters.AddWithValue("servings", count);
                    var ex = await Assert.ThrowsAsync<PostgresException>(() => cmd.ExecuteNonQueryAsync());
                    Assert.Equal(PostgresErrorCodes.CheckViolation, ex.SqlState);
                }
            }
            await RejectNonPositive();
            await using (var setupCmd = new NpgsqlCommand("INSERT INTO recipes (id,rating,is_discoverable,is_ready,raw_metadata) VALUES ('11111111-1111-1111-1111-111111111111',0,true,true,'{\"recipeIngredient\":[\"340 g pasta\"]}'); DROP VIEW vw_discovery_recipes; ALTER TABLE recipes DROP COLUMN servings", connection))
                await setupCmd.ExecuteNonQueryAsync();
            var compatibility = await File.ReadAllTextAsync(Path.Combine(TomorrowPushPostgresTests.Root(), "api/database/compatibility.sql"));
            for (var attempt = 0; attempt < 2; attempt++)
            {
                await PostgresScript.ExecuteAsync(connection, compatibility);
                await PostgresScript.ExecuteAsync(connection, DiscoveryViewDdl());
                await using (var viewCmd = new NpgsqlCommand("SELECT servings FROM vw_discovery_recipes WHERE id='11111111-1111-1111-1111-111111111111'", connection))
                    Assert.Equal(DBNull.Value, await viewCmd.ExecuteScalarAsync());
                await using (var tableCmd = new NpgsqlCommand("SELECT servings FROM recipes WHERE id='11111111-1111-1111-1111-111111111111'", connection))
                    Assert.Equal(DBNull.Value, await tableCmd.ExecuteScalarAsync());
                await RejectNonPositive();
            }
            await using var rawCmd = new NpgsqlCommand("SELECT raw_metadata::text FROM recipes WHERE id='11111111-1111-1111-1111-111111111111'", connection);
            Assert.Contains("340 g pasta", (string)(await rawCmd.ExecuteScalarAsync())!);
        });
    }

    [PostgresFact]
    public async Task RecipeServings_ProviderBoundaryThroughPostgresToHttpDetail()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            await using var factory = await TomorrowPushPostgresTests.CreateFactory(settings);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var id = await RecipeServingsTests.ExtractAndSync(db);
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.GetAsync($"/api/recipes/{id}");
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var body = doc.RootElement;
            Assert.Equal(4, body.GetProperty("recipe").GetProperty("servings").GetInt32());
            Assert.True(body.TryGetProperty("updatedAt", out _));
            output.WriteLine("HTTP 200 recipe.servings=4; persisted 510 g beef/340 g pasta; provider boundary double only.");
        });
    }
    internal static string DiscoveryViewDdl()
    {
        var schema = File.ReadAllText(Path.Combine(TomorrowPushPostgresTests.Root(), "api/database/schema.sql"));
        var start = schema.IndexOf("CREATE OR REPLACE VIEW vw_discovery_recipes AS", StringComparison.Ordinal);
        return schema[start..(schema.IndexOf(';', start) + 1)];
    }
}
