using System.Net;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public sealed class HostingSlice4Tests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z"); // Monday 2026-10-05
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    private static async Task<(Recipe Pasta, Recipe Tacos, Recipe Salad, Recipe Salmon, Recipe Lasagna)> SeedRecipesAsync(RecipeDbContext db)
    {
        Recipe Make(string name, string ing, string[] mealTypes) => new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = $"{name} description",
            Ingredients = $"[\"100 g {ing}\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([(ing, "100", "g")], 2),
            IsReady = true,
            IsDiscoverable = true,
            Servings = 2,
            MealTypes = mealTypes,
        };

        var pasta = Make("Pasta", "pasta", ["Supper"]);
        var tacos = Make("Tacos", "beef", ["Supper"]);
        var salad = Make("Caesar Salad", "romaine", ["Sides"]);
        var salmon = Make("Garlic Salmon", "salmon", ["Supper"]);
        var lasagna = Make("Homemade Lasagna", "cheese", ["Supper"]);
        db.Recipes.AddRange(pasta, tacos, salad, salmon, lasagna);
        await db.SaveChangesAsync();
        return (pasta, tacos, salad, salmon, lasagna);
    }

    private static async Task<JsonElement> ReadDataAsync(HttpResponseMessage response)
    {
        var raw = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(raw);
        return doc.RootElement.TryGetProperty("data", out var data)
            ? data.Clone()
            : doc.RootElement.Clone();
    }

    private static async Task<(Guid OccasionId, JsonElement Overview)> CreateOccasionAsync(
        HttpClient hostClient,
        DateOnly date,
        string title = "Grandma's Birthday",
        object[]? guests = null)
    {
        var resp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = date.ToString("yyyy-MM-dd"),
            title,
            guests,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, resp.StatusCode);
        var data = await ReadDataAsync(resp);
        return (data.GetProperty("id").GetGuid(), data);
    }

    private static async Task<string> IssueLinkAsync(HttpClient hostClient, Guid occasionId, Guid participantId)
    {
        var resp = await hostClient.PostAsJsonAsync(
            $"/api/hosting/{occasionId}/participants/{participantId}/link",
            new { mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
        return (await ReadDataAsync(resp)).GetProperty("token").GetString()!;
    }

    [Fact]
    public async Task Tomorrow_JumpsOverNonCookingMysteryAndHostingDays_AndReturnsActualLandingDate()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (pasta, tacos, _, salmon, lasagna) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();

        // Week 0: Mon=Today (Oct 5)
        // Thu Oct 8 (idx 3): Pasta
        // Fri Oct 9 (idx 4): Tacos
        // Sat Oct 10 (idx 5): Chosen Cooked Hosting (Lasagna)
        // Sun Oct 11 (idx 6): Order In (non-cooking)
        // Mon Oct 12 (next week idx 0): Mystery (non-cooking)
        // Tue Oct 13 (next week idx 1): Empty!
        var thu = Today.AddDays(3);
        var fri = Today.AddDays(4);
        var sat = Today.AddDays(5);
        var sun = Today.AddDays(6);
        var monNext = Today.AddDays(7);
        var tueNext = Today.AddDays(8);

        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 3, recipeId = pasta.Id });
        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 4, recipeId = tacos.Id });

        var (hostingId, _) = await CreateOccasionAsync(hostClient, sat, "Grandma's Birthday");
        await hostClient.PostAsJsonAsync($"/api/hosting/{hostingId}/choose", new { recipeId = lasagna.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });
        // Mark the Chosen hosting entry Cooked to verify even Cooked hosting days are skipped as anchored!
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{sat:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{sun:yyyy-MM-dd}/validate", new
        {
            status = 3,
            nonCooking = new { kind = "order_in" },
        })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{monNext:yyyy-MM-dd}/validate", new
        {
            status = 3,
            nonCooking = new { kind = "mystery" },
        })).StatusCode);

        // Move Thu Pasta -> Tomorrow (targets idx 4, Fri)
        var moveResp = await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            weekOffset = 0,
            fromIndex = 3,
            toIndex = 4,
            recipeId = pasta.Id,
            intent = "tomorrow",
        });
        Assert.Equal(HttpStatusCode.OK, moveResp.StatusCode);
        var moveData = await ReadDataAsync(moveResp);
        Assert.True(moveData.GetProperty("moved").GetBoolean());
        Assert.Equal(fri.ToString("yyyy-MM-dd"), moveData.GetProperty("destinationDate").GetString());

        db.ChangeTracker.Clear();
        Assert.Null(await db.CalendarEvents.SingleOrDefaultAsync(e => e.Date == thu && e.MealSlot == 0));
        Assert.Equal(pasta.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == fri && e.MealSlot == 0)).HeadlineRecipeId());
        var hostingEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == sat && e.MealSlot == 0);
        Assert.Equal(lasagna.Id, hostingEntry.HeadlineRecipeId());
        Assert.Equal(CalendarEventStatus.Cooked, hostingEntry.Status);
        Assert.Equal("order_in", (await db.CalendarEvents.SingleAsync(e => e.Date == sun && e.MealSlot == 0)).NonCookingKind);
        Assert.Equal("mystery", (await db.CalendarEvents.SingleAsync(e => e.Date == monNext && e.MealSlot == 0)).NonCookingKind);
        Assert.Equal(tacos.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == tueNext && e.MealSlot == 0)).HeadlineRecipeId());

        // Now test source jumping directly over anchored dates and reporting actual landing date:
        // Mon Oct 5: Salmon, Tue Oct 6: Open Hosting, Wed Oct 7: Order In, Thu Oct 8: empty
        var mon = Today;
        var tue = Today.AddDays(1);
        var wed = Today.AddDays(2);
        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 0, recipeId = salmon.Id });
        await CreateOccasionAsync(hostClient, tue, "Open Hosting");
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{wed:yyyy-MM-dd}/validate", new
        {
            status = 3,
            nonCooking = new { kind = "order_in" },
        })).StatusCode);

        var jumpResp = await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            weekOffset = 0,
            fromIndex = 0,
            toIndex = 1,
            recipeId = salmon.Id,
            intent = "tomorrow",
        });
        Assert.Equal(HttpStatusCode.OK, jumpResp.StatusCode);
        var jumpData = await ReadDataAsync(jumpResp);
        Assert.Equal(thu.ToString("yyyy-MM-dd"), jumpData.GetProperty("destinationDate").GetString());
        db.ChangeTracker.Clear();
        Assert.Equal(salmon.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == thu && e.MealSlot == 0)).HeadlineRecipeId());
    }

    [Fact]
    public async Task QuickMoves_SwapDropTomorrowAndDefer_RejectHostingSourceAndTargetWith409_AndDeferSkipsHosting()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (pasta, tacos, _, salmon, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();

        var mon = Today;             // idx 0: Pasta
        var tue = Today.AddDays(1);  // idx 1: Open hosting
        var wed = Today.AddDays(2);  // idx 2: Chosen hosting (Tacos)
        var nextMon = Today.AddDays(7); // Next week Mon: Open hosting
        var nextTue = Today.AddDays(8); // Next week Tue: Empty

        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 0, recipeId = pasta.Id });
        await CreateOccasionAsync(hostClient, tue, "Open Tue");
        var (chosenWedId, _) = await CreateOccasionAsync(hostClient, wed, "Chosen Wed");
        await hostClient.PostAsJsonAsync($"/api/hosting/{chosenWedId}/choose", new { recipeId = tacos.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });
        await CreateOccasionAsync(hostClient, nextMon, "Next Mon Hosting");

        // Swap: source=Open hosting (409), source=Chosen hosting (409), target=Open hosting (409), target=Chosen hosting (409)
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 1, toIndex = 3, recipeId = pasta.Id, intent = "swap" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 2, toIndex = 3, recipeId = tacos.Id, intent = "swap" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 0, toIndex = 1, recipeId = pasta.Id, intent = "swap" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 0, toIndex = 2, recipeId = pasta.Id, intent = "swap" })).StatusCode);

        // Assign/drop onto Open or Chosen hosting -> 409
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = salmon.Id, requireEmpty = true })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 2, recipeId = salmon.Id, requireEmpty = false })).StatusCode);

        // Tomorrow from Open or Chosen hosting -> 409
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 1, toIndex = 2, recipeId = pasta.Id, intent = "tomorrow" })).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 2, toIndex = 3, recipeId = tacos.Id, intent = "tomorrow" })).StatusCode);

        // Defer from Chosen hosting -> 409
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, fromIndex = 2, recipeId = tacos.Id, intent = "defer" })).StatusCode);

        // Defer Pasta on Mon skips Next Mon Hosting and lands on Next Tue!
        var deferResp = await hostClient.PostAsJsonAsync($"/api/schedule/move?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            weekOffset = 0,
            fromIndex = 0,
            recipeId = pasta.Id,
            intent = "defer",
        });
        Assert.Equal(HttpStatusCode.OK, deferResp.StatusCode);
        var deferData = await ReadDataAsync(deferResp);
        Assert.Equal(nextTue.ToString("yyyy-MM-dd"), deferData.GetProperty("destinationDate").GetString());
        db.ChangeTracker.Clear();
        Assert.Equal(pasta.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextTue && e.MealSlot == 0)).HeadlineRecipeId());
        Assert.Empty((await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextMon && e.MealSlot == 0)).Dishes);
    }

    [Fact]
    public async Task MoveHostingDate_FreeDate_AndValidation_AndIssuedForDate_AndPortionsAndSse()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (pasta, tacos, salad, _, _) = await SeedRecipesAsync(db);

        var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        db.FamilyMembers.Add(sam);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();
        using var guestClient = factory.CreateClient();

        var sat = Today.AddDays(5);      // Oct 10
        var nextThu = Today.AddDays(10); // Oct 15
        var nextFri = Today.AddDays(11); // Oct 16

        // Create occasion with 2 guests (Alex + Sam + Grandma + Grandpa = 4 headcount)
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            sat,
            "Grandma's Birthday",
            guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = pasta.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = tacos.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();

        // Share/open ONLY Grandma's link before moving; Grandpa's link is NOT shared/opened yet
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var grandmaViewBefore = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.False(grandmaViewBefore.GetProperty("occasion").GetProperty("dateChanged").GetBoolean());

        // Validation: past date -> 400, same date -> 400
        Assert.Equal(HttpStatusCode.BadRequest, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
        {
            date = Today.AddDays(-1).ToString("yyyy-MM-dd"),
            mutationId = Guid.NewGuid(),
        })).StatusCode);
        Assert.Equal(HttpStatusCode.BadRequest, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
        {
            date = sat.ToString("yyyy-MM-dd"),
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Other occasion on nextFri -> 409 TARGET_DATE_HAS_OCCASION
        var (otherId, _) = await CreateOccasionAsync(hostClient, nextFri, "Other Occasion");
        var otherErrResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
        {
            date = nextFri.ToString("yyyy-MM-dd"),
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, otherErrResp.StatusCode);
        var otherErr = JsonDocument.Parse(await otherErrResp.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("TARGET_DATE_HAS_OCCASION", otherErr.GetProperty("code").GetString());
        Assert.Equal(otherId, otherErr.GetProperty("occasionId").GetGuid());

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        var connId = sseManager.AddConnection(sseCtx.Response);
        var votingSession = factory.Services.GetRequiredService<VotingSession>();
        var sessionBefore = await votingSession.ReadAsync();
        var revBefore = await ScheduleRevisionClock.ReadAsync(db);

        try
        {
            // Move Open occasion from sat (week 0) to nextThu (week 1), free date
            var moveMut = Guid.NewGuid();
            var moveResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
            {
                date = nextThu.ToString("yyyy-MM-dd"),
                mutationId = moveMut,
            });
            Assert.Equal(HttpStatusCode.OK, moveResp.StatusCode);
            var moveResult = await ReadDataAsync(moveResp);
            Assert.Equal(nextThu.ToString("yyyy-MM-dd"), moveResult.GetProperty("overview").GetProperty("supperDate").GetString());
            Assert.Equal(4, moveResult.GetProperty("overview").GetProperty("portions").GetInt32());
            Assert.Equal(JsonValueKind.Null, moveResult.GetProperty("displacedDestinationDate").ValueKind);

            // Replay same mutationId -> identical result
            var replayResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
            {
                date = nextThu.ToString("yyyy-MM-dd"),
                mutationId = moveMut,
            });
            Assert.Equal(HttpStatusCode.OK, replayResp.StatusCode);

            // Check SSE: hosting_updated + week_updated (for both weeks) without VotingBoundary
            var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
            Assert.Contains("event: hosting_updated", sseText);
            Assert.Contains("event: week_updated", sseText);
            Assert.DoesNotContain("event: voting_session_updated", sseText);
            var sessionAfter = await votingSession.ReadAsync();
            Assert.Equal(sessionBefore.Revision + 1, sessionAfter.Revision);
            db.ChangeTracker.Clear();
            Assert.True(await ScheduleRevisionClock.ReadAsync(db) > revBefore);

            // Check portions moved: sat override cleared & editable, nextThu has 4 & read-only
            var week0Servings = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var satServing = week0Servings.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == sat.ToString("yyyy-MM-dd"));
            Assert.Equal(2, satServing.GetProperty("servings").GetInt32());
            Assert.True(satServing.GetProperty("editable").GetBoolean());

            var week1Servings = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=1&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var nextThuServing = week1Servings.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == nextThu.ToString("yyyy-MM-dd"));
            Assert.Equal(4, nextThuServing.GetProperty("servings").GetInt32());
            Assert.False(nextThuServing.GetProperty("editable").GetBoolean());

            // Check guest dateChanged: Grandma (issued for sat) sees dateChanged = true; Grandpa (not issued before move) sees dateChanged = false!
            var grandmaViewAfter = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
            Assert.True(grandmaViewAfter.GetProperty("occasion").GetProperty("dateChanged").GetBoolean());
            Assert.Equal(nextThu.ToString("yyyy-MM-dd"), grandmaViewAfter.GetProperty("occasion").GetProperty("supperDate").GetString());

            var grandpaToken = await IssueLinkAsync(hostClient, occasionId, grandpaPid);
            var grandpaView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandpaToken}"));
            Assert.False(grandpaView.GetProperty("occasion").GetProperty("dateChanged").GetBoolean());

            // Expiry follows new date: advance clock past sat (old date) -> still active; advance past nextThu -> expired supperPassed
            clock.UtcNow = FixedUtc.AddDays(6); // Oct 11 (after old sat Oct 10)
            var stillActiveView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
            Assert.Equal("voting", stillActiveView.GetProperty("state").GetString());

            // Also choose winner + add side, then move Chosen hosting to nextTue (Oct 13) and verify dishes + MenuReveal move!
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new { recipeId = pasta.Id, expectedStatus = "open", mutationId = Guid.NewGuid() })).StatusCode);
            var schedWeek1 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=1&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var occId = schedWeek1.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == nextThu.ToString("yyyy-MM-dd")).GetProperty("occurrenceId").GetGuid();
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{nextThu:yyyy-MM-dd}/dishes/{salad.Id}", new { occurrenceId = occId })).StatusCode);

            var nextTue = Today.AddDays(8);
            Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date", new
            {
                date = nextTue.ToString("yyyy-MM-dd"),
                mutationId = Guid.NewGuid(),
            })).StatusCode);

            var schedAfterChosenMove = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=1&referenceWeekStartDate={Today:yyyy-MM-dd}"));
            var oldThuPlan = schedAfterChosenMove.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == nextThu.ToString("yyyy-MM-dd")).GetProperty("plan");
            Assert.Equal("empty", oldThuPlan.GetProperty("kind").GetString());
            var newTuePlan = schedAfterChosenMove.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == nextTue.ToString("yyyy-MM-dd")).GetProperty("plan");
            Assert.Equal("hosting", newTuePlan.GetProperty("kind").GetString());
            Assert.Equal("chosen", newTuePlan.GetProperty("status").GetString());
            Assert.Equal(2, newTuePlan.GetProperty("dishes").GetArrayLength());

            clock.UtcNow = FixedUtc.AddDays(9); // Oct 14 (after nextTue Oct 13)
            var expiredView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
            Assert.Equal("expired", expiredView.GetProperty("state").GetString());
            Assert.Equal("supperPassed", expiredView.GetProperty("expiredReason").GetString());
        }
        finally
        {
            sseManager.RemoveConnection(connId);
        }
    }

    [Fact]
    public async Task MoveHostingDate_OntoOccupiedDates_HandlesMissingStaleTomorrowNextWeekAndDropAtomically()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (pasta, tacos, salad, salmon, lasagna) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();

        var tue = Today.AddDays(1); // Oct 6: multi-dish (Tacos + Salad)
        var wed = Today.AddDays(2); // Oct 7: Order In
        var thu = Today.AddDays(3); // Oct 8: Cooked Lasagna
        var fri = Today.AddDays(4); // Oct 9: Salmon
        var sat = Today.AddDays(5); // Oct 10: Hosting starts here

        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 1, recipeId = tacos.Id });
        var sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueDay = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd"));
        var tueOccId = tueDay.GetProperty("occurrenceId").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{tue:yyyy-MM-dd}/dishes/{salad.Id}", new { occurrenceId = tueOccId })).StatusCode);

        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{wed:yyyy-MM-dd}/validate", new { status = 3, nonCooking = new { kind = "order_in" } })).StatusCode);
        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 3, recipeId = lasagna.Id });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{thu:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);
        await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 4, recipeId = salmon.Id });

        var (occasionId, _) = await CreateOccasionAsync(hostClient, sat, "Birthday");

        // 1. Omitted displaced onto occupied Fri -> 409 TARGET_DATE_OCCUPIED
        var omittedResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = fri.ToString("yyyy-MM-dd"),
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, omittedResp.StatusCode);
        Assert.Equal("TARGET_DATE_OCCUPIED", JsonDocument.Parse(await omittedResp.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());

        // 2. Stale expectedPlanToken -> 409 TARGET_DATE_OCCUPIED
        var staleResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = fri.ToString("yyyy-MM-dd"),
            displaced = new { action = "tomorrow", expectedPlanToken = "v1." + new string('A', 43) },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);
        Assert.Equal("TARGET_DATE_OCCUPIED", JsonDocument.Parse(await staleResp.Content.ReadAsStringAsync()).RootElement.GetProperty("code").GetString());

        // 3. Move Hosting from Sat -> Fri with displaced Salmon action = tomorrow!
        //    Since Hosting vacates Sat, Salmon lands on Sat!
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var friToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == fri.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var tomorrowMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = fri.ToString("yyyy-MM-dd"),
            displaced = new { action = "tomorrow", expectedPlanToken = friToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, tomorrowMove.StatusCode);
        var tomorrowResult = await ReadDataAsync(tomorrowMove);
        Assert.Equal(sat.ToString("yyyy-MM-dd"), tomorrowResult.GetProperty("displacedDestinationDate").GetString());
        db.ChangeTracker.Clear();
        Assert.Equal(salmon.Id, (await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == sat && e.MealSlot == 0)).HeadlineRecipeId());

        // 4. Move Hosting from Fri -> Tue (multi-dish Tacos + Salad) with displaced action = next_week!
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var tueToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == tue.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var nextWeekMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = tue.ToString("yyyy-MM-dd"),
            displaced = new { action = "next_week", expectedPlanToken = tueToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, nextWeekMove.StatusCode);
        var nextWeekResult = await ReadDataAsync(nextWeekMove);
        var nextMon = Today.AddDays(7);
        Assert.Equal(nextMon.ToString("yyyy-MM-dd"), nextWeekResult.GetProperty("displacedDestinationDate").GetString());
        db.ChangeTracker.Clear();
        var deferredEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextMon && e.MealSlot == 0);
        Assert.Equal(2, deferredEntry.Dishes.Count);
        Assert.Equal(tacos.Id, deferredEntry.HeadlineRecipeId());

        // 5. Move Hosting from Tue -> Thu (Cooked Lasagna) with displaced action = drop -> recalculates LastCookedDate to null!
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var thuToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thu.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var dropCookedMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = thu.ToString("yyyy-MM-dd"),
            displaced = new { action = "drop", expectedPlanToken = thuToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, dropCookedMove.StatusCode);
        var dropResult = await ReadDataAsync(dropCookedMove);
        Assert.Equal(JsonValueKind.Null, dropResult.GetProperty("displacedDestinationDate").ValueKind);
        db.ChangeTracker.Clear();
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == lasagna.Id)).LastCookedDate);

        // 6. Move Hosting from Thu -> Wed (Order In non-cooking) with displaced action = drop -> succeeds!
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var wedToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == wed.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var dropNonCookingMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = wed.ToString("yyyy-MM-dd"),
            displaced = new { action = "drop", expectedPlanToken = wedToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, dropNonCookingMove.StatusCode);
        db.ChangeTracker.Clear();
        Assert.Equal(wed, (await db.HostingOccasions.SingleAsync(h => h.Id == occasionId)).SupperDate);

        // 7. next_week with cookedDisposition: "preserve" vs "reset", and displaced tomorrow blocked by Cooked (409 without mutating)
        var satCooked = Today.AddDays(5); // Oct 10 (currently has Salmon from step 3)
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{satCooked:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var satToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == satCooked.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();

        // Displaced tomorrow on Cooked -> 409 without mutating
        var blockedDisplacedTomorrow = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = satCooked.ToString("yyyy-MM-dd"),
            displaced = new { action = "tomorrow", expectedPlanToken = satToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, blockedDisplacedTomorrow.StatusCode);
        db.ChangeTracker.Clear();
        Assert.Equal(wed, (await db.HostingOccasions.SingleAsync(h => h.Id == occasionId)).SupperDate);

        // Displaced next_week with cookedDisposition: "preserve" -> moves Cooked Salmon to next week Tue (nextMon already has Tacos+Salad) and keeps Cooked + LastCookedDate!
        var preserveMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = satCooked.ToString("yyyy-MM-dd"),
            displaced = new { action = "next_week", cookedDisposition = "preserve", expectedPlanToken = satToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, preserveMove.StatusCode);
        var nextTue = Today.AddDays(8);
        Assert.Equal(nextTue.ToString("yyyy-MM-dd"), (await ReadDataAsync(preserveMove)).GetProperty("displacedDestinationDate").GetString());
        db.ChangeTracker.Clear();
        var preservedEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextTue && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Cooked, preservedEntry.Status);
        Assert.NotNull((await db.Recipes.SingleAsync(r => r.Id == salmon.Id)).LastCookedDate);

        // Displaced next_week with cookedDisposition: "reset" -> moves Cooked entry to nextWed and resets Cooked -> Planned + recalculates LastCookedDate!
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={Today:yyyy-MM-dd}", new { weekOffset = 0, dayIndex = 0, recipeId = pasta.Id })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{Today:yyyy-MM-dd}/validate", new { status = 2 })).StatusCode);
        sched0 = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var monToken = sched0.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == Today.ToString("yyyy-MM-dd")).GetProperty("removalToken").GetString();
        var resetMove = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = Today.ToString("yyyy-MM-dd"),
            displaced = new { action = "next_week", cookedDisposition = "reset", expectedPlanToken = monToken },
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, resetMove.StatusCode);
        var nextWed = Today.AddDays(9);
        Assert.Equal(nextWed.ToString("yyyy-MM-dd"), (await ReadDataAsync(resetMove)).GetProperty("displacedDestinationDate").GetString());
        db.ChangeTracker.Clear();
        var resetEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == nextWed && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Planned, resetEntry.Status);
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == pasta.Id)).LastCookedDate);
    }

    [Fact]
    public async Task MoveHostingDate_SourceHasPreparedOrCookedDishes_ResetsOrPreservesAndRecalculatesLastCookedDate()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (_, _, pasta, salad, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var thu = Today.AddDays(3);
        var fri = Today.AddDays(4);
        var sat = Today.AddDays(5);

        var createResp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = thu.ToString("yyyy-MM-dd"),
            title = "Prepared Hosting Move",
            mutationId = Guid.NewGuid(),
        });
        var occasionId = (await ReadDataAsync(createResp)).GetProperty("id").GetGuid();
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = pasta.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = salad.Id, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = pasta.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var sched = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var occEntryId = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thu.ToString("yyyy-MM-dd")).GetProperty("occurrenceId").GetGuid();

        // Add Salad as a side dish and mark Salad prepared ahead
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{thu:yyyy-MM-dd}/dishes/{salad.Id}", new { occurrenceId = occEntryId })).StatusCode);
        using (var prepScope = factory.Services.CreateScope())
        {
            var prepDb = prepScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var saladDish = await prepDb.SupperDishes.SingleAsync(d => d.OccurrenceId == occEntryId && d.RecipeId == salad.Id);
            saladDish.PreparedOn = Today;
            saladDish.PreparedAtUtc = FixedUtc;
            var saladRecipe = await prepDb.Recipes.SingleAsync(r => r.Id == salad.Id);
            saladRecipe.LastCookedDate = FixedUtc;
            await prepDb.SaveChangesAsync();
        }

        // 1. Move with cookedDisposition = "preserve" keeps Salad prepared and LastCookedDate intact
        var preserveResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = fri.ToString("yyyy-MM-dd"),
            cookedDisposition = "preserve",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, preserveResp.StatusCode);

        db.ChangeTracker.Clear();
        var friEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == fri && e.MealSlot == 0);
        Assert.NotNull(friEntry.Dishes.Single(d => d.RecipeId == salad.Id).PreparedAtUtc);
        Assert.NotNull((await db.Recipes.SingleAsync(r => r.Id == salad.Id)).LastCookedDate);

        // 2. Move with cookedDisposition = "reset" clears dish preparation and recalculates LastCookedDate to null
        var resetResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/date?referenceWeekStartDate={Today:yyyy-MM-dd}", new
        {
            date = sat.ToString("yyyy-MM-dd"),
            cookedDisposition = "reset",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, resetResp.StatusCode);

        db.ChangeTracker.Clear();
        var satEntry = await db.CalendarEvents.Include(e => e.Dishes).SingleAsync(e => e.Date == sat && e.MealSlot == 0);
        Assert.Equal(CalendarEventStatus.Planned, satEntry.Status);
        Assert.All(satEntry.Dishes, d =>
        {
            Assert.Null(d.PreparedOn);
            Assert.Null(d.PreparedAtUtc);
        });
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == salad.Id)).LastCookedDate);
    }
}
