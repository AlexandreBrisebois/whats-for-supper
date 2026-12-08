using System.Data.Common;
using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class HostingSlice3PostgresTests(ITestOutputHelper output)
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

        public void TransactionCommitted(DbTransaction transaction, TransactionEndEventData eventData) => Record("COMMIT");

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

    private static Recipe MakeRecipe(string name, string ingredient, string amount, string unit, string[] mealTypes) => new()
    {
        Id = Guid.NewGuid(),
        Name = name,
        Servings = 2,
        MealTypes = mealTypes,
        IsReady = true,
        Ingredients = $"[\"{amount} {unit} {ingredient}\"]",
        StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([(ingredient, amount, unit)], 2),
    };

    [PostgresFact]
    public async Task Slice3Writes_FollowLockOrderAndBumpRevisionBeforeCommit()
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

            Recipe r1, r2, r3;
            Guid samId;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                r1 = MakeRecipe("Pasta", "pasta", "200", "g", ["Supper"]);
                r2 = MakeRecipe("Salad", "lettuce", "100", "g", ["Sides"]);
                r3 = MakeRecipe("Stew", "beef", "300", "g", ["Supper"]);
                var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
                samId = sam.Id;
                db.Recipes.AddRange(r1, r2, r3);
                db.FamilyMembers.Add(sam);
                await db.SaveChangesAsync();
            }

            using var hostClient = factory.CreateAuthenticatedClient();

            // Set explicit usual portions = 5
            var servingsSnap = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync("/api/schedule/servings", new
            {
                referenceWeekStartDate = Today.ToString("yyyy-MM-dd"),
                weekOffset = 0,
                expectedVersion = servingsSnap.GetProperty("version").GetString(),
                defaultServings = 5,
                days = Array.Empty<object>(),
            })).StatusCode);

            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(5).ToString("yyyy-MM-dd"),
                title = "Slice 3 Lock Order",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            var overview = await ReadDataAsync(createResp);
            var occasionId = overview.GetProperty("id").GetGuid();
            var alexPid = overview.GetProperty("participants").EnumerateArray().First(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();

            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

            static void AssertScheduleLockOrder(List<string> trace)
            {
                var lockIdx = trace.FindIndex(e => e.Contains("LOCK TABLE weekly_plans", StringComparison.OrdinalIgnoreCase));
                var forUpdateIdx = trace.FindIndex(e => e.Contains("FOR UPDATE", StringComparison.OrdinalIgnoreCase));
                Assert.True(lockIdx >= 0, "Expected LOCK TABLE.");
                Assert.True(forUpdateIdx > lockIdx, "Expected FOR UPDATE after LOCK TABLE.");
                var commitIdx = trace.FindIndex(forUpdateIdx, e => e == "COMMIT");
                Assert.True(commitIdx > forUpdateIdx, "Expected COMMIT after FOR UPDATE.");
            }

            async Task<long> ReadRevisionAsync()
            {
                using var revScope = factory.Services.CreateScope();
                return await ScheduleRevisionClock.ReadAsync(revScope.ServiceProvider.GetRequiredService<RecipeDbContext>());
            }

            // 1. Household in-app vote -> FOR UPDATE -> BumpAsync -> COMMIT (NO LOCK TABLE)
            var revBeforeVote = await ReadRevisionAsync();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
            {
                participantId = alexPid,
                recipeId = r1.Id,
                vote = "like",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            var voteTrace = interceptor.Events.ToList();
            Assert.DoesNotContain(voteTrace, e => e.Contains("LOCK TABLE", StringComparison.OrdinalIgnoreCase));
            var voteForUpdate = voteTrace.FindIndex(e => e.Contains("FOR UPDATE", StringComparison.OrdinalIgnoreCase));
            Assert.True(voteForUpdate >= 0, "Expected FOR UPDATE.");
            var voteCommit = voteTrace.FindIndex(voteForUpdate, e => e == "COMMIT");
            Assert.True(voteCommit > voteForUpdate);
            Assert.Equal(revBeforeVote + 1, await ReadRevisionAsync());

            // 2. Choose -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            var revBeforeChoose = await ReadRevisionAsync();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
            {
                recipeId = r1.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            AssertScheduleLockOrder(interceptor.Events.ToList());
            Assert.Equal(revBeforeChoose + 1, await ReadRevisionAsync());

            // 3. FamilyService.DeleteFamilyMember (with explicit usual portions!) -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            var revBeforeDeleteMember = await ReadRevisionAsync();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.NoContent, (await hostClient.DeleteAsync($"/api/family/{samId}")).StatusCode);
            AssertScheduleLockOrder(interceptor.Events.ToList());
            Assert.Equal(revBeforeDeleteMember + 1, await ReadRevisionAsync());

            // 4. Change dish -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            var revBeforeDish = await ReadRevisionAsync();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
            {
                recipeId = r3.Id,
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            AssertScheduleLockOrder(interceptor.Events.ToList());
            Assert.Equal(revBeforeDish + 1, await ReadRevisionAsync());

            // 5. Cancel -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            var revBeforeCancel = await ReadRevisionAsync();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/cancel", new
            {
                expectedStatus = "chosen",
                dishDisposition = "keep",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            AssertScheduleLockOrder(interceptor.Events.ToList());
            Assert.Equal(revBeforeCancel + 1, await ReadRevisionAsync());
        });
    }

    [PostgresFact]
    public async Task ChooseChangeDishAndCancel_SyncGroceriesAndPromoteSidesWithoutPkConflictOnPostgres()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            Recipe pasta, salad, dessert, stew;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                pasta = MakeRecipe("Pasta", "pasta", "200", "g", ["Supper"]);
                salad = MakeRecipe("Salad", "lettuce", "100", "g", ["Sides"]);
                dessert = MakeRecipe("Tart", "lemon", "50", "g", ["Dessert"]);
                stew = MakeRecipe("Stew", "beef", "300", "g", ["Supper"]);
                db.Recipes.AddRange(pasta, salad, dessert, stew);
                await db.SaveChangesAsync();
            }

            using var hostClient = factory.CreateAuthenticatedClient();
            var saturday = Today.AddDays(5);
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = saturday.ToString("yyyy-MM-dd"),
                title = "Postgres Groceries & Sides",
                guests = new[] { new { name = "Grandma" }, new { name = "Grandpa" } }, // headcount = 3
                mutationId = Guid.NewGuid(),
            });
            var occasionId = (await ReadDataAsync(createResp)).GetProperty("id").GetGuid();

            // Choose Pasta (base 2 -> scaled to 3 = 300g pasta)
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
            {
                recipeId = pasta.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            })).StatusCode);

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var plan = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Today);
                Assert.Contains("300", plan.GroceryItems);
            }

            // Add Salad and Tart as sides
            var sched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
            var occId = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd")).GetProperty("occurrenceId").GetGuid();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{salad.Id}", new { occurrenceId = occId })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{dessert.Id}", new { occurrenceId = occId })).StatusCode);

            // Change dish promoting existing side Salad -> no PK violation, Pasta replaced, Tart preserved, groceries updated
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
            {
                recipeId = salad.Id,
                mutationId = Guid.NewGuid(),
            })).StatusCode);

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var dishes = await db.SupperDishes.AsNoTracking().Where(d => d.OccurrenceId == occId).OrderBy(d => d.Position).ToListAsync();
                Assert.Equal([salad.Id, dessert.Id], dishes.Select(d => d.RecipeId).ToList());
                var plan = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Today);
                Assert.DoesNotContain("pasta", plan.GroceryItems, StringComparison.OrdinalIgnoreCase);
                Assert.Contains("150", plan.GroceryItems); // 100g * 3/2 = 150g lettuce
            }

            // Cancel keep -> portions return to household default (1), groceries rescale from 3 -> 1!
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/cancel", new
            {
                expectedStatus = "chosen",
                dishDisposition = "keep",
                mutationId = Guid.NewGuid(),
            })).StatusCode);

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var plan = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Today);
                Assert.Contains("50", plan.GroceryItems); // 100g * 1/2 = 50g lettuce
            }
        });
    }

    [PostgresFact]
    public async Task RacingChooseVsCancel_AndRacingChooseVsSoftDelete_SerializeCleanlyOnPostgres()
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
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                r1 = MakeRecipe("R1", "flour", "100", "g", ["Supper"]);
                r2 = MakeRecipe("R2", "rice", "100", "g", ["Supper"]);
                db.Recipes.AddRange(r1, r2);
                await db.SaveChangesAsync();
            }

            using var host1 = factory.CreateAuthenticatedClient();
            using var host2 = factory.CreateAuthenticatedClient();

            // 1. Race choose vs cancel
            var occ1 = (await ReadDataAsync(await host1.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                title = "Race Choose Cancel",
                mutationId = Guid.NewGuid(),
            }))).GetProperty("id").GetGuid();

            var chooseTask = host1.PostAsJsonAsync($"/api/hosting/{occ1}/choose", new
            {
                recipeId = r1.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            });
            var cancelTask = host2.PostAsJsonAsync($"/api/hosting/{occ1}/cancel", new
            {
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            });
            var race1 = await Task.WhenAll(chooseTask, cancelTask);
            Assert.Contains(race1, r => r.StatusCode == HttpStatusCode.OK);
            Assert.Contains(race1, r => r.StatusCode == HttpStatusCode.Conflict);

            // 2. Race choose vs soft-delete
            var occ2 = (await ReadDataAsync(await host1.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(5).ToString("yyyy-MM-dd"),
                title = "Race Choose SoftDelete",
                mutationId = Guid.NewGuid(),
            }))).GetProperty("id").GetGuid();

            var choose2 = host1.PostAsJsonAsync($"/api/hosting/{occ2}/choose", new
            {
                recipeId = r2.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            });
            var delete2 = host2.DeleteAsync($"/api/recipes/{r2.Id}");
            var race2 = await Task.WhenAll(choose2, delete2);

            if (race2[0].StatusCode == HttpStatusCode.OK)
            {
                Assert.Equal(HttpStatusCode.Conflict, race2[1].StatusCode);
            }
            else
            {
                Assert.Equal(HttpStatusCode.NotFound, race2[0].StatusCode);
                Assert.Equal(HttpStatusCode.OK, race2[1].StatusCode);
            }
        });
    }
}
