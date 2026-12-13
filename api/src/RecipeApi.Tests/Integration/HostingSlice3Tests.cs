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

[Collection("ElevatedActionsPin")]
public sealed class HostingSlice3Tests : IDisposable
{
    private const string ValidPin = "slice3-purge-pin";
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z"); // Monday 2026-10-05
    private static readonly DateOnly Today = new(2026, 10, 5);
    private readonly string? _initialPin;

    public HostingSlice3Tests()
    {
        _initialPin = Environment.GetEnvironmentVariable("ELEVATED_ACTIONS_PIN");
        Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", ValidPin);
    }

    public void Dispose()
    {
        Environment.SetEnvironmentVariable("ELEVATED_ACTIONS_PIN", _initialPin);
    }

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    private static async Task<(Recipe Lasagna, Recipe Chicken, Recipe Tart, Recipe Caesar, Recipe Salmon)> SeedRecipesAsync(RecipeDbContext db)
    {
        Recipe Make(string name, string ing, string[] mealTypes) => new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = $"{name} description",
            Ingredients = $"[\"{ing}\"]",
            StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([(ing, "1", null)], 4),
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = mealTypes,
        };

        var lasagna = Make("Homemade Lasagna", "pasta", ["Supper"]);
        var chicken = Make("Herb Roast Chicken", "chicken", ["Supper"]);
        var tart = Make("Lemon Berry Tart", "lemon", ["Dessert"]);
        var caesar = Make("Caesar Salad", "romaine", ["Sides"]);
        var salmon = Make("Garlic Butter Salmon", "salmon", ["Supper"]);
        db.Recipes.AddRange(lasagna, chicken, tart, caesar, salmon);
        await db.SaveChangesAsync();
        return (lasagna, chicken, tart, caesar, salmon);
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
        object[]? guests = null,
        Guid[]? excludedFamilyMemberIds = null)
    {
        var resp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = date.ToString("yyyy-MM-dd"),
            title,
            guests,
            excludedFamilyMemberIds,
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
    public async Task WeeklyVotingIsolation_CreateVoteChooseCancel_LeavesWeeklyVotingTablesUntouched()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, _, _, _) = await SeedRecipesAsync(db);

        var memberId = factory.DefaultFamilyMemberId;
        var nextMonday = Today.AddDays(7);

        db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = Today,
            Status = WeeklyPlanStatus.VotingOpen,
            VotingRoundId = Guid.NewGuid(),
            CreatedAt = FixedUtc,
        });
        var roundState = new VotingRoundState
        {
            Id = 1,
            RoundId = Guid.NewGuid(),
            WeekStartDate = Today,
            HistoryGeneration = Guid.NewGuid(),
        };
        db.VotingRoundStates.Add(roundState);
        db.RecipeVotes.Add(new RecipeVote
        {
            RecipeId = lasagna.Id,
            FamilyMemberId = memberId,
            Vote = VoteType.Like,
            VotedAt = FixedUtc,
        });
        db.WeeklyHouseholdInterests.Add(new WeeklyHouseholdInterest
        {
            WeekStartDate = nextMonday,
            RecipeId = chicken.Id,
            PositiveCount = 2,
            Selected = false,
            CapturedAt = FixedUtc,
            CloseId = Guid.NewGuid(),
        });
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            saturday,
            guests: [new { name = "Grandma" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var alexPid = created.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("kind").GetString() == "household")
            .GetProperty("id").GetGuid();
        var grandmaPid = created.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("kind").GetString() == "guest")
            .GetProperty("id").GetGuid();

        // Cast household vote & guest vote
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = alexPid,
            recipeId = chicken.Id,
            vote = "like",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        using var guestClient = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{chicken.Id}", new
        {
            vote = "pass",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Choose winner & cancel keep
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = chicken.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/cancel", new
        {
            expectedStatus = "chosen",
            dishDisposition = "keep",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Verify weekly voting tables were never mutated
        db.ChangeTracker.Clear();
        var storedRound = await db.VotingRoundStates.SingleAsync();
        Assert.Equal(roundState.RoundId, storedRound.RoundId);
        Assert.Equal(Today, storedRound.WeekStartDate);
        var storedVote = await db.RecipeVotes.SingleAsync();
        Assert.Equal(lasagna.Id, storedVote.RecipeId);
        Assert.Equal(VoteType.Like, storedVote.Vote);
        var storedInterest = await db.WeeklyHouseholdInterests.SingleAsync();
        Assert.Equal(chicken.Id, storedInterest.RecipeId);
        Assert.Equal(2, storedInterest.PositiveCount);
    }

    [Fact]
    public async Task HouseholdInAppVoting_GetAndPostVotes_SyncsWithScopedLink_AndValidates404And409()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, tart, _, _) = await SeedRecipesAsync(db);

        var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        var maya = new FamilyMember { Id = Guid.NewGuid(), Name = "Maya", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        db.FamilyMembers.AddRange(sam, maya);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(5),
            guests: [new { name = "Grandma" }],
            excludedFamilyMemberIds: [maya.Id]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var samPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Sam").GetProperty("id").GetGuid();
        var mayaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Maya").GetProperty("id").GetGuid();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();

        // GET /{id}/votes returns 404 for excluded member, guest, and unknown participantId
        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.GetAsync($"/api/hosting/{occasionId}/votes?participantId={mayaPid}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.GetAsync($"/api/hosting/{occasionId}/votes?participantId={grandmaPid}")).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.GetAsync($"/api/hosting/{occasionId}/votes?participantId={Guid.NewGuid()}")).StatusCode);

        // GET /{id}/votes succeeds for included household member Sam
        var getVotesResp = await hostClient.GetAsync($"/api/hosting/{occasionId}/votes?participantId={samPid}");
        Assert.Equal(HttpStatusCode.OK, getVotesResp.StatusCode);
        var votesDto = await ReadDataAsync(getVotesResp);
        Assert.Equal(samPid, votesDto.GetProperty("participantId").GetGuid());
        Assert.Equal("Sam", votesDto.GetProperty("displayName").GetString());
        Assert.Empty(votesDto.GetProperty("votes").EnumerateObject());

        // POST /{id}/votes returns 404 for non-shortlist dish or invalid participant
        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = samPid,
            recipeId = tart.Id,
            vote = "like",
            mutationId = Guid.NewGuid(),
        })).StatusCode);
        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = grandmaPid,
            recipeId = lasagna.Id,
            vote = "like",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Sam votes Like on lasagna in-app
        var voteMut1 = Guid.NewGuid();
        var postVote1 = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = samPid,
            recipeId = lasagna.Id,
            vote = "like",
            mutationId = voteMut1,
        });
        Assert.Equal(HttpStatusCode.OK, postVote1.StatusCode);

        // Replay mutationId -> same outcome
        var replayVote1 = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = samPid,
            recipeId = lasagna.Id,
            vote = "like",
            mutationId = voteMut1,
        });
        Assert.Equal(HttpStatusCode.OK, replayVote1.StatusCode);

        // Scoped link for Sam sees in-app vote already recorded!
        var samToken = await IssueLinkAsync(hostClient, occasionId, samPid);
        using var guestClient = factory.CreateClient();
        var samLinkView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{samToken}"));
        Assert.True(samLinkView.GetProperty("me").GetProperty("hasVoted").GetBoolean());
        var lasagnaDish = samLinkView.GetProperty("dishes").EnumerateArray().Single(d => d.GetProperty("recipeId").GetGuid() == lasagna.Id);
        Assert.Equal("like", lasagnaDish.GetProperty("myVote").GetString());

        // Sam votes Pass on chicken via scoped link -> in-app GET /{id}/votes and Overview reflect it and At the table = voted!
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{samToken}/votes/{chicken.Id}", new
        {
            vote = "pass",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var samVotesAfter = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}/votes?participantId={samPid}"));
        Assert.Equal("like", samVotesAfter.GetProperty("votes").GetProperty(lasagna.Id.ToString("D")).GetString());
        Assert.Equal("pass", samVotesAfter.GetProperty("votes").GetProperty(chicken.Id.ToString("D")).GetString());

        using var samHeaderReq = new HttpRequestMessage(HttpMethod.Get, $"/api/hosting/{occasionId}");
        samHeaderReq.Headers.Add("X-Family-Member-Id", sam.Id.ToString("D"));
        var samOverview = await ReadDataAsync(await hostClient.SendAsync(samHeaderReq));
        Assert.Equal("like", samOverview.GetProperty("myVotes").GetProperty(lasagna.Id.ToString("D")).GetString());
        Assert.Equal("pass", samOverview.GetProperty("myVotes").GetProperty(chicken.Id.ToString("D")).GetString());
        var samRow = samOverview.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == samPid);
        Assert.Equal("voted", samRow.GetProperty("status").GetString());

        // Choose winner -> POST /{id}/votes returns 409
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var voteAfterChosen = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
        {
            participantId = samPid,
            recipeId = lasagna.Id,
            vote = "pass",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, voteAfterChosen.StatusCode);
    }

    [Fact]
    public async Task Overview_TallySortsByLikesThenShortlistOrder_AndChosenSetsChosenRecipeId()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, tart, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(5),
            guests: [new { name = "Grandma", dietaryRestrictions = "no nuts" }]);

        // Shortlist order: lasagna, chicken, tart
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = tart.Id, mutationId = Guid.NewGuid() });

        var alexPid = created.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();
        var grandmaPid = created.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);

        // Alex: lasagna pass, chicken like, tart like
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new { participantId = alexPid, recipeId = lasagna.Id, vote = "pass", mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new { participantId = alexPid, recipeId = chicken.Id, vote = "like", mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new { participantId = alexPid, recipeId = tart.Id, vote = "like", mutationId = Guid.NewGuid() });

        // Grandma: lasagna pass, chicken like, tart like
        using var guestClient = factory.CreateClient();
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{lasagna.Id}", new { vote = "pass", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{chicken.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{tart.Id}", new { vote = "like", mutationId = Guid.NewGuid() });

        var overview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
        Assert.True(overview.TryGetProperty("chosenRecipeId", out var chosenBefore) && chosenBefore.ValueKind == JsonValueKind.Null);

        var tally = overview.GetProperty("tally").EnumerateArray().ToList();
        Assert.Equal(3, tally.Count);
        // chicken and tart tied at 2 likes; shortlist order puts chicken before tart; lasagna last (0 likes, 2 passes)
        Assert.Equal(chicken.Id, tally[0].GetProperty("recipeId").GetGuid());
        Assert.Equal(2, tally[0].GetProperty("likes").GetInt32());
        Assert.Equal(0, tally[0].GetProperty("passes").GetInt32());
        Assert.Equal(tart.Id, tally[1].GetProperty("recipeId").GetGuid());
        Assert.Equal(2, tally[1].GetProperty("likes").GetInt32());
        Assert.Equal(lasagna.Id, tally[2].GetProperty("recipeId").GetGuid());
        Assert.Equal(0, tally[2].GetProperty("likes").GetInt32());
        Assert.Equal(2, tally[2].GetProperty("passes").GetInt32());

        var grandmaRow = overview.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid);
        Assert.Equal("no nuts", grandmaRow.GetProperty("dietaryRestrictions").GetString());
    }

    [Fact]
    public async Task ChooseWinner_ExpectedStatusGuard_AndRacingChooseVsCancel_Returns409WithCurrentStatus()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, _, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occ1, _) = await CreateOccasionAsync(hostClient, Today.AddDays(4), "Race One", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        // Wrong expectedStatus -> 409 with currentStatus: "open"
        var badExpected = await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "chosen",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, badExpected.StatusCode);
        var badErr = JsonDocument.Parse(await badExpected.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("open", badErr.GetProperty("currentStatus").GetString());
        Assert.Equal(occ1, badErr.GetProperty("occasionId").GetGuid());
        Assert.Equal("Race One", badErr.GetProperty("occasionTitle").GetString());

        // Choose succeeds
        var chooseResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, chooseResp.StatusCode);
        var chosenOverview = await ReadDataAsync(chooseResp);
        Assert.Equal("chosen", chosenOverview.GetProperty("status").GetString());
        Assert.Equal(lasagna.Id, chosenOverview.GetProperty("chosenRecipeId").GetGuid());

        // Stale cancel with expectedStatus: "open" -> 409 with currentStatus: "chosen"
        var staleCancel = await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/cancel", new
        {
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, staleCancel.StatusCode);
        var staleCancelErr = JsonDocument.Parse(await staleCancel.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("chosen", staleCancelErr.GetProperty("currentStatus").GetString());

        // Verify occ1 is still chosen
        Assert.Equal("chosen", (await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occ1}"))).GetProperty("status").GetString());

        // Occasion 2: cancel first, then choose with expectedStatus: "open" -> 409 with currentStatus: "cancelled"
        var (occ2, _) = await CreateOccasionAsync(hostClient, Today.AddDays(5), "Race Two");
        await hostClient.PostAsJsonAsync($"/api/hosting/{occ2}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occ2}/cancel", new
        {
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var chooseCancelled = await hostClient.PostAsJsonAsync($"/api/hosting/{occ2}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, chooseCancelled.StatusCode);
        var cancelErr = JsonDocument.Parse(await chooseCancelled.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("cancelled", cancelErr.GetProperty("currentStatus").GetString());
    }

    [Fact]
    public async Task ChosenHostingDishSeams_SidesAllowed_MainDoesNotAutoPromote_HeadlineProtected_AndChangeDishPromotesSide()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, _, tart, caesar, salmon) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            saturday,
            "Dessert First Party",
            guests: [new { name = "Grandma" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = tart.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });

        var grandmaPid = created.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);

        // Choose Tart (role: dessert) as the Chosen headline
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = tart.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Schedule read shows HostingPlanDto with status "chosen" and [Tart]
        var sched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var satDay = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        var occurrenceId = satDay.GetProperty("occurrenceId").GetGuid();
        Assert.Equal("hosting", satDay.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal("chosen", satDay.GetProperty("plan").GetProperty("status").GetString());
        Assert.Single(satDay.GetProperty("plan").GetProperty("dishes").EnumerateArray());

        // Add Caesar Salad (side) -> succeeds & preserves kind: "hosting"
        var addCaesar = await hostClient.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId });
        Assert.Equal(HttpStatusCode.OK, addCaesar.StatusCode);
        var afterCaesar = await ReadDataAsync(addCaesar);
        Assert.Equal("hosting", afterCaesar.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(tart.Id, afterCaesar.GetProperty("plan").GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetGuid());

        // Add Lasagna (main) -> does NOT auto-promote over dessert Chosen headline!
        var addLasagna = await hostClient.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{lasagna.Id}", new { occurrenceId });
        Assert.Equal(HttpStatusCode.OK, addLasagna.StatusCode);
        var afterLasagna = await ReadDataAsync(addLasagna);
        Assert.Equal("hosting", afterLasagna.GetProperty("plan").GetProperty("kind").GetString());
        var dishIds = afterLasagna.GetProperty("plan").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipe").GetProperty("id").GetGuid()).ToList();
        Assert.Equal(3, dishIds.Count);
        Assert.Equal(tart.Id, dishIds[0]); // Tart stays headline!

        // Guest menuReveal shows headline dish (Tart) and ordered accompanying dishes
        using var guestClient = factory.CreateClient();
        var reveal = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.Equal("menuReveal", reveal.GetProperty("state").GetString());
        Assert.Equal(tart.Id, reveal.GetProperty("menu").GetProperty("recipeId").GetGuid());
        Assert.Equal(
            dishIds,
            reveal.GetProperty("menu").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipeId").GetGuid()).ToList());

        // DELETE headline -> 409; PUT headline: true -> 409
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.DeleteAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{tart.Id}?occurrenceId={occurrenceId}")).StatusCode);
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId, headline = true })).StatusCode);

        // Change dish (PUT /api/hosting/{id}/dish) promoting existing side Caesar -> replaces Tart, promotes Caesar without PK conflict, preserves Lasagna!
        var changeToCaesar = await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
        {
            recipeId = caesar.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, changeToCaesar.StatusCode);
        var afterChange = await ReadDataAsync(changeToCaesar);
        Assert.Equal(caesar.Id, afterChange.GetProperty("chosenRecipeId").GetGuid());

        var schedAfterChange = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var satAfterChange = schedAfterChange.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        Assert.Equal("hosting", satAfterChange.GetProperty("plan").GetProperty("kind").GetString());
        var changedDishes = satAfterChange.GetProperty("plan").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipe").GetProperty("id").GetGuid()).ToList();
        Assert.Equal([caesar.Id, lasagna.Id], changedDishes);

        // Change dish to a non-side recipe Salmon -> replaces Caesar, keeps Lasagna
        var changeToSalmon = await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
        {
            recipeId = salmon.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, changeToSalmon.StatusCode);
        var schedAfterSalmon = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var satAfterSalmon = schedAfterSalmon.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        Assert.Equal([salmon.Id, lasagna.Id], satAfterSalmon.GetProperty("plan").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipe").GetProperty("id").GetGuid()).ToList());

        // Guest menuReveal now shows Salmon headline plus Lasagna side
        var revealUpdated = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.Equal(salmon.Id, revealUpdated.GetProperty("menu").GetProperty("recipeId").GetGuid());
        Assert.Equal(
            [salmon.Id, lasagna.Id],
            revealUpdated.GetProperty("menu").GetProperty("dishes").EnumerateArray().Select(d => d.GetProperty("recipeId").GetGuid()).ToList());

        // Remove non-headline side Lasagna -> succeeds & stays kind: "hosting"
        var removeSide = await hostClient.DeleteAsync($"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{lasagna.Id}?occurrenceId={occurrenceId}");
        Assert.Equal(HttpStatusCode.OK, removeSide.StatusCode);
        Assert.Equal("hosting", (await ReadDataAsync(removeSide)).GetProperty("plan").GetProperty("kind").GetString());
    }

    [Fact]
    public async Task GuestStatePrecedence_ChosenDietarySucceeds_CancelledRetainsToken_AndExpiryReturns410()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, _, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occ1, created1) = await CreateOccasionAsync(hostClient, saturday, "Chosen Party", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });
        var grandmaPid = created1.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occ1, grandmaPid);

        // Choose winner
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Guest PUT /votes in Chosen -> 409; Guest PUT /dietary-restrictions in Chosen -> 200
        using var guestClient = factory.CreateClient();
        Assert.Equal(HttpStatusCode.Conflict, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{chicken.Id}", new
        {
            vote = "like",
            mutationId = Guid.NewGuid(),
        })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/dietary-restrictions", new
        {
            dietaryRestrictions = "no dairy",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Late guest added in Chosen can also view menuReveal and set dietary restrictions
        var lateAdd = await ReadDataAsync(await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/participants", new
        {
            name = "Aunt May",
            mutationId = Guid.NewGuid(),
        }));
        var mayPid = lateAdd.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Aunt May").GetProperty("id").GetGuid();
        var mayToken = await IssueLinkAsync(hostClient, occ1, mayPid);
        var mayView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{mayToken}"));
        Assert.Equal("menuReveal", mayView.GetProperty("state").GetString());
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{mayToken}/dietary-restrictions", new
        {
            dietaryRestrictions = "vegetarian",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        // Advance clock past supperDate -> supperPassed, votes/dietary return 410
        clock.UtcNow = FixedUtc.AddDays(6); // Sunday 2026-10-11 > Saturday 2026-10-10
        var passedView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.Equal("expired", passedView.GetProperty("state").GetString());
        Assert.Equal("supperPassed", passedView.GetProperty("expiredReason").GetString());
        Assert.Equal(HttpStatusCode.Gone, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{lasagna.Id}", new { vote = "like", mutationId = Guid.NewGuid() })).StatusCode);
        Assert.Equal(HttpStatusCode.Gone, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/dietary-restrictions", new { dietaryRestrictions = "x", mutationId = Guid.NewGuid() })).StatusCode);

        // Cancel occ1 -> cancelled beats supperPassed (precedence #2 before #3) because token rows are retained!
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occ1}/cancel", new
        {
            expectedStatus = "chosen",
            dishDisposition = "keep",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var cancelledView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.Equal("expired", cancelledView.GetProperty("state").GetString());
        Assert.Equal("cancelled", cancelledView.GetProperty("expiredReason").GetString());
        Assert.Equal(HttpStatusCode.Gone, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/dietary-restrictions", new { dietaryRestrictions = "x", mutationId = Guid.NewGuid() })).StatusCode);

        // Token row still exists in DB
        db.ChangeTracker.Clear();
        Assert.True(await db.HostingGuestTokens.AnyAsync(t => t.OccasionId == occ1 && t.ParticipantId == grandmaPid));

        // Remove Aunt May -> notActive beats cancelled (precedence #1)
        // (Create fresh open occasion to remove a guest cleanly)
        clock.UtcNow = FixedUtc;
        var (occ2, created2) = await CreateOccasionAsync(hostClient, Today.AddDays(3), "Removed Precedence", guests: [new { name = "Bob" }]);
        var bobPid = created2.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var bobToken = await IssueLinkAsync(hostClient, occ2, bobPid);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/hosting/{occ2}/participants/{bobPid}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occ2}/cancel", new { expectedStatus = "open", mutationId = Guid.NewGuid() })).StatusCode);
        var bobView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{bobToken}"));
        Assert.Equal("expired", bobView.GetProperty("state").GetString());
        Assert.Equal("notActive", bobView.GetProperty("expiredReason").GetString());
    }

    [Fact]
    public async Task CancelHosting_OpenAndChosenKeepOrClear_HandlesDishesLastCookedAndPortions()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, _, _, caesar, salmon) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();

        // 1. Open cancel -> detaches occasion, deletes empty CalendarEvent, clears portions override
        var wednesday = Today.AddDays(2);
        var (openId, _) = await CreateOccasionAsync(hostClient, wednesday, "Open Cancel", guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{openId}/cancel", new
        {
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        db.ChangeTracker.Clear();
        var openRow = await db.HostingOccasions.SingleAsync(h => h.Id == openId);
        Assert.Equal("cancelled", openRow.Status);
        Assert.Null(openRow.ScheduleEntryId);
        Assert.Equal(wednesday, openRow.SupperDate);
        Assert.False(await db.CalendarEvents.AnyAsync(e => e.Date == wednesday));

        var servingsAfterOpenCancel = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var wedServings = servingsAfterOpenCancel.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == wednesday.ToString("yyyy-MM-dd"));
        Assert.True(wedServings.GetProperty("editable").GetBoolean());
        Assert.True(wedServings.GetProperty("overrideServings").ValueKind == JsonValueKind.Null);
        Assert.Equal(1, wedServings.GetProperty("servings").GetInt32());

        // 2. Chosen cancel without dishDisposition -> 400
        var thursday = Today.AddDays(3);
        var (keepId, _) = await CreateOccasionAsync(hostClient, thursday, "Keep Cancel", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{keepId}/choose", new { recipeId = lasagna.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });

        var missingDisp = await hostClient.PostAsJsonAsync($"/api/hosting/{keepId}/cancel", new
        {
            expectedStatus = "chosen",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, missingDisp.StatusCode);

        // Add Caesar side before keep cancel
        var sched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var thuOccId = sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thursday.ToString("yyyy-MM-dd")).GetProperty("occurrenceId").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/{thursday:yyyy-MM-dd}/dishes/{caesar.Id}", new { occurrenceId = thuOccId })).StatusCode);

        // Chosen cancel keep -> becomes ordinary meal with all dishes, portions return to household default
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{keepId}/cancel", new
        {
            expectedStatus = "chosen",
            dishDisposition = "keep",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var schedAfterKeep = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var thuAfterKeep = schedAfterKeep.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thursday.ToString("yyyy-MM-dd"));
        Assert.Equal("meal", thuAfterKeep.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(2, thuAfterKeep.GetProperty("plan").GetProperty("dishes").GetArrayLength());

        var servingsAfterKeep = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var thuServings = servingsAfterKeep.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == thursday.ToString("yyyy-MM-dd"));
        Assert.True(thuServings.GetProperty("overrideServings").ValueKind == JsonValueKind.Null);
        Assert.Equal(1, thuServings.GetProperty("servings").GetInt32());

        // 3. Chosen cancel clear on a Cooked Today hosting day -> deletes dishes & entry, recalculates LastCookedDate, clears override
        var (clearId, _) = await CreateOccasionAsync(hostClient, Today, "Clear Cancel", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{clearId}/choose", new { recipeId = salmon.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/schedule/day/{Today:yyyy-MM-dd}/validate", new { status = 2, recipeId = salmon.Id })).StatusCode);

        db.ChangeTracker.Clear();
        Assert.NotNull((await db.Recipes.SingleAsync(r => r.Id == salmon.Id)).LastCookedDate);

        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{clearId}/cancel", new
        {
            expectedStatus = "chosen",
            dishDisposition = "clear",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        db.ChangeTracker.Clear();
        var clearRow = await db.HostingOccasions.SingleAsync(h => h.Id == clearId);
        Assert.Equal("cancelled", clearRow.Status);
        Assert.Null(clearRow.ScheduleEntryId);
        Assert.False(await db.CalendarEvents.AnyAsync(e => e.Date == Today));
        Assert.Null((await db.Recipes.SingleAsync(r => r.Id == salmon.Id)).LastCookedDate);

        var servingsAfterClear = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var todayServings = servingsAfterClear.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == Today.ToString("yyyy-MM-dd"));
        Assert.True(todayServings.GetProperty("overrideServings").ValueKind == JsonValueKind.Null);
    }

    [Fact]
    public async Task HealingAndDeletionProtection_ShortlistHeals_ChosenHeadlineVsSideMessages_AndPastPurgeProtected()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, tart, caesar, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();

        // 1. Open shortlist soft-delete heals on read and never vacuously marks 0-dish participants Voted
        var friday = Today.AddDays(4);
        var (openId, openCreated) = await CreateOccasionAsync(hostClient, friday, "Healing Open", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{openId}/candidates", new { recipeId = tart.Id, mutationId = Guid.NewGuid() });
        var grandmaPid = openCreated.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, openId, grandmaPid);

        using var guestClient = factory.CreateClient();
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{tart.Id}", new { vote = "like", mutationId = Guid.NewGuid() });

        // Soft-delete tart -> succeeds (200), heals Overview and GuestView, and 0 live dishes means NOT voted!
        Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/recipes/{tart.Id}")).StatusCode);

        var healedOverview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{openId}"));
        Assert.Empty(healedOverview.GetProperty("shortlist").EnumerateArray());
        Assert.Empty(healedOverview.GetProperty("tally").EnumerateArray());
        var grandmaStatus = healedOverview.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid).GetProperty("status").GetString();
        Assert.NotEqual("voted", grandmaStatus);

        var healedGuest = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.Empty(healedGuest.GetProperty("dishes").EnumerateArray());
        Assert.False(healedGuest.GetProperty("me").GetProperty("hasVoted").GetBoolean());

        // 2. Chosen upcoming hosting headline vs side delete messages
        var dec19 = new DateOnly(2026, 12, 19); // Sat, Dec 19
        var (chosenId, _) = await CreateOccasionAsync(hostClient, dec19, "Grandma's Birthday");
        await hostClient.PostAsJsonAsync($"/api/hosting/{chosenId}/choose", new { recipeId = lasagna.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });

        var dec19Sched = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule?weekOffset=0&referenceWeekStartDate=2026-12-14"));
        var dec19OccId = dec19Sched.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == "2026-12-19").GetProperty("occurrenceId").GetGuid();
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync($"/api/schedule/day/2026-12-19/dishes/{caesar.Id}", new { occurrenceId = dec19OccId })).StatusCode);

        var delHeadline = await hostClient.DeleteAsync($"/api/recipes/{lasagna.Id}");
        Assert.Equal(HttpStatusCode.Conflict, delHeadline.StatusCode);
        var headlineErr = JsonDocument.Parse(await delHeadline.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("RECIPE_ASSIGNED_TO_PLANNER", headlineErr.GetProperty("errorCode").GetString());
        Assert.Equal(chosenId, headlineErr.GetProperty("occasionId").GetGuid());
        Assert.Equal("Grandma's Birthday", headlineErr.GetProperty("occasionTitle").GetString());
        Assert.Equal("headline", headlineErr.GetProperty("occasionRole").GetString());
        Assert.Equal("Used for Grandma's Birthday on Sat, Dec 19 — change the dish first.", headlineErr.GetProperty("message").GetString());

        var delSide = await hostClient.DeleteAsync($"/api/recipes/{caesar.Id}");
        Assert.Equal(HttpStatusCode.Conflict, delSide.StatusCode);
        var sideErr = JsonDocument.Parse(await delSide.Content.ReadAsStringAsync()).RootElement;
        Assert.Equal("RECIPE_ASSIGNED_TO_PLANNER", sideErr.GetProperty("errorCode").GetString());
        Assert.Equal(chosenId, sideErr.GetProperty("occasionId").GetGuid());
        Assert.Equal("Grandma's Birthday", sideErr.GetProperty("occasionTitle").GetString());
        Assert.Equal("side", sideErr.GetProperty("occasionRole").GetString());
        Assert.Equal("Used for Grandma's Birthday on Sat, Dec 19 — remove it in Planner first.", sideErr.GetProperty("message").GetString());

        // 3. Past Chosen hosting dish soft-deleted & purged -> CalendarEvent row stays protected for active Chosen occasion!
        var (pastChosenId, _) = await CreateOccasionAsync(hostClient, Today, "Past Purge Test");
        await hostClient.PostAsJsonAsync($"/api/hosting/{pastChosenId}/choose", new { recipeId = chicken.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });
        clock.UtcNow = FixedUtc.AddDays(2); // Past!
        Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/recipes/{chicken.Id}")).StatusCode);

        using var purgeReq = new HttpRequestMessage(HttpMethod.Delete, $"/api/recipes/{chicken.Id}/purge");
        purgeReq.Headers.Add("X-Elevated-Pin", ValidPin);
        var purgeResp = await hostClient.SendAsync(purgeReq);
        Assert.Equal(HttpStatusCode.OK, purgeResp.StatusCode);

        db.ChangeTracker.Clear();
        var pastOccasion = await db.HostingOccasions.SingleAsync(h => h.Id == pastChosenId);
        Assert.NotNull(pastOccasion.ScheduleEntryId);
        Assert.True(await db.CalendarEvents.AnyAsync(e => e.Id == pastOccasion.ScheduleEntryId));
    }

    [Fact]
    public async Task FamilyMemberDelete_WithExplicitUsualPortions_UpdatesHostingPortionsRevisionAndLockFreeSse()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, _, _, _, _) = await SeedRecipesAsync(db);

        var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        db.FamilyMembers.Add(sam);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();

        // Set explicit usual portions = 6
        var initialServings = await ReadDataAsync(await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}"));
        var saveExplicit = await hostClient.PutAsJsonAsync("/api/schedule/servings", new
        {
            referenceWeekStartDate = Today.ToString("yyyy-MM-dd"),
            weekOffset = 0,
            expectedVersion = initialServings.GetProperty("version").GetString(),
            defaultServings = 6,
            days = Array.Empty<object>(),
        });
        Assert.Equal(HttpStatusCode.OK, saveExplicit.StatusCode);

        // Create Chosen hosting occasion with Alex + Sam + Grandma = 3
        var saturday = Today.AddDays(5);
        var (occasionId, _) = await CreateOccasionAsync(hostClient, saturday, "Explicit Delete Test", guests: [new { name = "Grandma" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new { recipeId = lasagna.Id, expectedStatus = "open", mutationId = Guid.NewGuid() });

        var revBefore = await ScheduleRevisionClock.ReadAsync(db);
        var votingSession = factory.Services.GetRequiredService<VotingSession>();
        var sessionBefore = await votingSession.ReadAsync();

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        var connId = sseManager.AddConnection(sseCtx.Response);

        try
        {
            // Delete Sam even though usualPortions is explicit
            var delMember = await hostClient.DeleteAsync($"/api/family/{sam.Id}");
            Assert.Equal(HttpStatusCode.NoContent, delMember.StatusCode);

            var overviewAfter = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
            Assert.Equal(2, overviewAfter.GetProperty("headcount").GetInt32());
            Assert.Equal(2, overviewAfter.GetProperty("portions").GetInt32());
            Assert.DoesNotContain(overviewAfter.GetProperty("participants").EnumerateArray(),
                p => p.GetProperty("familyMemberId").ValueKind == JsonValueKind.String && p.GetProperty("familyMemberId").GetGuid() == sam.Id);

            db.ChangeTracker.Clear();
            var revAfter = await ScheduleRevisionClock.ReadAsync(db);
            Assert.True(revAfter > revBefore);

            var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
            Assert.Contains("event: hosting_updated", sseText);
            Assert.Contains("event: week_updated", sseText);
            // Family member delete still notifies VotingSession once for household size, NOT per hosting week
            var sessionAfter = await votingSession.ReadAsync();
            Assert.True(sessionAfter.Revision >= sessionBefore.Revision);
        }
        finally
        {
            sseManager.RemoveConnection(connId);
        }
    }

    [Fact]
    public async Task LockFreeSse_HouseholdVoteChooseChangeDishCancel_EmitHostingAndWeekUpdatedWithoutVotingBoundary()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, _, _, salmon) = await SeedRecipesAsync(db);

        var votingSession = factory.Services.GetRequiredService<VotingSession>();
        var sessionBefore = await votingSession.ReadAsync();

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        var connId = sseManager.AddConnection(sseCtx.Response);

        try
        {
            using var hostClient = factory.CreateAuthenticatedClient();
            var (occasionId, created) = await CreateOccasionAsync(hostClient, Today.AddDays(4), "SSE Slice 3");
            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
            await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });
            var alexPid = created.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();

            async Task AssertEmitsLockFreeAsync(Func<Task<HttpResponseMessage>> action)
            {
                sseBody.SetLength(0);
                var revBefore = await ScheduleRevisionClock.ReadAsync(db);
                var resp = await action();
                Assert.Equal(HttpStatusCode.OK, resp.StatusCode);
                db.ChangeTracker.Clear();
                var revAfter = await ScheduleRevisionClock.ReadAsync(db);
                Assert.True(revAfter > revBefore);

                var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
                Assert.Contains("event: hosting_updated", sseText);
                Assert.Contains("event: week_updated", sseText);
                Assert.DoesNotContain("event: voting_session_updated", sseText);
            }

            await AssertEmitsLockFreeAsync(() => hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/votes", new
            {
                participantId = alexPid,
                recipeId = lasagna.Id,
                vote = "like",
                mutationId = Guid.NewGuid(),
            }));
            await AssertEmitsLockFreeAsync(() => hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
            {
                recipeId = lasagna.Id,
                expectedStatus = "open",
                mutationId = Guid.NewGuid(),
            }));
            await AssertEmitsLockFreeAsync(() => hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
            {
                recipeId = salmon.Id,
                mutationId = Guid.NewGuid(),
            }));
            await AssertEmitsLockFreeAsync(() => hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/cancel", new
            {
                expectedStatus = "chosen",
                dishDisposition = "keep",
                mutationId = Guid.NewGuid(),
            }));

            var sessionAfter = await votingSession.ReadAsync();
            Assert.Equal(sessionBefore.Revision + 1, sessionAfter.Revision);
        }
        finally
        {
            sseManager.RemoveConnection(connId);
        }
    }

    [Fact]
    public async Task ChosenOccasion_AddingCandidatePreservesVotedStatus_AllowsSwitchingDish_AndAllowsRemovingUnchosenCandidates()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (lasagna, chicken, tart, _, salmon) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            saturday,
            "Post-Choice Shortlist Edit",
            guests: [new { name = "Grandma" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var grandmaPid = created.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("kind").GetString() == "guest").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);

        using var guestClient = factory.CreateClient();
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{lasagna.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{chicken.Id}", new { vote = "pass", mutationId = Guid.NewGuid() });

        // Choose Lasagna as the winner -> Grandma is "voted", votedCount == 1
        var chooseResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, chooseResp.StatusCode);
        var afterChoose = await ReadDataAsync(chooseResp);
        Assert.Equal("voted", afterChoose.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid).GetProperty("status").GetString());

        // Add Salmon to shortlist AFTER occasion is Chosen -> Grandma stays "voted", schedule votedCount stays 1
        var addSalmon = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new
        {
            recipeId = salmon.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, addSalmon.StatusCode);
        var afterAddSalmon = await ReadDataAsync(addSalmon);
        Assert.Equal(3, afterAddSalmon.GetProperty("shortlist").GetArrayLength());
        Assert.Equal("voted", afterAddSalmon.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid).GetProperty("status").GetString());

        var schedAfterAdd = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var satAfterAdd = schedAfterAdd.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        Assert.Equal(1, satAfterAdd.GetProperty("plan").GetProperty("votedCount").GetInt32());

        // Removing the active chosen dish (Lasagna) is refused with 409
        var deleteChosen = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{lasagna.Id}");
        Assert.Equal(HttpStatusCode.Conflict, deleteChosen.StatusCode);

        // Removing an unchosen dish (Chicken) while Chosen succeeds (200) and keeps Grandma "voted"
        var deleteUnchosen = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{chicken.Id}");
        Assert.Equal(HttpStatusCode.OK, deleteUnchosen.StatusCode);
        var afterDeleteChicken = await ReadDataAsync(deleteUnchosen);
        Assert.Equal(2, afterDeleteChicken.GetProperty("shortlist").GetArrayLength());
        Assert.Equal("voted", afterDeleteChicken.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid).GetProperty("status").GetString());

        // Switching chosen dish to Tart (even if Tart wasn't yet in shortlist) adds Tart to shortlist with AddedAfterChosen and preserves "voted"
        var changeToTart = await hostClient.PutAsJsonAsync($"/api/hosting/{occasionId}/dish", new
        {
            recipeId = tart.Id,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, changeToTart.StatusCode);
        var afterChangeTart = await ReadDataAsync(changeToTart);
        Assert.Equal(tart.Id, afterChangeTart.GetProperty("chosenRecipeId").GetGuid());
        Assert.Contains(afterChangeTart.GetProperty("shortlist").EnumerateArray(), s => s.GetProperty("recipeId").GetGuid() == tart.Id);
        Assert.Equal("voted", afterChangeTart.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == grandmaPid).GetProperty("status").GetString());

        // Now Tart is protected (409), while former winner Lasagna can be removed (200)
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{tart.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{lasagna.Id}")).StatusCode);
    }

    [Fact]
    public async Task ChosenOccasion_HeadcountMutations_ImmediatelyRecomputeGroceriesAndPublishWeekUpdate()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        Recipe pasta;
        Guid secondMemberId;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            pasta = new Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Fresh Pasta",
                Description = "Pasta",
                Servings = 4,
                Ingredients = "[\"400 g pasta\"]",
                StructuredContent = SupperServingsPostgresTests.BuildCanonicalContent([("pasta", "400", "g")], 4),
                IsReady = true,
                IsDiscoverable = true,
                MealTypes = ["Supper"],
            };
            var secondMember = new FamilyMember
            {
                Id = Guid.NewGuid(),
                Name = "Partner",
            };
            secondMemberId = secondMember.Id;
            db.Recipes.Add(pasta);
            db.FamilyMembers.Add(secondMember);
            await db.SaveChangesAsync();
        }

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, _) = await CreateOccasionAsync(
            hostClient,
            saturday,
            "Headcount Groceries",
            guests: [new { name = "Grandma" }]); // 2 household + 1 guest = 3 portions

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = pasta.Id, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = pasta.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var initialSched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        Assert.Equal(300d, initialSched.GetProperty("groceryItems")[0].GetProperty("quantity").ExactScalar());

        // 1. Add late guest -> 4 portions -> 400 g pasta immediately on schedule read
        var addResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "Grandpa",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, addResp.StatusCode);
        var afterAdd = await ReadDataAsync(addResp);
        var grandpaId = afterAdd.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("displayName").GetString() == "Grandpa")
            .GetProperty("id").GetGuid();

        var schedAfterAdd = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        Assert.Equal(400d, schedAfterAdd.GetProperty("groceryItems")[0].GetProperty("quantity").ExactScalar());

        // 2. Toggle household member out -> 3 portions -> 300 g pasta immediately
        var toggleResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            toggleFamilyMemberId = secondMemberId,
            included = false,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, toggleResp.StatusCode);

        var schedAfterToggle = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        Assert.Equal(300d, schedAfterToggle.GetProperty("groceryItems")[0].GetProperty("quantity").ExactScalar());

        // 3. Remove late guest -> 2 portions -> 200 g pasta immediately
        var removeResp = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/participants/{grandpaId}");
        Assert.Equal(HttpStatusCode.OK, removeResp.StatusCode);

        var schedAfterRemove = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        Assert.Equal(200d, schedAfterRemove.GetProperty("groceryItems")[0].GetProperty("quantity").ExactScalar());
    }

    [Fact]
    public async Task GuestMenuReveal_MultiDishChosenOccasion_ReturnsOrderedScrubbedDishesAndOmitsSoftDeletedSide()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        Recipe lasagna;
        Recipe chicken;
        Recipe caesar;
        Recipe tart;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            (lasagna, chicken, tart, caesar, _) = await SeedRecipesAsync(db);
            lasagna.TotalTime = "60 min";
            lasagna.Rating = RecipeRating.Love;
            lasagna.Notes = "Household secret note";
            lasagna.RawMetadata = "{\"recipeInstructions\":[\"Bake at 375F\"]}";
            DatabaseSeeds.AdvanceContentRevision(lasagna);
            await db.SaveChangesAsync();
        }

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            saturday,
            "Multi-dish Birthday",
            guests: [new { name = "Grandma" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });

        var grandmaPid = created.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("kind").GetString() == "guest")
            .GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);

        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var sched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var occEntryId = sched.GetProperty("days").EnumerateArray()
            .Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"))
            .GetProperty("occurrenceId").GetGuid();

        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync(
            $"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{caesar.Id}",
            new { occurrenceId = occEntryId })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PutAsJsonAsync(
            $"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{tart.Id}",
            new { occurrenceId = occEntryId })).StatusCode);

        using var guestClient = factory.CreateClient();
        var guestRes = await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}");
        Assert.Equal(HttpStatusCode.OK, guestRes.StatusCode);
        var guestView = await ReadDataAsync(guestRes);
        Assert.Equal("menuReveal", guestView.GetProperty("state").GetString());

        var menu = guestView.GetProperty("menu");
        Assert.Equal(lasagna.Id, menu.GetProperty("recipeId").GetGuid());
        Assert.Equal("Homemade Lasagna", menu.GetProperty("title").GetString());
        Assert.Equal($"/api/recipes/{lasagna.Id}/hero", menu.GetProperty("heroUrl").GetString());
        Assert.NotEmpty(menu.GetProperty("ingredientLines").EnumerateArray());

        var dishes = menu.GetProperty("dishes").EnumerateArray().ToList();
        Assert.Equal(3, dishes.Count);

        Assert.Equal(lasagna.Id, dishes[0].GetProperty("recipeId").GetGuid());
        Assert.Equal("main", dishes[0].GetProperty("role").GetString());
        Assert.Equal("Homemade Lasagna", dishes[0].GetProperty("title").GetString());
        Assert.Equal($"/api/recipes/{lasagna.Id}/hero", dishes[0].GetProperty("heroUrl").GetString());
        Assert.Equal("1 pasta", dishes[0].GetProperty("ingredientLines")[0].GetString());
        Assert.False(dishes[0].TryGetProperty("totalTime", out _));
        Assert.False(dishes[0].TryGetProperty("rating", out _));
        Assert.False(dishes[0].TryGetProperty("notes", out _));
        Assert.False(dishes[0].TryGetProperty("instructions", out _));

        Assert.Equal(caesar.Id, dishes[1].GetProperty("recipeId").GetGuid());
        Assert.Equal("side", dishes[1].GetProperty("role").GetString());
        Assert.Equal("Caesar Salad", dishes[1].GetProperty("title").GetString());
        Assert.Equal("1 romaine", dishes[1].GetProperty("ingredientLines")[0].GetString());

        Assert.Equal(tart.Id, dishes[2].GetProperty("recipeId").GetGuid());
        Assert.Equal("dessert", dishes[2].GetProperty("role").GetString());
        Assert.Equal("Lemon Berry Tart", dishes[2].GetProperty("title").GetString());
        Assert.Equal("1 lemon", dishes[2].GetProperty("ingredientLines")[0].GetString());

        // Soft-deleting the side in DB omits it cleanly without breaking Menu Reveal
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var sideEntity = await db.Recipes.SingleAsync(r => r.Id == caesar.Id);
            sideEntity.DeletedAt = FixedUtc.AddHours(1);
            await db.SaveChangesAsync();
        }

        var guestResAfterDelete = await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}");
        Assert.Equal(HttpStatusCode.OK, guestResAfterDelete.StatusCode);
        var dishesAfterDelete = (await ReadDataAsync(guestResAfterDelete))
            .GetProperty("menu")
            .GetProperty("dishes")
            .EnumerateArray()
            .ToList();
        Assert.Equal(2, dishesAfterDelete.Count);
        Assert.Equal(lasagna.Id, dishesAfterDelete[0].GetProperty("recipeId").GetGuid());
        Assert.Equal(tart.Id, dishesAfterDelete[1].GetProperty("recipeId").GetGuid());
    }

    [Fact]
    public async Task ChosenHosting_SideDishUpsertAndRemove_IncrementVersionAndEmitHostingUpdated()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        Recipe lasagna, chicken, caesar;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            (lasagna, chicken, _, caesar, _) = await SeedRecipesAsync(db);
        }

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, _) = await CreateOccasionAsync(hostClient, saturday, "Side SSE Sync");

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = lasagna.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = chicken.Id, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, (await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/choose", new
        {
            recipeId = lasagna.Id,
            expectedStatus = "open",
            mutationId = Guid.NewGuid(),
        })).StatusCode);

        var sched = await ReadDataAsync(await hostClient.GetAsync("/api/schedule?weekOffset=0"));
        var occEntryId = sched.GetProperty("days").EnumerateArray()
            .Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"))
            .GetProperty("occurrenceId").GetGuid();

        int versionBefore;
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            versionBefore = (await db.HostingOccasions.SingleAsync(h => h.Id == occasionId)).Version;
        }

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        var connId = sseManager.AddConnection(sseCtx.Response);

        try
        {
            var upsertResp = await hostClient.PutAsJsonAsync(
                $"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{caesar.Id}",
                new { occurrenceId = occEntryId });
            Assert.Equal(HttpStatusCode.OK, upsertResp.StatusCode);

            int versionAfterUpsert;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                versionAfterUpsert = (await db.HostingOccasions.SingleAsync(h => h.Id == occasionId)).Version;
            }
            Assert.Equal(versionBefore + 1, versionAfterUpsert);

            var upsertSse = Encoding.UTF8.GetString(sseBody.ToArray());
            Assert.Contains("event: hosting_updated", upsertSse);
            Assert.Contains($"\"occasionVersion\":{versionAfterUpsert}", upsertSse);

            sseBody.SetLength(0);
            var removeResp = await hostClient.DeleteAsync(
                $"/api/schedule/day/{saturday:yyyy-MM-dd}/dishes/{caesar.Id}?occurrenceId={occEntryId}");
            Assert.Equal(HttpStatusCode.OK, removeResp.StatusCode);

            int versionAfterRemove;
            using (var scope = factory.Services.CreateScope())
            {
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                versionAfterRemove = (await db.HostingOccasions.SingleAsync(h => h.Id == occasionId)).Version;
            }
            Assert.Equal(versionAfterUpsert + 1, versionAfterRemove);

            var removeSse = Encoding.UTF8.GetString(sseBody.ToArray());
            Assert.Contains("event: hosting_updated", removeSse);
            Assert.Contains($"\"occasionVersion\":{versionAfterRemove}", removeSse);
        }
        finally
        {
            sseManager.RemoveConnection(connId);
        }
    }
}
