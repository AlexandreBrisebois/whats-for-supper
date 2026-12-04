using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

[Collection("ElevatedActionsPin")]
public sealed class SupperDishesLifecyclePostgresTests(ITestOutputHelper output)
{
    private sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }

    private const string ValidPin = "slice5-pg-purge-pin";

    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-14T12:00:00Z");
    private static readonly DateOnly Monday = new(2026, 10, 12);
    private static readonly DateOnly Friday = new(2026, 10, 16);
    private static readonly DateOnly Saturday = new(2026, 10, 17);

    private static Recipe BuildRecipe(
        string name,
        string[] mealTypes,
        int servings = 4,
        params (string name, string amount, string? unit)[] lines) =>
        new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            MealTypes = mealTypes,
            Servings = servings,
            IsReady = true,
            IsDiscoverable = true,
            SupperSuitable = true,
            Ingredients = JsonSerializer.Serialize(lines.Select(l =>
                string.IsNullOrWhiteSpace(l.unit) ? $"{l.amount} {l.name}" : $"{l.amount} {l.unit} {l.name}")),
            StructuredContent = lines.Length > 0
                ? SupperServingsPostgresTests.BuildCanonicalContent(lines.Select(l => (l.name, (string?)l.amount, l.unit)), servings)
                : null,
        };

    private static CalendarEvent BuildMultiDishEvent(
        DateOnly date,
        CalendarEventStatus status,
        params (Recipe recipe, string role, short position)[] dishes)
    {
        var id = Guid.NewGuid();
        var evt = new CalendarEvent
        {
            Id = id,
            Date = date,
            MealSlot = 0,
            Status = status,
        };
        foreach (var (recipe, role, position) in dishes)
        {
            evt.Dishes.Add(new SupperDish
            {
                OccurrenceId = id,
                RecipeId = recipe.Id,
                Role = role,
                Position = position,
            });
        }
        return evt;
    }

    [PostgresFact]
    public async Task Purge_CaesarSaladSideOnSaturdayAndSoleDishOnMonday_WorksAgainstPostgres()
    {
        var initialPin = Environment.GetEnvironmentVariable("ELEVATED_ACTIONS_PIN");
        Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", ValidPin);
        try
        {
            await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
            {
                await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                    new FixedClock(FixedUtc),
                    new()
                    {
                        ["Calendar:TimeZone"] = "UTC",
                        ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                    });
                using var client = factory.CreateAuthenticatedClient();

                var lasagna = BuildRecipe("Lasagna", ["Supper"], 4, ("pasta sheets", "500", "g"));
                var caesar = BuildRecipe("Caesar Salad", ["Sides"], 4, ("romaine lettuce", "2", "heads"));

                using (var scope = factory.Services.CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    db.Recipes.AddRange(lasagna, caesar);
                    db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = Monday, CreatedAt = FixedUtc });
                    db.CalendarEvents.Add(BuildMultiDishEvent(
                        Saturday,
                        CalendarEventStatus.Planned,
                        (lasagna, "main", 0),
                        (caesar, "side", 1)));
                    db.CalendarEvents.Add(BuildMultiDishEvent(
                        Monday,
                        CalendarEventStatus.Planned,
                        (caesar, "side", 0)));
                    await db.SaveChangesAsync();

                    var groceries = scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
                    await groceries.RecomputeForWeekAsync(Monday, CancellationToken.None);

                    var trackedCaesar = await db.Recipes.SingleAsync(r => r.Id == caesar.Id);
                    trackedCaesar.DeletedAt = FixedUtc.AddDays(-1);
                    await db.SaveChangesAsync();
                }

                using var req = new HttpRequestMessage(HttpMethod.Delete, $"/api/recipes/{caesar.Id}/purge");
                req.Headers.Add("X-Elevated-Pin", ValidPin);
                var response = await client.SendAsync(req);
                Assert.Equal(HttpStatusCode.OK, response.StatusCode);

                using (var scope = factory.Services.CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    Assert.Null(await db.Recipes.IgnoreQueryFilters().SingleOrDefaultAsync(r => r.Id == caesar.Id));
                    Assert.Null(await db.CalendarEvents.SingleOrDefaultAsync(e => e.Date == Monday));

                    var sat = await db.CalendarEvents.Include(e => e.Dishes).SingleOrDefaultAsync(e => e.Date == Saturday);
                    Assert.NotNull(sat);
                    Assert.Single(sat.Dishes);
                    Assert.Equal(lasagna.Id, sat.Dishes[0].RecipeId);
                    Assert.Equal(0, sat.Dishes[0].Position);
                    Assert.Equal(lasagna.Id, sat.HeadlineRecipeId());

                    var planAfter = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == Monday);
                    Assert.DoesNotContain("romaine lettuce", planAfter.GroceryItems, StringComparison.OrdinalIgnoreCase);
                    Assert.Contains("pasta sheets", planAfter.GroceryItems, StringComparison.OrdinalIgnoreCase);
                }
            });
        }
        finally
        {
            Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", initialPin);
        }
    }

    [PostgresFact]
    public async Task SoftDelete_SidePlannedOnDeploymentLocalToday_Returns409AgainstPostgres()
    {
        await new TomorrowPushPostgresTests(output).WithDatabase(async settings =>
        {
            var lateEveningUtc = DateTimeOffset.Parse("2026-10-17T02:30:00Z"); // Friday 2026-10-16 22:30 America/Toronto
            await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
                new FixedClock(lateEveningUtc),
                new()
                {
                    ["Calendar:TimeZone"] = "America/Toronto",
                    ["Tests:PostgresConnectionString"] = settings.ConnectionString,
                });
            using var client = factory.CreateAuthenticatedClient();

            var lasagna = BuildRecipe("Lasagna", ["Supper"]);
            var caesar = BuildRecipe("Caesar Salad", ["Sides"]);

            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                db.Recipes.AddRange(lasagna, caesar);
                db.CalendarEvents.Add(BuildMultiDishEvent(
                    Friday,
                    CalendarEventStatus.Planned,
                    (lasagna, "main", 0),
                    (caesar, "side", 1)));
                await db.SaveChangesAsync();
            }

            var response = await client.DeleteAsync($"/api/recipes/{caesar.Id}");
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            var json = await response.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            Assert.Equal("RECIPE_ASSIGNED_TO_PLANNER", doc.RootElement.GetProperty("errorCode").GetString());
            var assignedDays = doc.RootElement.GetProperty("assignedDays").EnumerateArray().Select(x => x.GetString()).ToList();
            Assert.Contains("2026-10-16", assignedDays);
        });
    }
}
