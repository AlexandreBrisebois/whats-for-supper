using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class ScheduleRevisionPostgresTests(ITestOutputHelper output)
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");

    [PostgresFact]
    public async Task PureScheduleRead_DoesNotBumpRevisionOrWriteRows()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });
            using var client = factory.CreateAuthenticatedClient();

            var r1 = await client.GetAsync("/api/schedule?weekOffset=3");
            var r2 = await client.GetAsync("/api/schedule?weekOffset=3");
            Assert.Equal(HttpStatusCode.OK, r1.StatusCode);
            Assert.Equal(HttpStatusCode.OK, r2.StatusCode);

            using var d1 = JsonDocument.Parse(await r1.Content.ReadAsStringAsync());
            using var d2 = JsonDocument.Parse(await r2.Content.ReadAsStringAsync());
            Assert.Equal(0L, d1.RootElement.GetProperty("data").GetProperty("revision").GetInt64());
            Assert.Equal(0L, d2.RootElement.GetProperty("data").GetProperty("revision").GetInt64());

            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Empty(await db.WeeklyPlans.AsNoTracking().ToListAsync());
        });
    }

    [PostgresFact]
    public async Task AllScheduleGroceryServingsMutations_AdvanceRevisionMonotonically()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            var recipeId = Guid.NewGuid();
            using (var seedScope = factory.Services.CreateScope())
            {
                var db = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                db.Recipes.Add(new Recipe
                {
                    Id = recipeId,
                    Name = "Postgres Revision Stew",
                    Ingredients = "[\"3 potatoes\",\"1 carrot\"]",
                    StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("potatoes", "3", null), ("carrot", "1", null)], 4),
                    IsReady = true,
                    Servings = 4,
                });
                await db.SaveChangesAsync();
            }

            using var client = factory.CreateAuthenticatedClient();
            async Task<long> ReadRevisionAsync(int offset = 0)
            {
                var resp = await client.GetAsync($"/api/schedule?weekOffset={offset}&referenceWeekStartDate=2026-10-05");
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                using var doc = JsonDocument.Parse(await resp.Content.ReadAsStringAsync());
                return doc.RootElement.GetProperty("data").GetProperty("revision").GetInt64();
            }

            var seen = new List<long> { await ReadRevisionAsync() };

            // 1. Assign
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-05",
                new { weekOffset = 0, dayIndex = 0, recipeId })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            // 2. Tomorrow move
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/schedule/move?referenceWeekStartDate=2026-10-05",
                new { weekOffset = 0, fromIndex = 0, toIndex = 1, recipeId, intent = "tomorrow" })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            // 3. Grocery item check mutation
            using (var scope = factory.Services.CreateScope())
            {
                var scheduleSvc = scope.ServiceProvider.GetRequiredService<ScheduleService>();
                var week = await scheduleSvc.GetScheduleAsync(0, new DateOnly(2026, 10, 5));
                var firstItem = Assert.Single(week.GroceryItems!.Take(1));
                await scope.ServiceProvider.GetRequiredService<GroceryMutationService>().MutateGroceryItemAsync(0, new GroceryItemMutationDto(
                    Guid.Parse(firstItem.RowId!), new DateOnly(2026, 10, 5), firstItem.RowVersion, true, Guid.NewGuid(), week.PresentationEpoch),
                    reference: new DateOnly(2026, 10, 5));
            }
            seen.Add(await ReadRevisionAsync());

            // 4. GroceryExtra create/update/delete
            var extraId = Guid.NewGuid();
            Assert.Equal(HttpStatusCode.Created, (await client.PostAsJsonAsync("/api/grocery-extras",
                new { clientId = extraId, weekStartDate = "2026-10-05", name = "Olive Oil" })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            Assert.Equal(HttpStatusCode.OK, (await client.PatchAsJsonAsync($"/api/grocery-extras/{extraId}",
                new { weekStartDate = "2026-10-05", expectedVersion = 1, @checked = true })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            Assert.Equal(HttpStatusCode.NoContent, (await client.DeleteAsync(
                $"/api/grocery-extras/{extraId}?weekStartDate=2026-10-05&expectedVersion=2")).StatusCode);
            seen.Add(await ReadRevisionAsync());

            // 5. SupperServings save
            var servingsResp = await client.GetAsync("/api/schedule/servings?weekOffset=0&referenceWeekStartDate=2026-10-05");
            Assert.Equal(HttpStatusCode.OK, servingsResp.StatusCode);
            using var servingsDoc = JsonDocument.Parse(await servingsResp.Content.ReadAsStringAsync());
            var servingsVersion = servingsDoc.RootElement.GetProperty("data").GetProperty("version").GetString()!;
            Assert.Equal(HttpStatusCode.OK, (await client.PutAsJsonAsync("/api/schedule/servings", new
            {
                referenceWeekStartDate = "2026-10-05",
                weekOffset = 0,
                expectedVersion = servingsVersion,
                days = new[] { new { date = "2026-10-06", servings = 6 } }
            })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            // 6. Validate day (slot_updated)
            Assert.Equal(HttpStatusCode.OK, (await client.PostAsJsonAsync("/api/schedule/day/2026-10-07/validate",
                new { status = 3, nonCooking = new { kind = "order_in" } })).StatusCode);
            seen.Add(await ReadRevisionAsync());

            for (var i = 1; i < seen.Count; i++)
            {
                Assert.True(seen[i] > seen[i - 1], $"Expected seen[{i}] ({seen[i]}) > seen[{i - 1}] ({seen[i - 1]})");
            }
        });
    }

    [PostgresFact]
    public async Task ConcurrentPlannerAndGroceryWrites_AreDeadlockFreeAndMonotonic()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            var recipeA = Guid.NewGuid();
            var recipeB = Guid.NewGuid();
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                db.Recipes.AddRange(
                    new Recipe
                    {
                        Id = recipeA,
                        Name = "Concurrent A",
                        Ingredients = "[\"2 apples\"]",
                        StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("apples", "2", null)], 4),
                        IsReady = true,
                        Servings = 4,
                    },
                    new Recipe
                    {
                        Id = recipeB,
                        Name = "Concurrent B",
                        Ingredients = "[\"3 bananas\"]",
                        StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("bananas", "3", null)], 4),
                        IsReady = true,
                        Servings = 4,
                    });
                await db.SaveChangesAsync();

                var schedule = scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
                await schedule.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeA), referenceWeekStartDate: new DateOnly(2026, 10, 5));
            }

            // Run concurrent Planner mutations (assign/swap/servings) + Grocery item/extra mutations across independent scopes
            var tasks = new List<Task>();
            for (var i = 0; i < 6; i++)
            {
                var idx = i;
                tasks.Add(Task.Run(async () =>
                {
                    using var scope = factory.Services.CreateScope();
                    var svc = scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>();
                    if (idx % 2 == 0)
                    {
                        await svc.AssignRecipeAsync(new AssignScheduleDto(0, (idx / 2) + 1, recipeB),
                            referenceWeekStartDate: new DateOnly(2026, 10, 5));
                    }
                    else
                    {
                        var extraSvc = scope.ServiceProvider.GetRequiredService<GroceryExtraService>();
                        await extraSvc.CreateAsync(new CreateGroceryExtraRequest(Guid.NewGuid(), new DateOnly(2026, 10, 5), $"Concurrent Extra {idx}"));
                    }
                }));
            }

            await Task.WhenAll(tasks);

            using var verifyScope = factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var finalRev = (await verifyDb.ScheduleRevisionStates.AsNoTracking().SingleOrDefaultAsync(x => x.Id == 1))?.Revision ?? 0L;
            Assert.True(finalRev >= 7, $"Expected at least 7 revision bumps after initial + 6 concurrent writes, got {finalRev}");
        });
    }

    [PostgresFact]
    public async Task RecoveryRestore_AdvancesRevisionViaGreatest()
    {
        var dbName = "wfs_rev_restore_" + Guid.NewGuid().ToString("N");
        var backupDir = Path.Combine(Path.GetTempPath(), "wfs-rev-backup-" + Guid.NewGuid().ToString("N"));
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, dbName);
        try
        {
            settings.Database = dbName;
            await using (var sql = new NpgsqlConnection(settings.ConnectionString))
            {
                await sql.OpenAsync();
                var root = new DirectoryInfo(AppContext.BaseDirectory);
                while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql"))) root = root.Parent;
                await PostgresScript.ExecuteAsync(sql, await File.ReadAllTextAsync(Path.Combine(root!.FullName, "database", "schema.sql")));
            }

            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                new TestClock(FixedUtc),
                new()
                {
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    ["Tests:LocalRecipeStore"] = "true",
                    ["Recovery:BackupRoot"] = backupDir,
                    ["Recovery:WaitSeconds"] = "1",
                });

            Guid snapshotId;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var recipe = new Recipe { Name = "Restore Soup", AddedBy = factory.DefaultFamilyMemberId, IsReady = true };
                db.Recipes.Add(recipe);
                await db.SaveChangesAsync();

                // Advance revision to 15 before capturing snapshot
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var cmd = new NpgsqlCommand("INSERT INTO schedule_revision_state (id, revision) VALUES (1, 15) ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision", conn);
                    await cmd.ExecuteNonQueryAsync();
                }

                var recovery = scope.ServiceProvider.GetRequiredService<RecoverySnapshotService>();
                var capture = await recovery.CaptureAsync(default);
                snapshotId = capture.SnapshotId!.Value;

                // Simulate current live revision lower than restored snapshot (5 < 15) -> expect GREATEST(5+1, 15+1) = 16
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var cmd = new NpgsqlCommand("INSERT INTO schedule_revision_state (id, revision) VALUES (1, 5) ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision", conn);
                    await cmd.ExecuteNonQueryAsync();
                }

                var restored = await recovery.RestoreExactAsync(snapshotId, default);
                Assert.Equal("completed", restored.State);
                Assert.Equal(16L, (await db.ScheduleRevisionStates.AsNoTracking().SingleOrDefaultAsync(x => x.Id == 1))?.Revision ?? 0L);

                // Now advance current live revision higher than restored snapshot (25 > 15) -> expect GREATEST(25+1, 15+1) = 26
                await using (var conn = new NpgsqlConnection(settings.ConnectionString))
                {
                    await conn.OpenAsync();
                    await using var cmd = new NpgsqlCommand("INSERT INTO schedule_revision_state (id, revision) VALUES (1, 25) ON CONFLICT (id) DO UPDATE SET revision = EXCLUDED.revision", conn);
                    await cmd.ExecuteNonQueryAsync();
                }

                var restoredAgain = await recovery.RestoreExactAsync(snapshotId, default);
                Assert.Equal("completed", restoredAgain.State);
                Assert.Equal(26L, (await db.ScheduleRevisionStates.AsNoTracking().SingleOrDefaultAsync(x => x.Id == 1))?.Revision ?? 0L);
            }
        }
        finally
        {
            await PostgresScript.DropDatabaseAsync(admin, dbName);
            if (Directory.Exists(backupDir)) Directory.Delete(backupDir, true);
        }
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow => utcNow;
    }
}
