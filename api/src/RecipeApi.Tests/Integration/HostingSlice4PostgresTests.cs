using System.Data.Common;
using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class HostingSlice4PostgresTests(ITestOutputHelper output)
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z"); // Monday 2026-10-05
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

    private static Recipe MakeRecipe(string name, string ingredient, string amount, string unit) => new()
    {
        Id = Guid.NewGuid(),
        Name = name,
        Servings = 2,
        MealTypes = ["Supper"],
        IsReady = true,
        Ingredients = $"[\"{amount} {unit} {ingredient}\"]",
        StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([(ingredient, amount, unit)], 2),
    };

    [PostgresFact]
    public async Task Tomorrow_FridayJumpingAnchoredWeekendToNextMonday_CreatesNextPlanRecomputesGroceriesAndBroadcastsBothWeeks()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var clock = new TestClock(FixedUtc);
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                clock,
                new()
                {
                    ["Calendar:TimeZone"] = "America/Toronto",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                });

            Recipe fridayChicken, hostingLasagna;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                fridayChicken = MakeRecipe("Friday Chicken", "chicken", "400", "g");
                hostingLasagna = MakeRecipe("Sunday Lasagna", "pasta", "300", "g");
                db.Recipes.AddRange(fridayChicken, hostingLasagna);
                await db.SaveChangesAsync();
            }

            using var hostClient = factory.CreateAuthenticatedClient();
            var friday = Today.AddDays(4);      // Oct 9 (week 0)
            var saturday = Today.AddDays(5);    // Oct 10 (week 0) - Order In
            var sunday = Today.AddDays(6);      // Oct 11 (week 0) - Cooked Chosen hosting
            var nextMonday = Today.AddDays(7);  // Oct 12 (week 1) - no WeeklyPlan row yet!

            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new
            {
                weekOffset = 0,
                dayIndex = 4,
                recipeId = fridayChicken.Id,
            })).StatusCode);

            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/validate", new
            {
                status = 3,
                nonCooking = new { kind = "order_in" },
            })).StatusCode);

            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = sunday.ToString("yyyy-MM-dd"),
                title = "Sunday Feast",
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
            var hostingId = (await ReadDataAsync(createResp)).GetProperty("id").GetGuid();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{hostingId}/choose", new
            {
                recipeId = hostingLasagna.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            })).StatusCode);
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{sunday:yyyy-MM-dd}/validate", new
            {
                status = 2,
            })).StatusCode);

            var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
            var sseCtx = new DefaultHttpContext();
            using var sseBody = new MemoryStream();
            sseCtx.Response.Body = sseBody;
            var connId = sseManager.AddConnection(sseCtx.Response);

            try
            {
                var moveResp = await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new
                {
                    weekOffset = 0,
                    fromIndex = 4,
                    toIndex = 5,
                    recipeId = fridayChicken.Id,
                    intent = "tomorrow",
                });
                Assert.Equal(HttpStatusCode.OK, moveResp.StatusCode);
                var moveData = await ReadDataAsync(moveResp);
                Assert.Equal(nextMonday.ToString("yyyy-MM-dd"), moveData.GetProperty("destinationDate").GetString());
                Assert.Equal(
                    new[] { Today.ToString("yyyy-MM-dd"), nextMonday.ToString("yyyy-MM-dd") },
                    moveData.GetProperty("affectedWeekStartDates").EnumerateArray().Select(x => x.GetString()).ToArray());

                using var verifyScope = factory.Services.CreateScope();
                var verifyDb = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var nextPlan = await verifyDb.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == nextMonday);
                Assert.Equal(WeeklyPlanStatus.Draft, nextPlan.Status);
                Assert.NotNull(nextPlan.GroceryItems);
                Assert.Contains("chicken", nextPlan.GroceryItems, StringComparison.OrdinalIgnoreCase);

                var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
                Assert.Contains(Today.ToString("yyyy-MM-dd"), sseText);
                Assert.Contains(nextMonday.ToString("yyyy-MM-dd"), sseText);
                Assert.Contains("event: week_updated", sseText);
                Assert.Contains("event: fill_the_gap_invalidated", sseText);
            }
            finally
            {
                sseManager.RemoveConnection(connId);
            }
        });
    }

    [PostgresFact]
    public async Task MoveHostingDate_WithDisplacedTomorrowAndNextWeek_FollowsLockOrderAndBumpsRevisionBeforeCommit()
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

            Recipe r1, r2;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                r1 = MakeRecipe("Displaced Tacos", "beef", "250", "g");
                r2 = MakeRecipe("Hosting Lasagna", "pasta", "300", "g");
                db.Recipes.AddRange(r1, r2);
                await db.SaveChangesAsync();
            }

            using var hostClient = factory.CreateAuthenticatedClient();
            var thu = Today.AddDays(3);
            var fri = Today.AddDays(4);
            var sat = Today.AddDays(5);

            // Thu: Tacos, Sat: Chosen Hosting (Lasagna)
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new
            {
                weekOffset = 0,
                dayIndex = 3,
                recipeId = r1.Id,
            })).StatusCode);
            var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
            {
                supperDate = sat.ToString("yyyy-MM-dd"),
                title = "Postgres Move",
                guests = new[] { new { name = "Grandma" } },
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, createResp.StatusCode);
            var hostingId = (await ReadDataAsync(createResp)).GetProperty("id").GetGuid();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{hostingId}/choose", new
            {
                recipeId = r2.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            })).StatusCode);

            var sched = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var thuToken = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thu.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

            interceptor.Events.Clear();
            var moveResp = await hostClient.PostAsJsonAsync($"/api/hosting/{hostingId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
            {
                date = thu.ToString("yyyy-MM-dd"),
                displaced = new { action = "tomorrow", expectedPlanToken = thuToken },
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.OK, moveResp.StatusCode);
            var moveData = await ReadDataAsync(moveResp);
            Assert.Equal(fri.ToString("yyyy-MM-dd"), moveData.GetProperty("displacedDestinationDate").GetString());

            var trace = interceptor.Events.ToList();
            var lockTableIdx = trace.FindIndex(s => s.Contains("LOCK TABLE weekly_plans", StringComparison.OrdinalIgnoreCase));
            var forUpdateIdx = trace.FindIndex(s => s.Contains("FOR UPDATE", StringComparison.OrdinalIgnoreCase));
            var commitIdx = trace.FindLastIndex(s => s == "COMMIT");
            Assert.True(lockTableIdx >= 0 && forUpdateIdx > lockTableIdx && commitIdx > forUpdateIdx);
            Assert.Contains("schedule_revision_state", trace[commitIdx - 1], StringComparison.OrdinalIgnoreCase);

            using var verifyScope = factory.Services.CreateScope();
            var verifyDb = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Equal(r1.Id, (await verifyDb.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == fri && e.MealSlot == 0)).HeadlineRecipeId());
            Assert.Equal(r2.Id, (await verifyDb.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == thu && e.MealSlot == 0)).HeadlineRecipeId());
        });
    }
}
