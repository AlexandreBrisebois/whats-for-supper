using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using Xunit.Abstractions;

namespace RecipeApi.Tests.Integration;

public partial class TomorrowPushPostgresTests(ITestOutputHelper output)
{
    internal static readonly DateOnly Sunday = new(2026, 10, 11);
    internal static readonly Guid Selected = Guid.Parse("660e8400-e29b-41d4-a716-446655440011");
    internal static readonly Guid Other = Guid.Parse("660e8400-e29b-41d4-a716-446655440012");
    internal static object Request(string? disposition = null) => new {
        weekOffset = 0, fromIndex = 6, toIndex = 0, targetWeekOffset = 1,
        recipeId = Selected, intent = "tomorrow", sourceDisposition = disposition,
    };
    internal const string MoveUrl = "/api/schedule/move?referenceWeekStartDate=2026-10-05";

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_SundayConservesEveryOccurrenceAcrossFourWeeks()
    {
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var before = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).OrderBy(e => e.Date).ThenBy(e => e.MealSlot).ToListAsync();
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.PostAsJsonAsync(MoveUrl, Request());
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var result = json.RootElement.GetProperty("data");
            Assert.True(result.TryGetProperty("moved", out var moved) && moved.GetBoolean(), "Tomorrow must confirm a committed move, not legacy completion.");
            Assert.True(result.GetProperty("refreshComplete").GetBoolean());
            Assert.Equal(new[] { "2026-10-05", "2026-10-12", "2026-10-19", "2026-10-26" }, result.GetProperty("affectedWeekStartDates").EnumerateArray().Select(e => e.GetString()));
            var after = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).ToListAsync();
            Assert.Equal(before.Count, after.Count);
            foreach (var original in before) {
                var actual = Assert.Single(after, e => e.Id == original.Id);
                Assert.Equal(original.MealSlot == 0 ? original.Date.AddDays(1) : original.Date, actual.Date);
                Assert.Equal(original.HeadlineRecipeId(), actual.HeadlineRecipeId());
                Assert.Equal(original.Status, actual.Status);
                Assert.Equal(original.MealSlot, actual.MealSlot);
                Assert.Equal(original.VoteCount, actual.VoteCount);
                Assert.Equal(original.CandidateIds, actual.CandidateIds);
                Assert.Equal(original.NonCookingKind, actual.NonCookingKind);
                Assert.Equal(original.NonCookingLabel, actual.NonCookingLabel);
            }
            Assert.Equal(2, after.Count(e => e.Dishes.Any(d => d.RecipeId == Selected) && e.MealSlot == 0));
            foreach (var monday in new[] { new DateOnly(2026,10,5), new(2026,10,12), new(2026,10,19), new(2026,10,26) }) {
                var plan = await db.WeeklyPlans.AsNoTracking().SingleAsync(p => p.WeekStartDate == monday);
                Assert.NotNull(plan.GroceryItems);
                if (monday == new DateOnly(2026,10,12)) {
                    Assert.Equal(WeeklyPlanStatus.Locked, plan.Status);
                    Assert.True(GroceryTestRows.Checked(plan,"carrot"));
                }
            }
        });
    }

    [Fact]
    public async Task TomorrowPush_ExplicitIntentDoesNotSilentlySwapTheSource()
    {
        await using var factory = await DeploymentCalendarIntegrationTests.CreateAsync();
        await Seed(factory);
        using var client = factory.CreateAuthenticatedClient();
        using var response = await client.PostAsJsonAsync(MoveUrl, Request());
        response.EnsureSuccessStatusCode();
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        Assert.Equal(Selected, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0)).HeadlineRecipeId());
        Assert.False(await db.CalendarEvents.AnyAsync(e => e.Date == Sunday && e.MealSlot == 0));
        Assert.Equal(Other, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(15) && e.MealSlot == 0)).HeadlineRecipeId());
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_ConflictsLeaveAllPersistedContentUnchanged()
    {
        foreach (var position in new[] { 0, 1, 7, 14, -1, -2 })
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var source = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday && e.MealSlot == 0);
            if (position == -1) SupperDishTestHelpers.SetSingleDish(db, source, Other);
            else if (position == -2) source.Status = CalendarEventStatus.AwaitingConsensus;
            else (await db.CalendarEvents.SingleAsync(e => e.Date == Sunday.AddDays(position) && e.MealSlot == 0)).Status = CalendarEventStatus.Cooked;
            await db.SaveChangesAsync();
            var before = await Snapshot(db);
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.PostAsJsonAsync(MoveUrl, Request("order_in"));
            Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
            Assert.Equal(before, await Snapshot(db));
        });
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_ConstraintFailureRollsBackIntermediateDateUpdates()
    {
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE calendar_events ADD CONSTRAINT tomorrow_failure CHECK (date <> DATE '2026-10-23') NOT VALID");
            var before = await Snapshot(db);
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.PostAsJsonAsync(MoveUrl, Request());
            Assert.Equal(HttpStatusCode.InternalServerError, response.StatusCode);
            Assert.Equal(before, await Snapshot(db));
        });
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_ConcurrentDuplicateMovesOnlyOnce()
    {
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var a = factory.CreateAuthenticatedClient();
            using var b = factory.CreateAuthenticatedClient();
            var responses = await Task.WhenAll(a.PostAsJsonAsync(MoveUrl, Request()), b.PostAsJsonAsync(MoveUrl, Request()));
            try {
                Assert.Single(responses, r => r.StatusCode == HttpStatusCode.OK);
                Assert.True(responses.Any(r => r.StatusCode == HttpStatusCode.Conflict), string.Join(";", await Task.WhenAll(responses.Select(r=>r.Content.ReadAsStringAsync()))));
            } finally { foreach (var response in responses) response.Dispose(); }
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            Assert.Equal(Selected, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0)).HeadlineRecipeId());
            Assert.Equal(15, await db.CalendarEvents.CountAsync(e => e.MealSlot == 0));
        });
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_OrderInAndLegacySkippedSourceKeepOneRecipeAndSourceDetails()
    {
        foreach (var legacy in new[] { false, true })
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            if (legacy) {
                var source = await db.CalendarEvents.SingleAsync(e => e.Date == Sunday && e.MealSlot == 0);
                source.Status = CalendarEventStatus.Skipped;
                await db.SaveChangesAsync();
            }
            var nonCooking = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(3) && e.MealSlot == 0);
            SupperDishTestHelpers.SetSingleDish(db, nonCooking, null); nonCooking.Status = CalendarEventStatus.Skipped;
            nonCooking.NonCookingKind = "custom"; nonCooking.NonCookingLabel = "Grandma's supper";
            await db.SaveChangesAsync();
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.PostAsJsonAsync(MoveUrl, Request(legacy ? null : "order_in"));
            response.EnsureSuccessStatusCode();
            db.ChangeTracker.Clear();
            var original = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday && e.MealSlot == 0);
            Assert.Empty(original.Dishes); Assert.Equal(CalendarEventStatus.Skipped, original.Status);
            var moved = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0);
            Assert.Equal(Selected, moved.HeadlineRecipeId()); Assert.Equal(CalendarEventStatus.Planned, moved.Status); Assert.Equal(0, moved.VoteCount);
            var anchored = await db.CalendarEvents.SingleAsync(e => e.Id == nonCooking.Id);
            Assert.Equal(Sunday.AddDays(3), anchored.Date); Assert.Equal("Grandma's supper", anchored.NonCookingLabel);
            Assert.Equal(Sunday.AddDays(4), (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(4) && e.MealSlot == 0)).Date);
            Assert.Equal(2, await db.CalendarEvents.CountAsync(e => e.MealSlot == 0 && e.Dishes.Any(d => d.RecipeId == Selected)));
        });
    }

    [Fact]
    public async Task TomorrowPush_InvalidTargetAndDispositionRejectBeforeMutation()
    {
        await using var factory = await DeploymentCalendarIntegrationTests.CreateAsync();
        await Seed(factory);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var before = await Snapshot(db);
        using var client = factory.CreateAuthenticatedClient();
        foreach (var request in new object[] {
            new { weekOffset=0, fromIndex=6, toIndex=1, targetWeekOffset=1, recipeId=Selected, intent="tomorrow" },
            new { weekOffset=0, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow" },
            new { weekOffset=0, fromIndex=7, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow" },
            new { weekOffset=int.MaxValue, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow" },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="push", sourceDisposition="order_in" },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="push", sourceNonCooking=new { kind="eating_out" } },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="push" },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="swap" },
            new { weekOffset=0, fromIndex=6, toIndex=0, recipeId=Selected, intent="unknown" },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", cookedDisposition="preserve" },
            new { weekOffset=0, fromIndex=6, toIndex=0, recipeId=Selected, intent="swap", cookedDisposition="reset" },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", sourceNonCooking=new { kind="mystery" } },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", sourceNonCooking=new { kind="custom", customLabel="   " } },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", sourceNonCooking=new { kind="custom", customLabel=new string('a', 81) } },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", sourceNonCooking=new { kind="eating_out", customLabel=new string('a', 81) } },
            new { weekOffset=0, fromIndex=6, toIndex=0, targetWeekOffset=1, recipeId=Selected, intent="tomorrow", sourceNonCooking=new { kind="invalid_kind" } },
        }) {
            using var response = await client.PostAsJsonAsync(MoveUrl, request);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.False(json.RootElement.TryGetProperty("data", out _));
            Assert.Equal(400, json.RootElement.GetProperty("status").GetInt32());
            Assert.False(string.IsNullOrWhiteSpace(json.RootElement.GetProperty("message").GetString()));
        }
        Assert.Equal(before, await Snapshot(db));
    }

    [Theory]
    [InlineData("order_in", null, null)]
    [InlineData("eating_out", null, null)]
    [InlineData("eating_out", "  Luigi's  ", "Luigi's")]
    [InlineData("custom", "  Supper at Grandma's  ", "Supper at Grandma's")]
    public async Task TomorrowPush_SourceNonCookingPersistsNormalizedPlanAndMovesRecipe(string kind, string? rawLabel, string? expectedLabel)
    {
        await using var factory = await DeploymentCalendarIntegrationTests.CreateAsync();
        await Seed(factory);
        using var client = factory.CreateAuthenticatedClient();
        using var response = await client.PostAsJsonAsync(MoveUrl, new {
            weekOffset = 0, fromIndex = 6, toIndex = 0, targetWeekOffset = 1,
            recipeId = Selected, intent = "tomorrow",
            sourceNonCooking = new { kind, customLabel = rawLabel },
        });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var source = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday && e.MealSlot == 0);
        Assert.Empty(source.Dishes);
        Assert.Equal(CalendarEventStatus.Skipped, source.Status);
        Assert.Equal(0, source.VoteCount);
        Assert.Equal(kind, source.NonCookingKind);
        Assert.Equal(expectedLabel, source.NonCookingLabel);
        var moved = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0);
        Assert.Equal(Selected, moved.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Planned, moved.Status);
        Assert.Equal(0, moved.VoteCount);
    }

    [Fact]
    public async Task TomorrowPush_SourceNonCookingConflictLeavesSourceUnchanged()
    {
        await using var factory = await DeploymentCalendarIntegrationTests.CreateAsync();
        await Seed(factory);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        (await db.CalendarEvents.SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0)).Status = CalendarEventStatus.Cooked;
        await db.SaveChangesAsync();
        var before = await Snapshot(db);
        using var client = factory.CreateAuthenticatedClient();
        using var response = await client.PostAsJsonAsync(MoveUrl, new {
            weekOffset = 0, fromIndex = 6, toIndex = 0, targetWeekOffset = 1,
            recipeId = Selected, intent = "tomorrow",
            sourceNonCooking = new { kind = "custom", customLabel = "Supper at Grandma's" },
        });
        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Equal(before, await Snapshot(db));
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_SourceNonCookingCommitsAtomicallyInPostgres()
    {
        await WithDatabase(async settings => {
            await using var factory = await CreateFactory(settings);
            await Seed(factory);
            using var client = factory.CreateAuthenticatedClient();
            using var response = await client.PostAsJsonAsync(MoveUrl, new {
                weekOffset = 0, fromIndex = 6, toIndex = 0, targetWeekOffset = 1,
                recipeId = Selected, intent = "tomorrow",
                sourceNonCooking = new { kind = "custom", customLabel = "  Supper at Grandma's  " },
            });
            Assert.Equal(HttpStatusCode.OK, response.StatusCode);
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var source = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday && e.MealSlot == 0);
            Assert.Empty(source.Dishes);
            Assert.Equal(CalendarEventStatus.Skipped, source.Status);
            Assert.Equal("custom", source.NonCookingKind);
            Assert.Equal("Supper at Grandma's", source.NonCookingLabel);
            var moved = await db.CalendarEvents.AsNoTracking().Include(e => e.Dishes).SingleAsync(e => e.Date == Sunday.AddDays(1) && e.MealSlot == 0);
            Assert.Equal(Selected, moved.HeadlineRecipeId());
            Assert.Equal(CalendarEventStatus.Planned, moved.Status);
            Assert.Equal(2, await db.CalendarEvents.CountAsync(e => e.MealSlot == 0 && e.Dishes.Any(d => d.RecipeId == Selected)));
        });
    }

    [DeploymentCalendarPostgresTests.CalendarPostgresFact]
    public async Task TomorrowPush_GroceryFailureReportsCommittedAndStillRefreshesLaterWeeks()
    {
        await WithDatabase(async settings => {
            await using var factory=await CreateFactory(settings);await Seed(factory);
            using var scope=factory.Services.CreateScope();var db=scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            await db.Database.ExecuteSqlRawAsync("CREATE FUNCTION fail_tomorrow_grocery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.week_start_date = DATE '2026-10-12' THEN RAISE EXCEPTION 'injected grocery failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER fail_tomorrow_grocery BEFORE UPDATE OF grocery_items ON weekly_plans FOR EACH ROW EXECUTE FUNCTION fail_tomorrow_grocery()");
            using var client=factory.CreateAuthenticatedClient();using var response=await client.PostAsJsonAsync(MoveUrl,Request());
            response.EnsureSuccessStatusCode();using var json=JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            Assert.True(json.RootElement.GetProperty("data").GetProperty("moved").GetBoolean());
            Assert.False(json.RootElement.GetProperty("data").GetProperty("refreshComplete").GetBoolean());
            Assert.NotNull((await db.WeeklyPlans.AsNoTracking().SingleAsync(p=>p.WeekStartDate==new DateOnly(2026,10,26))).GroceryItems);
            Assert.Equal(Selected,(await db.CalendarEvents.AsNoTracking().Include(e=>e.Dishes).SingleAsync(e=>e.Date==Sunday.AddDays(1)&&e.MealSlot==0)).HeadlineRecipeId());
        });
    }

    private static async Task<string> Snapshot(RecipeDbContext db) {
        db.ChangeTracker.Clear();
        return JsonSerializer.Serialize(new {
            Events = await db.CalendarEvents.AsNoTracking().OrderBy(e=>e.Id).Select(e => new { e.Id,e.Date,Dishes = e.Dishes.OrderBy(d => d.Position).Select(d => new { d.RecipeId, d.Role, d.Position }).ToList(),e.Status,e.MealSlot,e.VoteCount,e.CandidateIds,e.NonCookingKind,e.NonCookingLabel }).ToListAsync(),
            Plans = await db.WeeklyPlans.AsNoTracking().OrderBy(e=>e.Id).ToListAsync(),
        });
    }

    internal static async Task ResetToLegacyAsync(RecipeDbContext db, Guid recipeId, Action<Recipe> configure)
    {
        if (db.Database.IsRelational())
            await db.Database.ExecuteSqlRawAsync("ALTER TABLE recipes DISABLE TRIGGER canonical_recipe_content_guard");
        try
        {
            var recipe = await db.Recipes.SingleAsync(x => x.Id == recipeId);
            recipe.StructuredContent = null;
            configure(recipe);
            await db.SaveChangesAsync();
            await db.Entry(recipe).ReloadAsync();
        }
        finally
        {
            if (db.Database.IsRelational())
                await db.Database.ExecuteSqlRawAsync("ALTER TABLE recipes ENABLE TRIGGER canonical_recipe_content_guard");
        }
    }

    internal static async Task Seed(TestWebApplicationFactory factory)
    {
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.Recipes.AddRange(
            new Recipe
            {
                Id = Selected, Name = "Sunday Chicken", Ingredients = "[\"Carrot\"]",
                StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("Carrot", null, null)]), IsReady = true
            },
            new Recipe
            {
                Id = Other, Name = "Chain Lasagna", Ingredients = "[\"Potato\"]",
                StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("Potato", null, null)]), IsReady = true
            });
        for (var i=0; i<15; i++) db.CalendarEvents.Add(new CalendarEvent {
            Id = Guid.NewGuid(), Date = Sunday.AddDays(i), Dishes = SupperDishTestHelpers.SingleDish(i is 0 or 4 ? Selected : Other),
            Status = i == 2 ? CalendarEventStatus.Locked : CalendarEventStatus.Planned,
            VoteCount = i, CandidateIds = [Selected, Other],
        });
        db.CalendarEvents.Add(new CalendarEvent { Date = Sunday.AddDays(2), MealSlot = 1, Dishes = SupperDishTestHelpers.SingleDish(Other), VoteCount = 99 });
        db.WeeklyPlans.Add(new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = new(2026,10,12), Status = WeeklyPlanStatus.Locked, GroceryState = "{}" });
        await db.SaveChangesAsync();
        await scope.ServiceProvider.GetRequiredService<RecipeApi.Services.GroceryRecomputeService>().RecomputeForWeekAsync(new(2026,10,12),default);
        using var shopper = factory.CreateAuthenticatedClient();
        await GroceryTestRows.CheckAsync(shopper,new(2026,10,12),"carrot");
    }

    internal static Task<TestWebApplicationFactory> CreateFactory(NpgsqlConnectionStringBuilder settings) => TestWebApplicationFactory.CreateWithAuthAsync(new DeploymentCalendarIntegrationTests.CalendarClock(), new() {
        ["Calendar:TimeZone"] = "America/Toronto", ["Tests:PostgresConnectionString"] = settings.ConnectionString,
    });
    internal async Task WithDatabase(Func<NpgsqlConnectionStringBuilder, Task> check)
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        var database = $"wfs_tomorrow_{Guid.NewGuid():N}";
        await using var admin = new NpgsqlConnection(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, database);
        try {
            settings.Database = database;
            await using (var connection = new NpgsqlConnection(settings.ConnectionString)) {
                await connection.OpenAsync();
                await PostgresScript.ExecuteAsync(connection, File.ReadAllText(Path.Combine(Root(), "api/database/schema.sql")));
            }
            output.WriteLine($"Disposable database {database}, host {settings.Host}, port {settings.Port}");
            await check(settings);
        } finally { await PostgresScript.DropDatabaseAsync(admin, database); }
    }
    internal static string Root() {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory is not null && !File.Exists(Path.Combine(directory.FullName,"Taskfile.yml"))) directory=directory.Parent;
        return directory?.FullName ?? throw new DirectoryNotFoundException();
    }
}
