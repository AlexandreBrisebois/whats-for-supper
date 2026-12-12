using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class VotingSessionPostgresTests(Xunit.Abstractions.ITestOutputHelper output) : IAsyncLifetime, IDisposable
{
    private readonly string database = $"wfs_voting_test_{Guid.NewGuid():N}";
    private NpgsqlConnection admin = null!;
    private string connection = null!;
    private RecipeDbContext db = null!;

    public async Task InitializeAsync()
    {
        var settings = new NpgsqlConnectionStringBuilder(Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION")) { Pooling = false };
        admin = new(settings.ConnectionString);
        await admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(admin, database);
        settings.Database = database;
        connection = settings.ConnectionString;
        db = new(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(connection).Options);
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql"))) root = root.Parent;
        await using var schemaConnection = new NpgsqlConnection(connection);
        await schemaConnection.OpenAsync();
        await PostgresScript.ExecuteAsync(schemaConnection, await File.ReadAllTextAsync(Path.Combine(root!.FullName, "database", "schema.sql")));
    }

    public async Task DisposeAsync()
    {
        if (db is not null) await db.DisposeAsync();
        if (admin is null) return;
        if (admin.State == System.Data.ConnectionState.Open)
            await PostgresScript.DropDatabaseAsync(admin, database);
        await admin.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (!disposing) return;
        db?.Dispose();
        admin?.Dispose();
    }

    [PostgresFact]
    public async Task ThreeMatchesForNextWeek_ConvergeForBothSubscribers_WithoutAssignmentsOrHistory()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync(new TestClock(),
            new() { ["Tests:PostgresConnectionString"] = connection });
        using var client = app.CreateAuthenticatedClient();
        var members = Enumerable.Range(1, 3).Select(i => new FamilyMember { Id = Guid.NewGuid(), Name = $"Member {i}" }).ToArray();
        db.FamilyMembers.AddRange(members);
        var recipes = Enumerable.Range(1, 4).Select(i => new Recipe
        {
            Id = Guid.NewGuid(), Name = $"Supper {i}", MealTypes = ["Supper"], IsReady = true, IsDiscoverable = true
        }).ToArray();
        db.Recipes.AddRange(recipes);
        var monday = new DateOnly(2026, 10, 19);
        var otherPlans = Enumerable.Range(0, 4).Select(i => new CalendarEvent
        {
            Id = Guid.NewGuid(), Date = monday.AddDays(i), Status = CalendarEventStatus.Skipped,
            NonCookingKind = "eating_out", NonCookingLabel = $"Other plan {i}"
        }).ToArray();
        db.CalendarEvents.AddRange(otherPlans);
        await db.SaveChangesAsync();
        Assert.Equal(4, await db.FamilyMembers.CountAsync());

        var manager = app.Services.GetRequiredService<SseConnectionManager>();
        using var firstBody = new MemoryStream();
        using var secondBody = new MemoryStream();
        var firstContext = new DefaultHttpContext();
        var secondContext = new DefaultHttpContext();
        firstContext.Response.Body = firstBody;
        secondContext.Response.Body = secondBody;
        var firstConnection = manager.AddConnection(firstContext.Response);
        var secondConnection = manager.AddConnection(secondContext.Response);
        try
        {
            using (var openResponse = await client.PostAsync("/api/schedule/voting/open?weekOffset=1", null))
                openResponse.EnsureSuccessStatusCode();
            foreach (var recipe in recipes.Take(3))
            {
                // Four household members still require the existing strict majority of three.
                foreach (var member in members)
                {
                    client.DefaultRequestHeaders.Remove("X-Family-Member-Id");
                    client.DefaultRequestHeaders.Add("X-Family-Member-Id", member.Id.ToString());
                    using var voteResponse = await client.PostAsJsonAsync($"/api/discovery/{recipe.Id}/vote", new { vote = 1 });
                    voteResponse.EnsureSuccessStatusCode();
                }
            }

            using var response = await client.GetAsync("/api/discovery/session");
            response.EnsureSuccessStatusCode();
            using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
            var session = json.RootElement.GetProperty("data");
            Assert.Equal("converged", session.GetProperty("phase").GetString());
            Assert.Equal("2026-10-19", session.GetProperty("weekStartDate").GetString());
            Assert.Equal(3, session.GetProperty("requiredSlots").GetInt32());
            Assert.Equal(3, session.GetProperty("coveredSlots").GetInt32());
            Assert.Equal(3, session.GetProperty("candidateCount").GetInt32());
            Assert.Equal(3, session.GetProperty("smartDefaults").GetProperty("preSelectedRecipes").GetArrayLength());
            AssertConvergedFrame(firstBody, session);
            AssertConvergedFrame(secondBody, session);

            db.ChangeTracker.Clear();
            var persistedPlans = await db.CalendarEvents.Include(e => e.Dishes).OrderBy(e => e.Date).ToListAsync();
            Assert.Equal(otherPlans.Select(e => e.Id), persistedPlans.Select(e => e.Id));
            Assert.All(persistedPlans, e => { Assert.Empty(e.Dishes); Assert.Equal(CalendarEventStatus.Skipped, e.Status); Assert.Equal("eating_out", e.NonCookingKind); });
            Assert.Empty(await db.WeeklyHouseholdInterests.ToListAsync());
            Assert.Equal(9, await db.RecipeVotes.CountAsync());
            Assert.Equal(WeeklyPlanStatus.VotingOpen, (await db.WeeklyPlans.SingleAsync()).Status);
        }
        finally
        {
            manager.RemoveConnection(firstConnection);
            manager.RemoveConnection(secondConnection);
        }
    }

    private static void AssertConvergedFrame(MemoryStream body, JsonElement session)
    {
        var frames = Encoding.UTF8.GetString(body.ToArray()).Split("\n\n", StringSplitOptions.RemoveEmptyEntries);
        var frame = frames.Last(f => f.StartsWith("event: voting_session_updated\n", StringComparison.Ordinal));
        using var json = JsonDocument.Parse(frame.Split('\n').Single(line => line.StartsWith("data: ", StringComparison.Ordinal))[6..]);
        var published = json.RootElement.GetProperty("session");
        Assert.Equal("converged", published.GetProperty("phase").GetString());
        Assert.Equal(session.GetProperty("roundId").GetGuid(), published.GetProperty("roundId").GetGuid());
        Assert.Equal(session.GetProperty("weekStartDate").GetString(), published.GetProperty("weekStartDate").GetString());
        Assert.Equal(3, published.GetProperty("coveredSlots").GetInt32());
    }

    [PostgresFact]
    public async Task LateUnanimityAndWithdrawal_RecalculateButLatch_AndRestartRehydratesCoverage()
    {
        await using var app = await Host();
        using var client = app.CreateAuthenticatedClient();
        var (members, recipes) = await Seed(app.DefaultFamilyMemberId);
        await Open(client);
        foreach (var recipe in recipes.Take(3))
        {
            await Vote(client, members[0], recipe.Id);
            await Vote(client, members[1], recipe.Id);
        }
        var converged = await Session(client);
        Assert.Equal("converged", converged.GetProperty("phase").GetString());
        var last = converged.GetProperty("smartDefaults").GetProperty("preSelectedRecipes")[2].GetProperty("recipeId").GetGuid();
        await Vote(client, members[2], last);
        var unanimous = await Session(client);
        Assert.Equal(last, unanimous.GetProperty("smartDefaults").GetProperty("preSelectedRecipes")[0].GetProperty("recipeId").GetGuid());
        var withdrawn = recipes.First(r => r.Id != last);
        await Vote(client, members[1], withdrawn.Id, (int)VoteType.Dislike);
        var latched = await Session(client);
        Assert.Equal("converged", latched.GetProperty("phase").GetString());
        Assert.Equal(2, latched.GetProperty("coveredSlots").GetInt32());

        // Recreate only the host-local singleton; the HTTP test factory always seeds a new member.
        // Keeping its scoped database provider preserves the household while discarding the latch.
        using var restarted = new VotingSession(app.Services.GetRequiredService<IServiceScopeFactory>(), NullLogger<VotingSession>.Instance);
        var recovered = await restarted.ReadAsync();
        Assert.Equal("collecting", recovered.Phase);
        Assert.Equal(latched.GetProperty("roundId").GetGuid(), recovered.RoundId);
        Assert.NotEqual(latched.GetProperty("incarnationId").GetGuid(), recovered.IncarnationId);
        await Vote(client, members[1], withdrawn.Id);
        Assert.Equal("converged", (await restarted.ReadAsync()).Phase);
        using var sufficientRestart = new VotingSession(app.Services.GetRequiredService<IServiceScopeFactory>(), NullLogger<VotingSession>.Instance);
        Assert.Equal("converged", (await sufficientRestart.ReadAsync()).Phase);
        Assert.Equal(4, await db.CalendarEvents.CountAsync());
        Assert.Empty(await db.WeeklyHouseholdInterests.ToListAsync());
    }

    [PostgresFact]
    public async Task ConcurrentFinalVotesAndOtherPlan_KeepUniqueSuggestionsInsideRemainingDates()
    {
        await using var app = await Host();
        using var client = app.CreateAuthenticatedClient();
        var (members, recipes) = await Seed(app.DefaultFamilyMemberId, otherCount: 3);
        await Open(client);
        foreach (var recipe in recipes) await Vote(client, members[0], recipe.Id);
        using var planClient = app.CreateAuthenticatedClient();
        var writes = recipes.Select(async recipe =>
        {
            using var voter = app.CreateAuthenticatedClient();
            await Vote(voter, members[1], recipe.Id);
        }).Append(AddOther(planClient, "2026-10-22"));
        await Task.WhenAll(writes);
        var session = await Session(client);
        Assert.Equal("converged", session.GetProperty("phase").GetString());
        Assert.Equal(3, session.GetProperty("requiredSlots").GetInt32());
        Assert.Equal(4, session.GetProperty("candidateCount").GetInt32());
        var suggestions = session.GetProperty("smartDefaults").GetProperty("preSelectedRecipes").EnumerateArray().ToArray();
        Assert.Equal(3, suggestions.Length);
        Assert.Equal(3, suggestions.Select(s => s.GetProperty("recipeId").GetGuid()).Distinct().Count());
        Assert.Equal(new[] { 4, 5, 6 }, suggestions.Select(s => s.GetProperty("dayIndex").GetInt32()));
        db.ChangeTracker.Clear();
        Assert.Equal(4, await db.CalendarEvents.CountAsync());
        Assert.All(await db.CalendarEvents.Include(e => e.Dishes).ToListAsync(), e => Assert.Empty(e.Dishes));
        Assert.Equal(8, await db.RecipeVotes.CountAsync());
        Assert.Empty(await db.WeeklyHouseholdInterests.ToListAsync());
    }

    [PostgresFact]
    public async Task GuardedPromotionConflict_PreservesSuccessfulAssignmentAndOther_ThenCloseReplayKeepsEarlyVotes()
    {
        await using var app = await Host();
        using var client = app.CreateAuthenticatedClient();
        var (members, recipes) = await Seed(app.DefaultFamilyMemberId);
        await Open(client);
        foreach (var recipe in recipes.Take(3))
        {
            await Vote(client, members[0], recipe.Id);
            await Vote(client, members[1], recipe.Id);
        }
        var session = await Session(client);
        var round = session.GetProperty("roundId").GetGuid();
        var suggestions = session.GetProperty("smartDefaults").GetProperty("preSelectedRecipes").EnumerateArray().ToArray();
        var first = suggestions[0];
        using (var assignResponse = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-12", new
        {
            weekOffset = 1, dayIndex = first.GetProperty("dayIndex").GetInt32(),
            recipeId = first.GetProperty("recipeId").GetGuid(), requireEmpty = true
        })) assignResponse.EnsureSuccessStatusCode();
        var blocked = suggestions[1];
        var blockedDate = new DateOnly(2026, 10, 19).AddDays(blocked.GetProperty("dayIndex").GetInt32());
        await AddOther(client, blockedDate.ToString("yyyy-MM-dd"));
        using var conflict = await client.PostAsJsonAsync("/api/schedule/assign?referenceWeekStartDate=2026-10-12", new
        {
            weekOffset = 1, dayIndex = blocked.GetProperty("dayIndex").GetInt32(),
            recipeId = blocked.GetProperty("recipeId").GetGuid(), requireEmpty = true
        });
        Assert.Equal(HttpStatusCode.Conflict, conflict.StatusCode);
        db.ChangeTracker.Clear();
        Assert.Equal(first.GetProperty("recipeId").GetGuid(), (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == new DateOnly(2026, 10, 23))).HeadlineRecipeId());
        Assert.Empty((await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == blockedDate)).Dishes);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, (await db.WeeklyPlans.SingleAsync()).Status);
        Assert.Empty(await db.WeeklyHouseholdInterests.ToListAsync());

        var close = $"/api/schedule/lock?weekOffset=1&referenceWeekStartDate=2026-10-12&votingRoundId={round}";
        using (var closeResponse = await client.PostAsync(close, null)) closeResponse.EnsureSuccessStatusCode();
        await Vote(client, members[0], recipes[3].Id);
        // Replaying a lost response cannot clear this next-round early vote or recapture history.
        using (var replayResponse = await client.PostAsync(close, null)) replayResponse.EnsureSuccessStatusCode();
        Assert.Equal(1, await db.RecipeVotes.CountAsync());
        Assert.Equal(3, await db.WeeklyHouseholdInterests.CountAsync());
        Assert.Equal("unowned", (await Session(client)).GetProperty("phase").GetString());
        await Open(client);
        var reopened = await Session(client);
        Assert.NotEqual(round, reopened.GetProperty("roundId").GetGuid());
        Assert.Equal("collecting", reopened.GetProperty("phase").GetString());
        Assert.Equal(1, reopened.GetProperty("requiredSlots").GetInt32());
        await Vote(client, members[1], recipes[3].Id);
        Assert.Equal("converged", (await Session(client)).GetProperty("phase").GetString());
        Assert.Equal(3, await db.WeeklyHouseholdInterests.CountAsync());
        await Vote(client, members[0], blocked.GetProperty("recipeId").GetGuid(), (int)VoteType.Dislike);
        var secondRound = reopened.GetProperty("roundId").GetGuid();
        using (var lockResponse = await client.PostAsync($"/api/schedule/lock?weekOffset=1&referenceWeekStartDate=2026-10-12&votingRoundId={secondRound}", null))
            lockResponse.EnsureSuccessStatusCode();
        db.ChangeTracker.Clear();
        Assert.False(await db.WeeklyHouseholdInterests.AnyAsync(h => h.RecipeId == blocked.GetProperty("recipeId").GetGuid()));
        var untouched = await db.WeeklyHouseholdInterests.SingleAsync(h => h.RecipeId == suggestions[2].GetProperty("recipeId").GetGuid());
        Assert.Equal(round, untouched.CloseId);
        Assert.Equal(2, untouched.PositiveCount);
        var latest = await db.WeeklyHouseholdInterests.SingleAsync(h => h.RecipeId == recipes[3].Id);
        Assert.Equal(secondRound, latest.CloseId);
        Assert.Equal(2, latest.PositiveCount);
        Assert.Equal(3, await db.WeeklyHouseholdInterests.CountAsync());
    }

    private Task<TestWebApplicationFactory> Host() => TestWebApplicationFactory.CreateWithAuthAsync(new TestClock(),
        new() { ["Tests:PostgresConnectionString"] = connection });

    [PostgresFact]
    public async Task ConcurrentGuardedPromotions_ForDistinctEmptyDates_PreserveSuccessAndReturnBoundedConflicts()
    {
        await using var app = await Host();
        using var client = app.CreateAuthenticatedClient();
        var (_, recipes) = await Seed(app.DefaultFamilyMemberId);
        await Open(client);
        var writes = recipes.Take(3).Select(async (recipe, index) =>
        {
            using var scope = app.Services.CreateScope();
            try
            {
                await scope.ServiceProvider.GetRequiredService<ScheduleAssignmentService>().AssignRecipeAsync(
                    new(1, index + 4, recipe.Id, true), referenceWeekStartDate: new DateOnly(2026, 10, 12));
                return true;
            }
            catch (AssignmentConflictException) { return false; }
        });
        bool[] outcomes;
        try { outcomes = await Task.WhenAll(writes); }
        catch (Exception error) { output.WriteLine(error.ToString()); throw; }
        Assert.Contains(true, outcomes);
        Assert.Equal(outcomes.Count(success => success), await db.CalendarEvents.CountAsync(e => e.Dishes.Any()));
        Assert.Equal(4, await db.CalendarEvents.CountAsync(e => e.NonCookingKind != null));
        db.ChangeTracker.Clear();
        var meals = await db.CalendarEvents.Include(e => e.Dishes).Where(e => e.Dishes.Any()).ToListAsync();
        Assert.All(meals, meal => Assert.Equal(recipes[meal.Date.DayNumber - new DateOnly(2026, 10, 23).DayNumber].Id, meal.HeadlineRecipeId()));
    }

    private async Task<(Guid[] Members, Recipe[] Recipes)> Seed(Guid firstMember, int otherCount = 4)
    {
        var members = Enumerable.Range(1, 2).Select(i => new FamilyMember { Id = Guid.NewGuid(), Name = $"Member {i}" }).ToArray();
        db.FamilyMembers.AddRange(members);
        var recipes = Enumerable.Range(1, 4).Select(i => new Recipe
        {
            Id = Guid.Parse($"78000000-0000-0000-0000-{i:000000000000}"), Name = $"Live supper {i}",
            MealTypes = ["Supper"], IsReady = true, IsDiscoverable = true
        }).ToArray();
        db.Recipes.AddRange(recipes);
        for (var i = 0; i < otherCount; i++)
            db.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = new DateOnly(2026, 10, 19).AddDays(i), Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" });
        await db.SaveChangesAsync();
        return ([firstMember, .. members.Select(m => m.Id)], recipes);
    }

    private static async Task Open(HttpClient client)
    {
        using var response = await client.PostAsync("/api/schedule/voting/open?weekOffset=1", null);
        response.EnsureSuccessStatusCode();
    }

    private static async Task Vote(HttpClient client, Guid member, Guid recipe, int vote = 1)
    {
        client.DefaultRequestHeaders.Remove("X-Family-Member-Id");
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", member.ToString());
        using var response = await client.PostAsJsonAsync($"/api/discovery/{recipe}/vote", new { vote });
        response.EnsureSuccessStatusCode();
    }

    private static async Task AddOther(HttpClient client, string date)
    {
        using var response = await client.PostAsJsonAsync($"/api/schedule/day/{date}/validate", new
        {
            status = 3, nonCooking = new { kind = "eating_out", label = "Family outing" }
        });
        response.EnsureSuccessStatusCode();
    }

    private static async Task<JsonElement> Session(HttpClient client)
    {
        using var json = JsonDocument.Parse(await client.GetStringAsync("/api/discovery/session"));
        return json.RootElement.GetProperty("data").Clone();
    }

    private sealed class TestClock : IClock
    {
        public DateTimeOffset UtcNow => new(2026, 10, 12, 12, 0, 0, TimeSpan.Zero);
    }
}
