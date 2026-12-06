using System.Data.Common;
using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class HostingSlice1PostgresTests(ITestOutputHelper output)
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    private sealed class SqlTraceInterceptor : DbCommandInterceptor, IDbTransactionInterceptor
    {
        public List<string> Events { get; } = [];

        public override InterceptionResult<object> ScalarExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<object> result)
        {
            Record(command.CommandText);
            return base.ScalarExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<object>> ScalarExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<object> result, CancellationToken cancellationToken = default)
        {
            Record(command.CommandText);
            return base.ScalarExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override InterceptionResult<int> NonQueryExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<int> result)
        {
            Record(command.CommandText);
            return base.NonQueryExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<int>> NonQueryExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<int> result, CancellationToken cancellationToken = default)
        {
            Record(command.CommandText);
            return base.NonQueryExecutingAsync(command, eventData, result, cancellationToken);
        }

        public override InterceptionResult<DbDataReader> ReaderExecuting(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result)
        {
            Record(command.CommandText);
            return base.ReaderExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(DbCommand command, CommandEventData eventData, InterceptionResult<DbDataReader> result, CancellationToken cancellationToken = default)
        {
            Record(command.CommandText);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }

        public void TransactionCommitted(DbTransaction transaction, TransactionEndEventData eventData)
            => Record("COMMIT");

        public Task TransactionCommittedAsync(DbTransaction transaction, TransactionEndEventData eventData, CancellationToken cancellationToken = default)
        {
            Record("COMMIT");
            return Task.CompletedTask;
        }

        private void Record(string sql)
        {
            lock (Events)
            {
                Events.Add(sql.Trim());
            }
        }
    }

    private static async Task<JsonElement> ReadDataAsync(HttpResponseMessage response)
    {
        var raw = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement.TryGetProperty("data", out var data)
            ? data.Clone()
            : doc.RootElement.Clone();
    }

    private static async Task<(Recipe R1, Recipe R2)> SeedRecipesAsync(RecipeDbContext db)
    {
        var r1 = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Postgres Lasagna",
            Description = "Layers of pasta",
            Ingredients = "[\"pasta\",\"cheese\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("pasta", "1", null), ("cheese", "1", null)], 4),
            IsReady = true,
            Servings = 4,
            MealTypes = ["Supper"],
        };
        var r2 = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Postgres Salmon",
            Description = "Roasted fillet",
            Ingredients = "[\"salmon\",\"lemon\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("salmon", "1", null), ("lemon", "1", null)], 4),
            IsReady = true,
            Servings = 4,
            MealTypes = ["Supper"],
        };
        db.Recipes.AddRange(r1, r2);
        await db.SaveChangesAsync();
        return (r1, r2);
    }

    [PostgresFact]
    public async Task CreateAndVote_BumpRevisionAsFinalSqlBeforeCommit()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            var interceptor = new SqlTraceInterceptor();
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                clock,
                new()
                {
                    ["Calendar:TimeZone"] = "America/Toronto",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                },
                configureServices: services =>
                {
                    services.AddDbContext<RecipeDbContext>(opts =>
                        opts.UseNpgsql(settings.ConnectionString).AddInterceptors(interceptor));
                });

            using (var scope = factory.Services.CreateScope())
            {
                await SeedRecipesAsync(scope.ServiceProvider.GetRequiredService<RecipeDbContext>());
            }

            using var client = factory.CreateAuthenticatedClient();
            interceptor.Events.Clear();

            var createResp = await client.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(5).ToString("yyyy-MM-dd"),
                title = "Bump Order Test",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);

            var eventsCopy = interceptor.Events.ToList();
            var commitIdx = eventsCopy.FindLastIndex(e => e == "COMMIT");
            Assert.True(commitIdx > 0, "Expected COMMIT in SQL trace.");
            Assert.Contains("schedule_revision_state", eventsCopy[commitIdx - 1], StringComparison.OrdinalIgnoreCase);
        });
    }

    [PostgresFact]
    public async Task RecoveryBoundaryMiddleware_GuestFirstOpenWriteSafeWithoutDemoGeneration_AndGuestVoteEnforces412()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            var backup = Path.Combine(Path.GetTempPath(), "wfs-hosting-demo-" + Guid.NewGuid().ToString("N"));
            try
            {
                await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
                {
                    ["Calendar:TimeZone"] = "America/Toronto",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    ["Tests:LocalRecipeStore"] = "true",
                    ["DEMO_MODE"] = "true",
                    ["Recovery:BackupRoot"] = backup,
                    ["Recovery:WaitSeconds"] = "1",
                });

                Recipe r1, r2;
                Guid generation;
                using (var scope = factory.Services.CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    (r1, r2) = await SeedRecipesAsync(db);
                    generation = Guid.NewGuid();
                    db.RecoveryPublications.Add(new RecoveryPublication
                    {
                        Id = 1,
                        OperationId = generation,
                        SnapshotId = Guid.NewGuid(),
                    });
                    await db.SaveChangesAsync();
                }

                using var hostClient = factory.CreateAuthenticatedClient();
                hostClient.DefaultRequestHeaders.Add(DemoGenerationProtocol.Header, generation.ToString());

                var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
                {
                    supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                    title = "Demo Boundary",
                    guests = new[] { new { name = "Grandma" } },
                    mutationId = Guid.NewGuid(),
                });
                Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
                var occasion = await ReadDataAsync(createResp);
                var occasionId = occasion.GetProperty("id").GetGuid();
                var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();

                await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
                await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });
                var token = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

                // 1. While publish lock (244001) is held, GET /api/hosting/guest/{token} must block & fail with 503 (write-safe lease!)
                await using (var publisher = new NpgsqlConnection(settings.ConnectionString))
                {
                    await publisher.OpenAsync();
                    await using var lockCmd = new NpgsqlCommand("SELECT pg_advisory_lock(244001)", publisher);
                    await lockCmd.ExecuteNonQueryAsync();

                    using var lockedClient = factory.CreateClient();
                    var blockedResp = await lockedClient.GetAsync($"/api/hosting/guest/{token}");
                    Assert.Equal(HttpStatusCode.ServiceUnavailable, blockedResp.StatusCode);
                }

                // 2. GET /api/hosting/guest/{token} succeeds WITHOUT X-Demo-Generation and returns current X-Demo-Generation
                using var guestClient = factory.CreateClient();
                var getResp = await guestClient.GetAsync($"/api/hosting/guest/{token}");
                Assert.Equal(HttpStatusCode.OK, getResp.StatusCode);
                Assert.True(getResp.Headers.TryGetValues(DemoGenerationProtocol.Header, out var genValues));
                Assert.Equal(generation.ToString(), Assert.Single(genValues));

                // 3. Guest write WITHOUT X-Demo-Generation -> 412
                var missingGenVote = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{token}/votes/{r1.Id}", new
                {
                    vote = "like",
                    mutationId = Guid.NewGuid(),
                });
                Assert.Equal(HttpStatusCode.PreconditionFailed, missingGenVote.StatusCode);

                // 4. Guest write WITH stale X-Demo-Generation -> 412
                using var staleReq = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{token}/votes/{r1.Id}")
                {
                    Content = JsonContent.Create(new { vote = "like", mutationId = Guid.NewGuid() }),
                };
                staleReq.Headers.Add(DemoGenerationProtocol.Header, Guid.NewGuid().ToString());
                var staleGenVote = await guestClient.SendAsync(staleReq);
                Assert.Equal(HttpStatusCode.PreconditionFailed, staleGenVote.StatusCode);

                // 5. Guest write WITH current X-Demo-Generation -> 200
                using var validReq = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{token}/votes/{r1.Id}")
                {
                    Content = JsonContent.Create(new { vote = "like", mutationId = Guid.NewGuid() }),
                };
                validReq.Headers.Add(DemoGenerationProtocol.Header, generation.ToString());
                var validVote = await guestClient.SendAsync(validReq);
                Assert.Equal(HttpStatusCode.OK, validVote.StatusCode);
            }
            finally
            {
                if (Directory.Exists(backup)) Directory.Delete(backup, true);
            }
        });
    }

    [PostgresFact]
    public async Task ConcurrentGuestVotes_OnPostgres_AreDeadlockFreeAndPersistBothVotes()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            Recipe r1, r2;
            using (var scope = factory.Services.CreateScope())
            {
                (r1, r2) = await SeedRecipesAsync(scope.ServiceProvider.GetRequiredService<RecipeDbContext>());
            }

            using var hostClient = factory.CreateAuthenticatedClient();
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                title = "Postgres Concurrency",
                guests = new[] { new { name = "Grandma" }, new { name = "Grandpa" } },
                mutationId = Guid.NewGuid(),
            });
            var occasion = await ReadDataAsync(createResp);
            var occasionId = occasion.GetProperty("id").GetGuid();
            var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
            var grandpaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();

            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

            var grandmaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;
            var grandpaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandpaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

            using var guest1 = factory.CreateClient();
            using var guest2 = factory.CreateClient();
            var tasks = new[]
            {
                guest1.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() }),
                guest2.PutAsJsonAsync($"/api/hosting/guest/{grandpaToken}/votes/{r1.Id}", new { vote = "pass", mutationId = Guid.NewGuid() }),
            };
            var responses = await Task.WhenAll(tasks);
            Assert.All(responses, r => Assert.Equal(HttpStatusCode.OK, r.StatusCode));

            var overview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
            var tallyR1 = overview.GetProperty("tally").EnumerateArray().Single(t => t.GetProperty("recipeId").GetGuid() == r1.Id);
            Assert.Equal(1, tallyR1.GetProperty("likes").GetInt32());
            Assert.Equal(1, tallyR1.GetProperty("passes").GetInt32());

            await using var conn = new NpgsqlConnection(settings.ConnectionString);
            await conn.OpenAsync();
            await using var cmd = new NpgsqlCommand("SELECT count(*) FROM hosting_mutation_outcomes WHERE occasion_id = @id", conn);
            cmd.Parameters.AddWithValue("id", occasionId);
            var outcomeCount = Convert.ToInt64(await cmd.ExecuteScalarAsync());
            Assert.Equal(5L, outcomeCount);
        });
    }

    [PostgresFact]
    public async Task RecoverySnapshotService_RoundTripsHostingTables_LegacyV1ToV4PreClears_AndDemoResetClears()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            var backup = Path.Combine(Path.GetTempPath(), "wfs-hosting-recovery-" + Guid.NewGuid().ToString("N"));
            try
            {
                await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
                {
                    ["Calendar:TimeZone"] = "America/Toronto",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    ["Tests:LocalRecipeStore"] = "true",
                    ["Recovery:BackupRoot"] = backup,
                    ["Recovery:WaitSeconds"] = "10",
                });

                Recipe r1, r2;
                using (var seedScope = factory.Services.CreateScope())
                {
                    (r1, r2) = await SeedRecipesAsync(seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>());
                }

                // 1. Capture a clean pre-hosting-data v3 exact snapshot (without hosting rows) and mutate it into a legacy v3 archive
                using var scope = factory.Services.CreateScope();
                var recovery = scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>();
                var preSnap = await recovery.CaptureAsync(CancellationToken.None);

                // Create an occasion + candidate + link + vote
                using var hostClient = factory.CreateAuthenticatedClient();
                var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
                {
                    supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                    title = "Backup Roundtrip",
                    guests = new[] { new { name = "Grandma", dietaryRestrictions = "no nuts" } },
                    mutationId = Guid.NewGuid(),
                });
                var occasion = await ReadDataAsync(createResp);
                var occasionId = occasion.GetProperty("id").GetGuid();
                var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
                await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
                await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });
                var token = (await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/link", new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

                using var guestClient = factory.CreateClient();
                await guestClient.PutAsJsonAsync($"/api/hosting/guest/{token}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() });

                // 2. Capture exact snapshot WITH hosting tables
                var withHostingSnap = await recovery.CaptureAsync(CancellationToken.None);

                // Clear DB hosting tables, then restore exact snapshot -> all 3 hosting tables round-trip!
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var delCmd = new NpgsqlCommand("DELETE FROM hosting_mutation_outcomes; DELETE FROM hosting_guest_tokens; DELETE FROM hosting_occasions;", conn);
                    await delCmd.ExecuteNonQueryAsync();
                }

                await recovery.RestoreExactAsync(withHostingSnap.SnapshotId!.Value, CancellationToken.None);

                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var c1 = new NpgsqlCommand("SELECT count(*) FROM hosting_occasions", conn);
                    await using var c2 = new NpgsqlCommand("SELECT count(*) FROM hosting_guest_tokens", conn);
                    await using var c3 = new NpgsqlCommand("SELECT count(*) FROM hosting_mutation_outcomes", conn);
                    Assert.Equal(1L, Convert.ToInt64(await c1.ExecuteScalarAsync()));
                    Assert.Equal(1L, Convert.ToInt64(await c2.ExecuteScalarAsync()));
                    Assert.True(Convert.ToInt64(await c3.ExecuteScalarAsync()) >= 4L);
                }

                // 3. Test legacy v3 restore (pre-hosting archive lacking hosting tables) pre-clears all 3 hosting tables cleanly
                var preDir = Path.Combine(backup, preSnap.SnapshotId!.Value.ToString("N"));
                await StripHostingFromArchiveAsync(preDir, settings.ConnectionString, isDemo: false);

                await recovery.RestoreExactAsync(preSnap.SnapshotId!.Value, CancellationToken.None);
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var c1 = new NpgsqlCommand("SELECT count(*) FROM hosting_occasions", conn);
                    await using var c2 = new NpgsqlCommand("SELECT count(*) FROM hosting_guest_tokens", conn);
                    await using var c3 = new NpgsqlCommand("SELECT count(*) FROM hosting_mutation_outcomes", conn);
                    Assert.Equal(0L, Convert.ToInt64(await c1.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c2.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c3.ExecuteScalarAsync()));
                }

                // 4. Demo capture + Demo reset clears all 3 hosting tables and writes dispositions, plus legacy v4 demo archive pre-clears cleanly
                var create2 = await hostClient.PostAsJsonAsync("/api/hosting", new
                {
                    supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                    title = "Demo Clear Test",
                    guests = new[] { new { name = "Grandma" } },
                    mutationId = Guid.NewGuid(),
                });
                var occ2 = await ReadDataAsync(create2);
                var occ2Id = occ2.GetProperty("id").GetGuid();
                var pid2 = occ2.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
                await hostClient.PostAsJsonAsync($"/api/hosting/{occ2Id}/participants/{pid2}/link", new { mutationId = Guid.NewGuid() });

                await recovery.CaptureDemoAsync(CancellationToken.None);
                var demoRoot = Path.Combine(scope.ServiceProvider.GetRequiredService<DataRootResolver>().Root, "demo");
                var selectedId = File.ReadAllText(Path.Combine(demoRoot, "current")).Trim();
                var selectedDir = Path.Combine(demoRoot, selectedId);
                using (var dispDoc = JsonDocument.Parse(await File.ReadAllTextAsync(Path.Combine(selectedDir, "dispositions.json"))))
                {
                    Assert.Equal("clear", dispDoc.RootElement.GetProperty("hosting_occasions").GetString());
                    Assert.Equal("clear", dispDoc.RootElement.GetProperty("hosting_guest_tokens").GetString());
                    Assert.Equal("clear", dispDoc.RootElement.GetProperty("hosting_mutation_outcomes").GetString());
                }

                await recovery.RestoreDemoAsync(null, CancellationToken.None);
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var c1 = new NpgsqlCommand("SELECT count(*) FROM hosting_occasions", conn);
                    await using var c2 = new NpgsqlCommand("SELECT count(*) FROM hosting_guest_tokens", conn);
                    await using var c3 = new NpgsqlCommand("SELECT count(*) FROM hosting_mutation_outcomes", conn);
                    Assert.Equal(0L, Convert.ToInt64(await c1.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c2.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c3.ExecuteScalarAsync()));
                }

                // 5. Legacy v4 demo restore (without hosting tables in archive/dispositions) pre-clears hosting rows created after baseline capture
                var create3 = await hostClient.PostAsJsonAsync("/api/hosting", new
                {
                    supperDate = Today.AddDays(5).ToString("yyyy-MM-dd"),
                    title = "Legacy V4 Demo Preclear",
                    guests = new[] { new { name = "Grandpa" } },
                    mutationId = Guid.NewGuid(),
                });
                var occ3 = await ReadDataAsync(create3);
                var occ3Id = occ3.GetProperty("id").GetGuid();
                var pid3 = occ3.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
                await hostClient.PostAsJsonAsync($"/api/hosting/{occ3Id}/participants/{pid3}/link", new { mutationId = Guid.NewGuid() });

                await StripHostingFromArchiveAsync(selectedDir, settings.ConnectionString, isDemo: true);
                await recovery.RestoreDemoAsync(null, CancellationToken.None);
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var c1 = new NpgsqlCommand("SELECT count(*) FROM hosting_occasions", conn);
                    await using var c2 = new NpgsqlCommand("SELECT count(*) FROM hosting_guest_tokens", conn);
                    await using var c3 = new NpgsqlCommand("SELECT count(*) FROM hosting_mutation_outcomes", conn);
                    Assert.Equal(0L, Convert.ToInt64(await c1.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c2.ExecuteScalarAsync()));
                    Assert.Equal(0L, Convert.ToInt64(await c3.ExecuteScalarAsync()));
                }
            }
            finally
            {
                if (Directory.Exists(backup)) Directory.Delete(backup, true);
            }
        });
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Security", "CA2100:Review SQL queries for security vulnerabilities", Justification = "Test helper with allowlisted table names.")]
    private static async Task StripHostingFromArchiveAsync(string archiveDir, string connectionString, bool isDemo)
    {
        string[] hostingTables = ["hosting_occasions", "hosting_guest_tokens", "hosting_mutation_outcomes"];
        foreach (var t in hostingTables)
        {
            var path = Path.Combine(archiveDir, "tables", t + ".json");
            if (File.Exists(path)) File.Delete(path);
        }

        var manifestPath = Path.Combine(archiveDir, "manifest.json");
        var manifestNode = JsonNode.Parse(await File.ReadAllTextAsync(manifestPath))!.AsObject();
        var tablesNode = manifestNode["tables"]!.AsArray();
        var keptTables = tablesNode.Select(x => x!.GetValue<string>()).Where(t => !hostingTables.Contains(t)).ToArray();
        manifestNode["tables"] = new JsonArray(keptTables.Select(t => JsonValue.Create(t)).ToArray());

        var schemaTables = keptTables;
        if (isDemo)
        {
            var dispPath = Path.Combine(archiveDir, "dispositions.json");
            var dispNode = JsonNode.Parse(await File.ReadAllTextAsync(dispPath))!.AsObject();
            foreach (var t in hostingTables) dispNode.Remove(t);
            await File.WriteAllTextAsync(dispPath, dispNode.ToJsonString(JsonDefaults.CamelCase));
            schemaTables = dispNode.Select(kv => kv.Key).OrderBy(x => x, StringComparer.Ordinal).ToArray();

            var dispBytes = await File.ReadAllBytesAsync(dispPath);
            var dispHash = Convert.ToHexString(SHA256.HashData(dispBytes));
            foreach (var fileEntry in manifestNode["files"]!.AsArray())
            {
                if (fileEntry!["path"]!.GetValue<string>() == "dispositions.json")
                {
                    fileEntry["length"] = dispBytes.LongLength;
                    fileEntry["sha256"] = dispHash;
                }
            }
        }

        // Recompute legacy schema hash without hosting tables
        await using var conn = new NpgsqlConnection(connectionString);
        await conn.OpenAsync();
        var names = string.Join(',', schemaTables.Select(t => "'" + t + "'"));
        await using var colCmd = new NpgsqlCommand(
            "SELECT coalesce(jsonb_agg(jsonb_build_array(table_name,column_name,data_type,udt_name,is_nullable,column_default) ORDER BY table_name,ordinal_position)::text,'[]') FROM information_schema.columns WHERE table_schema='public' AND table_name IN (" + names + ")",
            conn);
        var cols = (string)(await colCmd.ExecuteScalarAsync())!;
        await using var conCmd = new NpgsqlCommand(
            "SELECT coalesce(jsonb_agg(jsonb_build_array(t.relname,pg_get_constraintdef(c.oid)) ORDER BY t.relname,c.conname)::text,'[]') FROM pg_constraint c JOIN pg_class t ON t.oid=c.conrelid JOIN pg_namespace n ON n.oid=t.relnamespace WHERE n.nspname='public' AND t.relname IN (" + names + ")",
            conn);
        var cons = (string)(await conCmd.ExecuteScalarAsync())!;
        manifestNode["schema"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(cols + cons)));

        var filesNode = manifestNode["files"]!.AsArray();
        var keptFiles = filesNode.Where(f => !hostingTables.Any(t => f!["path"]!.GetValue<string>() == $"tables/{t}.json")).Select(f => f!.DeepClone()).ToArray();
        manifestNode["files"] = new JsonArray(keptFiles);

        await File.WriteAllTextAsync(manifestPath, manifestNode.ToJsonString(JsonDefaults.CamelCase));
    }
}
