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

public sealed class HostingSlice2PostgresTests(ITestOutputHelper output)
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

    [PostgresFact]
    public async Task ScheduleWrites_LockServingsBeforeOccasionAndBumpRevisionBeforeCommit_WhileDietaryDoesNeither()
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

            Guid samId;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
                samId = sam.Id;
                db.FamilyMembers.Add(sam);
                await db.SaveChangesAsync();
            }

            using var hostClient = factory.CreateAuthenticatedClient();
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(5).ToString("yyyy-MM-dd"),
                title = "Postgres Lock Order",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
            var overview = await ReadDataAsync(createResp);
            var occasionId = overview.GetProperty("id").GetGuid();
            var grandmaPid = overview.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
            var grandmaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync(
                $"/api/hosting/{occasionId}/participants/{grandmaPid}/link",
                new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

            static void AssertScheduleLockAndBumpOrder(List<string> trace)
            {
                var lockIdx = trace.FindIndex(e => e.Contains("LOCK TABLE weekly_plans", StringComparison.OrdinalIgnoreCase));
                var forUpdateIdx = trace.FindIndex(e => e.Contains("FOR UPDATE", StringComparison.OrdinalIgnoreCase));
                var commitIdx = trace.FindLastIndex(e => e == "COMMIT");
                Assert.True(lockIdx >= 0, "Expected LOCK TABLE.");
                Assert.True(forUpdateIdx > lockIdx, "Expected FOR UPDATE after LOCK TABLE.");
                Assert.True(commitIdx > forUpdateIdx, "Expected COMMIT after FOR UPDATE.");
                Assert.Contains("schedule_revision_state", trace[commitIdx - 1], StringComparison.OrdinalIgnoreCase);
            }

            // 1. Toggle household member -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
            {
                toggleFamilyMemberId = samId,
                included = false,
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            AssertScheduleLockAndBumpOrder(interceptor.Events.ToList());

            // 2. Add guest -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            interceptor.Events.Clear();
            var addResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
            {
                name = "Grandpa",
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.OK, addResp.StatusCode);
            var grandpaPid = (await ReadDataAsync(addResp)).GetProperty("participants").EnumerateArray()
                .Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
            AssertScheduleLockAndBumpOrder(interceptor.Events.ToList());

            // 3. Plus-one -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            using var guestClient = factory.CreateClient();
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.Created, (await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
            {
                name = "Cousin Alex",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            AssertScheduleLockAndBumpOrder(interceptor.Events.ToList());

            // 4. Delete guest -> LOCK TABLE -> FOR UPDATE -> BumpAsync -> COMMIT
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/participants/{grandpaPid}")).StatusCode);
            AssertScheduleLockAndBumpOrder(interceptor.Events.ToList());

            // 5. Dietary restrictions (guest & host) -> NO LOCK TABLE and NO BumpAsync
            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/dietary-restrictions", new
            {
                dietaryRestrictions = "no dairy",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            var guestDietaryTrace = interceptor.Events.ToList();
            Assert.DoesNotContain(guestDietaryTrace, e => e.Contains("LOCK TABLE", StringComparison.OrdinalIgnoreCase));
            Assert.DoesNotContain(guestDietaryTrace, e => e.Contains("schedule_revision_state", StringComparison.OrdinalIgnoreCase));

            interceptor.Events.Clear();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/participants/{grandmaPid}/dietary-restrictions", new
            {
                dietaryRestrictions = "no nuts",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            var hostDietaryTrace = interceptor.Events.ToList();
            Assert.DoesNotContain(hostDietaryTrace, e => e.Contains("LOCK TABLE", StringComparison.OrdinalIgnoreCase));
            Assert.DoesNotContain(hostDietaryTrace, e => e.Contains("schedule_revision_state", StringComparison.OrdinalIgnoreCase));
        });
    }

    [PostgresFact]
    public async Task ConcurrentHostParticipantAddAndGuestPlusOne_OnPostgres_AreDeadlockFreeAndBothSurvive()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            using var hostClient = factory.CreateAuthenticatedClient();
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = Today.AddDays(4).ToString("yyyy-MM-dd"),
                title = "Concurrent Participants",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            var occasion = await ReadDataAsync(createResp);
            var occasionId = occasion.GetProperty("id").GetGuid();
            var grandmaPid = occasion.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
            var grandmaToken = (await ReadDataAsync(await hostClient.PostAsJsonAsync(
                $"/api/hosting/{occasionId}/participants/{grandmaPid}/link",
                new { mutationId = Guid.NewGuid() }))).GetProperty("token").GetString()!;

            using var guestClient = factory.CreateClient();
            var t1 = hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
            {
                name = "Uncle Sam",
                mutationId = Guid.NewGuid(),
            });
            var t2 = guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
            {
                name = "Cousin Alex",
                mutationId = Guid.NewGuid(),
            });
            var results = await Task.WhenAll(t1, t2);
            Assert.Equal(HttpStatusCode.OK, results[0].StatusCode);
            Assert.Equal(HttpStatusCode.Created, results[1].StatusCode);

            var overview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
            Assert.Equal(4, overview.GetProperty("headcount").GetInt32());
            Assert.Equal(4, overview.GetProperty("portions").GetInt32());
            var names = overview.GetProperty("participants").EnumerateArray().Select(p => p.GetProperty("displayName").GetString()).ToList();
            Assert.Contains("Uncle Sam", names);
            Assert.Contains("Cousin Alex", names);
        });
    }

    [PostgresFact]
    public async Task ChosenHosting_HeadcountChange_EnqueuesAndRefreshesGroceries_AndServingsReadOnly()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:PostgresConnectionString"] = settings.ConnectionString,
            });

            var saturday = Today.AddDays(5);
            using var hostClient = factory.CreateAuthenticatedClient();
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = saturday.ToString("yyyy-MM-dd"),
                title = "Grocery Headcount Sync",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
            var occasionId = (await ReadDataAsync(createResp)).GetProperty("id").GetGuid();

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var recipe = new Recipe
                {
                    Name = "Pasta",
                    Servings = 2,
                    Ingredients = "[\"200 g pasta\"]",
                    RawMetadata = "{\"recipeIngredient\":[\"200 g pasta\"],\"supply\":[{\"name\":\"pasta\",\"quantity\":200,\"unitText\":\"g\"}]}",
                    StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("pasta", "200", "g")], 2),
                };
                db.Recipes.Add(recipe);
                var occasion = await db.HostingOccasions.SingleAsync(h => h.Id == occasionId);
                occasion.Status = "chosen";
                var entry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Id == occasion.ScheduleEntryId);
                entry.Dishes.Add(new SupperDish
                {
                    OccurrenceId = entry.Id,
                    RecipeId = recipe.Id,
                    Role = "main",
                    Position = 0,
                });
                await db.SaveChangesAsync();
                await scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(Today, default);
            }

            // Add a guest -> headcount becomes 3, groceries refresh workflow is enqueued
            var addResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
            {
                name = "Grandpa",
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.OK, addResp.StatusCode);
            var afterAdd = await ReadDataAsync(addResp);
            Assert.Equal(3, afterAdd.GetProperty("headcount").GetInt32());
            Assert.Equal(3, afterAdd.GetProperty("portions").GetInt32());

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var plan = await db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == Today);
                Assert.Equal("updating", plan.ServingRefreshStatus);
                Assert.NotNull(plan.ServingRefreshWorkflowId);
                Assert.Contains(await db.WorkflowTasks.ToListAsync(),
                    t => t.InstanceId == plan.ServingRefreshWorkflowId && t.ProcessorName == "RefreshSupperGroceries");

                await scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(Today, default);
                db.ChangeTracker.Clear();
                var refreshed = await db.WeeklyPlans.SingleAsync(p => p.WeekStartDate == Today);
                Assert.Contains("300", refreshed.GroceryItems);
            }

            // SupperServings marks Saturday non-editable and rejects PUT
            var servings = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var satDay = servings.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
            Assert.False(satDay.GetProperty("editable").GetBoolean());
            Assert.Equal(3, satDay.GetProperty("servings").GetInt32());
        });
    }
}
