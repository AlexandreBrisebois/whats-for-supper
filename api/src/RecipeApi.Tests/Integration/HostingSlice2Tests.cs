using System.Net;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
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

public class HostingSlice2Tests
{
    private static readonly DateTimeOffset FixedUtc = DateTimeOffset.Parse("2026-10-05T14:00:00Z");
    private static readonly DateOnly Today = new(2026, 10, 5);

    private sealed class TestClock(DateTimeOffset utcNow) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = utcNow;
    }

    private static async Task<(Recipe R1, Recipe R2, Recipe R3, Recipe R4)> SeedRecipesAsync(RecipeDbContext db)
    {
        Recipe Make(string name, string ing) => new()
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = $"{name} description",
            Ingredients = $"[\"{ing}\"]",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([(ing, "1", null)], 4),
            IsReady = true,
            IsDiscoverable = true,
            Servings = 4,
            MealTypes = ["Supper"],
        };

        var r1 = Make("Homemade Lasagna", "pasta");
        var r2 = Make("Herb Roast Chicken", "chicken");
        var r3 = Make("Lemon Berry Tart", "lemon");
        var r4 = Make("Garlic Butter Salmon", "salmon");
        db.Recipes.AddRange(r1, r2, r3, r4);
        await db.SaveChangesAsync();
        return (r1, r2, r3, r4);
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
        Guid[]? excludedFamilyMemberIds = null,
        object[]? memberDietaryRestrictions = null)
    {
        var resp = await hostClient.PostAsJsonAsync("/api/hosting", new
        {
            supperDate = date.ToString("yyyy-MM-dd"),
            title,
            guests,
            excludedFamilyMemberIds,
            memberDietaryRestrictions,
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
    public async Task HouseholdMembers_ToggleOutDeactivatesLink_ReIncludeRestores_AndNewMemberNotAutoAdded()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _, _) = await SeedRecipesAsync(db);

        var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        db.FamilyMembers.Add(sam);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();
        var saturday = Today.AddDays(5);
        var (occasionId, created) = await CreateOccasionAsync(hostClient, saturday);
        Assert.Equal(2, created.GetProperty("headcount").GetInt32());
        Assert.Equal(2, created.GetProperty("portions").GetInt32());

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var samPid = created.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("familyMemberId").ValueKind == JsonValueKind.String && p.GetProperty("familyMemberId").GetGuid() == sam.Id)
            .GetProperty("id").GetGuid();
        var samToken = await IssueLinkAsync(hostClient, occasionId, samPid);

        using var guestClient = factory.CreateClient();
        var readActive = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{samToken}"));
        Assert.Equal("voting", readActive.GetProperty("state").GetString());

        var toggleOutResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            toggleFamilyMemberId = sam.Id,
            included = false,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, toggleOutResp.StatusCode);
        var toggledOut = await ReadDataAsync(toggleOutResp);
        Assert.Equal(1, toggledOut.GetProperty("headcount").GetInt32());
        Assert.Equal(1, toggledOut.GetProperty("portions").GetInt32());
        var samRowOut = toggledOut.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("id").GetGuid() == samPid);
        Assert.False(samRowOut.GetProperty("included").GetBoolean());

        var readOut = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{samToken}"));
        Assert.Equal("expired", readOut.GetProperty("state").GetString());
        Assert.Equal("notActive", readOut.GetProperty("expiredReason").GetString());

        var writeOut = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{samToken}/votes/{r1.Id}", new
        {
            vote = "like",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Gone, writeOut.StatusCode);

        var toggleInResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            toggleFamilyMemberId = sam.Id,
            included = true,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, toggleInResp.StatusCode);
        var toggledIn = await ReadDataAsync(toggleInResp);
        Assert.Equal(2, toggledIn.GetProperty("headcount").GetInt32());
        Assert.Equal(2, toggledIn.GetProperty("portions").GetInt32());

        var readBack = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{samToken}"));
        Assert.Equal("voting", readBack.GetProperty("state").GetString());
        var voteBack = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{samToken}/votes/{r1.Id}", new
        {
            vote = "like",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, voteBack.StatusCode);

        var createLeoResp = await hostClient.PostAsJsonAsync("/api/family", new { name = "Leo" });
        Assert.Equal(HttpStatusCode.Created, createLeoResp.StatusCode);
        var leoData = await ReadDataAsync(createLeoResp);
        var leoId = leoData.GetProperty("id").GetGuid();

        var afterLeo = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
        Assert.Equal(2, afterLeo.GetProperty("headcount").GetInt32());
        Assert.Equal(2, afterLeo.GetProperty("portions").GetInt32());
        Assert.DoesNotContain(afterLeo.GetProperty("participants").EnumerateArray(),
            p => p.GetProperty("familyMemberId").ValueKind == JsonValueKind.String && p.GetProperty("familyMemberId").GetGuid() == leoId);

        var includeLeoResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            toggleFamilyMemberId = leoId,
            included = true,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, includeLeoResp.StatusCode);
        var afterIncludeLeo = await ReadDataAsync(includeLeoResp);
        Assert.Equal(3, afterIncludeLeo.GetProperty("headcount").GetInt32());
        Assert.Equal(3, afterIncludeLeo.GetProperty("portions").GetInt32());
        Assert.Contains(afterIncludeLeo.GetProperty("participants").EnumerateArray(),
            p => p.GetProperty("familyMemberId").ValueKind == JsonValueKind.String && p.GetProperty("familyMemberId").GetGuid() == leoId && p.GetProperty("included").GetBoolean());
    }

    [Fact]
    public async Task PatchOccasion_UpdatesTitle_ValidatesLength_AndBlankFallsBack()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var hostClient = factory.CreateAuthenticatedClient();

        var (occasionId, _) = await CreateOccasionAsync(hostClient, Today.AddDays(5), "Initial Title");

        var tooLong = string.Concat(Enumerable.Repeat("🎂", 81));
        var badTitleResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            title = tooLong,
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, badTitleResp.StatusCode);

        var eighty = string.Concat(Enumerable.Repeat("🎂", 80));
        var okResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            title = $"  {eighty}  ",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, okResp.StatusCode);
        Assert.Equal(eighty, (await ReadDataAsync(okResp)).GetProperty("title").GetString());

        var blankResp = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            title = "   ",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, blankResp.StatusCode);
        Assert.Equal("We're hosting", (await ReadDataAsync(blankResp)).GetProperty("title").GetString());

        var emptyPatch = await hostClient.PatchAsJsonAsync($"/api/hosting/{occasionId}", new
        {
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, emptyPatch.StatusCode);
    }

    [Fact]
    public async Task GuestManagement_ValidatesNameRule_UniqueCaseInsensitive_AndConcurrentAddPreservesOthers()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(4),
            guests: [new { name = "Grandma" }]);

        var grandmaPid = created.GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("displayName").GetString() == "Grandma")
            .GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);

        var blankResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "   ",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, blankResp.StatusCode);

        var longNameResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = string.Concat(Enumerable.Repeat("🧑", 61)),
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, longNameResp.StatusCode);

        var longDietaryResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "Grandpa",
            dietaryRestrictions = new string('x', 201),
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.BadRequest, longDietaryResp.StatusCode);

        var dupResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "  grandma ",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, dupResp.StatusCode);
        var dupErr = JsonDocument.Parse(await dupResp.Content.ReadAsStringAsync()).RootElement;
        Assert.Contains("Grandma is already on the list", dupErr.GetProperty("message").GetString());

        using var guestClient = factory.CreateClient();
        var addHostGuest = hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "Uncle Sam",
            dietaryRestrictions = "  no celery ",
            mutationId = Guid.NewGuid(),
        });
        var addPlusOne = guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
        {
            name = "Cousin Alex",
            dietaryRestrictions = "vegan",
            mutationId = Guid.NewGuid(),
        });
        var responses = await Task.WhenAll(addHostGuest, addPlusOne);
        Assert.Equal(HttpStatusCode.OK, responses[0].StatusCode);
        Assert.Equal(HttpStatusCode.Created, responses[1].StatusCode);

        var afterOverview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
        Assert.Equal(4, afterOverview.GetProperty("headcount").GetInt32());
        Assert.Equal(4, afterOverview.GetProperty("portions").GetInt32());
        var names = afterOverview.GetProperty("participants").EnumerateArray().Select(p => p.GetProperty("displayName").GetString()).ToList();
        Assert.Contains("Uncle Sam", names);
        Assert.Contains("Cousin Alex", names);
    }

    [Fact]
    public async Task RemoveGuest_DeletesTokenRow_ReturnsNotActiveAnd410_DropsVotesAndDietary_AndSyncsHeadcount()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(4),
            guests:
            [
                new { name = "Grandma", dietaryRestrictions = "no nuts" },
                new { name = "Uncle Sam", dietaryRestrictions = "no garlic" },
            ]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var memberPid = participants.Single(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var uncleSamPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Uncle Sam").GetProperty("id").GetGuid();

        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var uncleSamToken = await IssueLinkAsync(hostClient, occasionId, uncleSamPid);

        using var guestClient = factory.CreateClient();
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() })).StatusCode);
        Assert.Equal(HttpStatusCode.OK, (await guestClient.PutAsJsonAsync($"/api/hosting/guest/{uncleSamToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() })).StatusCode);

        var deleteMemberResp = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/participants/{memberPid}");
        Assert.Equal(HttpStatusCode.Conflict, deleteMemberResp.StatusCode);

        var deleteResp = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/participants/{uncleSamPid}");
        Assert.Equal(HttpStatusCode.OK, deleteResp.StatusCode);
        var afterDelete = await ReadDataAsync(deleteResp);
        Assert.Equal(2, afterDelete.GetProperty("headcount").GetInt32());
        Assert.Equal(2, afterDelete.GetProperty("portions").GetInt32());
        Assert.DoesNotContain(afterDelete.GetProperty("participants").EnumerateArray(), p => p.GetProperty("id").GetGuid() == uncleSamPid);

        var tallyR1 = afterDelete.GetProperty("tally").EnumerateArray().Single(t => t.GetProperty("recipeId").GetGuid() == r1.Id);
        Assert.Equal(1, tallyR1.GetProperty("likes").GetInt32());

        db.ChangeTracker.Clear();
        Assert.False(await db.HostingGuestTokens.AnyAsync(t => t.ParticipantId == uncleSamPid));

        var readRemoved = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{uncleSamToken}"));
        Assert.Equal("expired", readRemoved.GetProperty("state").GetString());
        Assert.Equal("notActive", readRemoved.GetProperty("expiredReason").GetString());

        var voteRemoved = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{uncleSamToken}/votes/{r2.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Gone, voteRemoved.StatusCode);

        var dietaryRemoved = await guestClient.PutAsJsonAsync($"/api/hosting/guest/{uncleSamToken}/dietary-restrictions", new { dietaryRestrictions = "new", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.Gone, dietaryRemoved.StatusCode);

        var reAddResp = await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/participants", new
        {
            name = "Uncle Sam",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.OK, reAddResp.StatusCode);
        var reAdded = (await ReadDataAsync(reAddResp)).GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("displayName").GetString() == "Uncle Sam");
        Assert.NotEqual(uncleSamPid, reAdded.GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, reAdded.GetProperty("dietaryRestrictions").ValueKind);
    }

    [Fact]
    public async Task RemoveCandidate_ClearsOnlyThatDishVotes_AndCompletedAtDistinguishesMidVotingFromNewDishes()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, r3, r4) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(4),
            guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r3.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var grandpaToken = await IssueLinkAsync(hostClient, occasionId, grandpaPid);

        using var guestClient = factory.CreateClient();
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}", new { vote = "pass", mutationId = Guid.NewGuid() });

        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandpaToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandpaToken}/votes/{r2.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        var grandpaFinish = await ReadDataAsync(await guestClient.PutAsJsonAsync($"/api/hosting/guest/{grandpaToken}/votes/{r3.Id}", new { vote = "pass", mutationId = Guid.NewGuid() }));
        Assert.True(grandpaFinish.GetProperty("hasCompletedOnce").GetBoolean());

        clock.UtcNow = clock.UtcNow.AddSeconds(5);
        var delCandidateResp = await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{r2.Id}");
        Assert.Equal(HttpStatusCode.OK, delCandidateResp.StatusCode);
        var afterDel = await ReadDataAsync(delCandidateResp);
        Assert.Equal(2, afterDel.GetProperty("shortlist").GetArrayLength());
        Assert.DoesNotContain(afterDel.GetProperty("shortlist").EnumerateArray(), s => s.GetProperty("recipeId").GetGuid() == r2.Id);
        var tallyR1 = afterDel.GetProperty("tally").EnumerateArray().Single(t => t.GetProperty("recipeId").GetGuid() == r1.Id);
        Assert.Equal(2, tallyR1.GetProperty("likes").GetInt32());

        clock.UtcNow = clock.UtcNow.AddSeconds(5);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r4.Id, mutationId = Guid.NewGuid() });

        var grandmaView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.False(grandmaView.GetProperty("me").GetProperty("hasCompletedOnce").GetBoolean());
        Assert.Empty(grandmaView.GetProperty("newDishIds").EnumerateArray());

        var grandpaView = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandpaToken}"));
        Assert.True(grandpaView.GetProperty("me").GetProperty("hasCompletedOnce").GetBoolean());
        var newDishIds = grandpaView.GetProperty("newDishIds").EnumerateArray().Select(x => x.GetGuid()).ToList();
        Assert.Equal([r4.Id], newDishIds);

        Assert.Equal(HttpStatusCode.NotFound, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{r2.Id}")).StatusCode);

        db.ChangeTracker.Clear();
        var occ = await db.HostingOccasions.SingleAsync(o => o.Id == occasionId);
        occ.Status = "cancelled";
        await db.SaveChangesAsync();
        Assert.Equal(HttpStatusCode.Conflict, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/candidates/{r1.Id}")).StatusCode);
    }

    [Fact]
    public async Task PastGuests_OrdersNewestFirst_CapsAt50_HonorsFilters_AndOmitsUnvotedCancelledPlusOnes()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, _, _, _) = await SeedRecipesAsync(db);

        var occasions = new List<HostingOccasion>();
        for (var i = 1; i <= 52; i++)
        {
            var docJson = JsonSerializer.Serialize(new
            {
                schemaVersion = 1,
                title = i == 5 ? "Christmas Eve" : $"Past Supper {i:D2}",
                shortlist = Array.Empty<object>(),
                participants = new[]
                {
                    new
                    {
                        id = Guid.NewGuid(),
                        kind = "guest",
                        name = $"Guest {i}",
                        included = true,
                        active = true,
                        tokenVersion = 1,
                        dietaryRestrictions = i == 5 ? "no dairy" : (string?)null,
                    },
                },
                votes = new Dictionary<string, object>(),
            });
            occasions.Add(new HostingOccasion
            {
                Id = Guid.NewGuid(),
                SupperDate = Today.AddDays(-i),
                Status = "chosen",
                Document = docJson,
                CreatedAt = FixedUtc.AddDays(-i),
                UpdatedAt = FixedUtc.AddDays(-i),
            });
        }

        var ownerPid = Guid.NewGuid();
        var beaPid = Guid.NewGuid();
        var unvotedPlusOnePid = Guid.NewGuid();
        var votedPlusOnePid = Guid.NewGuid();
        var cancelledId = Guid.NewGuid();
        var cancelledDocJson = JsonSerializer.Serialize(new
        {
            schemaVersion = 1,
            title = "",
            shortlist = Array.Empty<object>(),
            participants = new object[]
            {
                new { id = ownerPid, kind = "guest", name = "Grandma", included = true, active = true, tokenVersion = 1 },
                new { id = beaPid, kind = "guest", name = "Aunt Bea", included = true, active = true, tokenVersion = 1 },
                new { id = unvotedPlusOnePid, kind = "guest", name = "Cousin Alex", addedBy = (Guid?)ownerPid, included = true, active = true, tokenVersion = 1 },
                new { id = votedPlusOnePid, kind = "guest", name = "Cousin Pat", addedBy = (Guid?)ownerPid, included = true, active = true, tokenVersion = 1, dietaryRestrictions = "no soy" },
            },
            votes = new Dictionary<string, object>
            {
                [votedPlusOnePid.ToString("D")] = new Dictionary<string, string> { [r1.Id.ToString("D")] = "like" },
            },
        });
        occasions.Add(new HostingOccasion
        {
            Id = cancelledId,
            SupperDate = Today.AddDays(3),
            Status = "cancelled",
            Document = cancelledDocJson,
            CreatedAt = FixedUtc,
            UpdatedAt = FixedUtc,
        });

        occasions.Add(new HostingOccasion
        {
            Id = Guid.NewGuid(),
            SupperDate = Today.AddDays(5),
            Status = "open",
            Document = JsonSerializer.Serialize(new { schemaVersion = 1, title = "Future Open", shortlist = Array.Empty<object>(), participants = Array.Empty<object>(), votes = new Dictionary<string, object>() }),
            CreatedAt = FixedUtc,
            UpdatedAt = FixedUtc,
        });
        occasions.Add(new HostingOccasion
        {
            Id = Guid.NewGuid(),
            SupperDate = Today.AddDays(6),
            Status = "chosen",
            Document = JsonSerializer.Serialize(new { schemaVersion = 1, title = "Future Chosen", shortlist = Array.Empty<object>(), participants = Array.Empty<object>(), votes = new Dictionary<string, object>() }),
            CreatedAt = FixedUtc,
            UpdatedAt = FixedUtc,
        });

        db.HostingOccasions.AddRange(occasions);
        await db.SaveChangesAsync();

        using var hostClient = factory.CreateAuthenticatedClient();

        var listData = await ReadDataAsync(await hostClient.GetAsync("/api/hosting/past-guests"));
        var items = listData.GetProperty("occasions").EnumerateArray().ToList();
        Assert.Equal(50, items.Count);
        Assert.Equal(cancelledId, items[0].GetProperty("occasionId").GetGuid());
        Assert.Equal("We're hosting", items[0].GetProperty("title").GetString());
        Assert.Equal(3, items[0].GetProperty("guestCount").GetInt32());
        var cancelledNames = items[0].GetProperty("guests").EnumerateArray().Select(g => g.GetProperty("name").GetString()).ToList();
        Assert.Contains("Grandma", cancelledNames);
        Assert.Contains("Aunt Bea", cancelledNames);
        Assert.Contains("Cousin Pat", cancelledNames);
        Assert.DoesNotContain("Cousin Alex", cancelledNames);

        var searchData = await ReadDataAsync(await hostClient.GetAsync("/api/hosting/past-guests?q=CHRISTMAS"));
        var searchItems = searchData.GetProperty("occasions").EnumerateArray().ToList();
        Assert.Single(searchItems);
        Assert.Equal("Christmas Eve", searchItems[0].GetProperty("title").GetString());
        Assert.Equal("no dairy", searchItems[0].GetProperty("guests")[0].GetProperty("dietaryRestrictions").GetString());

        var exclData = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/past-guests?excludeOccasionId={cancelledId}"));
        var exclItems = exclData.GetProperty("occasions").EnumerateArray().ToList();
        Assert.Equal(50, exclItems.Count);
        Assert.DoesNotContain(exclItems, x => x.GetProperty("occasionId").GetGuid() == cancelledId);
        Assert.Equal(Today.AddDays(-1).ToString("yyyy-MM-dd"), exclItems[0].GetProperty("supperDate").GetString());
    }

    [Fact]
    public async Task DietaryRestrictions_ValidateReplacePrefill_ScrubFromOtherGuests_AndEmitHostingUpdatedOnly()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _, _) = await SeedRecipesAsync(db);

        var sam = new FamilyMember { Id = Guid.NewGuid(), Name = "Sam", CreatedAt = FixedUtc, UpdatedAt = FixedUtc };
        db.FamilyMembers.Add(sam);
        await db.SaveChangesAsync();

        var sseManager = factory.Services.GetRequiredService<SseConnectionManager>();
        var sseCtx = new DefaultHttpContext();
        var sseBody = new MemoryStream();
        sseCtx.Response.Body = sseBody;
        sseManager.AddConnection(sseCtx.Response);

        using var hostClient = factory.CreateAuthenticatedClient();

        var (pastId, _) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(1),
            title: "Christmas Eve",
            memberDietaryRestrictions: [new { familyMemberId = sam.Id, dietaryRestrictions = "no dairy" }]);

        var defaults = await ReadDataAsync(await hostClient.GetAsync("/api/hosting/setup-defaults"));
        var samDefault = defaults.GetProperty("members").EnumerateArray().Single(m => m.GetProperty("familyMemberId").GetGuid() == sam.Id);
        Assert.Equal("no dairy", samDefault.GetProperty("dietaryRestrictions").GetString());
        Assert.Equal("Christmas Eve", samDefault.GetProperty("dietaryRestrictionsFrom").GetString());

        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(5),
            "Dietary Check",
            guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);

        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var grandpaToken = await IssueLinkAsync(hostClient, occasionId, grandpaPid);

        var tooLong = new string('a', 201);
        Assert.Equal(HttpStatusCode.BadRequest, (await hostClient.PutAsJsonAsync(
            $"/api/hosting/{occasionId}/participants/{grandmaPid}/dietary-restrictions",
            new { dietaryRestrictions = tooLong, mutationId = Guid.NewGuid() })).StatusCode);

        using var guestClient = factory.CreateClient();
        Assert.Equal(HttpStatusCode.BadRequest, (await guestClient.PutAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/dietary-restrictions",
            new { dietaryRestrictions = tooLong, mutationId = Guid.NewGuid() })).StatusCode);

        sseBody.SetLength(0);

        var saveGuestResp = await guestClient.PutAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/dietary-restrictions",
            new { dietaryRestrictions = "  no peanuts  ", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, saveGuestResp.StatusCode);
        Assert.Equal("no peanuts", (await ReadDataAsync(saveGuestResp)).GetProperty("dietaryRestrictions").GetString());

        var sseText = Encoding.UTF8.GetString(sseBody.ToArray());
        Assert.Contains("event: hosting_updated", sseText);
        Assert.Contains("\"revision\":null", sseText);
        Assert.DoesNotContain("event: week_updated", sseText);

        var grandpaRaw = await (await guestClient.GetAsync($"/api/hosting/guest/{grandpaToken}")).Content.ReadAsStringAsync();
        Assert.DoesNotContain("no peanuts", grandpaRaw, StringComparison.Ordinal);

        sseBody.SetLength(0);
        var hostUpdateResp = await hostClient.PutAsJsonAsync(
            $"/api/hosting/{occasionId}/participants/{grandmaPid}/dietary-restrictions",
            new { dietaryRestrictions = "   ", mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, hostUpdateResp.StatusCode);
        var grandmaOverview = (await ReadDataAsync(hostUpdateResp)).GetProperty("participants").EnumerateArray()
            .Single(p => p.GetProperty("id").GetGuid() == grandmaPid);
        Assert.Equal(JsonValueKind.Null, grandmaOverview.GetProperty("dietaryRestrictions").ValueKind);

        var sseTextHost = Encoding.UTF8.GetString(sseBody.ToArray());
        Assert.Contains("event: hosting_updated", sseTextHost);
        Assert.Contains("\"revision\":null", sseTextHost);
        Assert.DoesNotContain("event: week_updated", sseTextHost);
    }

    [Fact]
    public async Task HandoffGrant_Enforces30MinExpiry_VoteAndFirstTimeDietaryOnly_Revocation_AndBlocksGetHandoffPlusOne()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(4),
            "Handoff Test",
            guests:
            [
                new { name = "Grandma" },
                new { name = "Grandpa" },
                new { name = "Aunt May", dietaryRestrictions = "no shellfish" },
                new { name = "Uncle Sam" },
            ]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var memberPid = participants.Single(p => p.GetProperty("kind").GetString() == "household").GetProperty("id").GetGuid();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
        var auntMayPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Aunt May").GetProperty("id").GetGuid();
        var uncleSamPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Uncle Sam").GetProperty("id").GetGuid();

        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var uncleSamToken = await IssueLinkAsync(hostClient, occasionId, uncleSamPid);

        using var guestClient = factory.CreateClient();

        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{uncleSamToken}/votes/{r1.Id}", new { vote = "like", mutationId = Guid.NewGuid() });
        await guestClient.PutAsJsonAsync($"/api/hosting/guest/{uncleSamToken}/votes/{r2.Id}", new { vote = "pass", mutationId = Guid.NewGuid() });

        Assert.Equal(HttpStatusCode.Conflict, (await guestClient.PostAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/handoff",
            new { participantId = memberPid, mutationId = Guid.NewGuid() })).StatusCode);

        Assert.Equal(HttpStatusCode.Conflict, (await guestClient.PostAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/handoff",
            new { participantId = uncleSamPid, mutationId = Guid.NewGuid() })).StatusCode);

        var mayHandoffResp = await guestClient.PostAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/handoff",
            new { participantId = auntMayPid, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, mayHandoffResp.StatusCode);
        var mayRaw = await mayHandoffResp.Content.ReadAsStringAsync();
        Assert.DoesNotContain("no shellfish", mayRaw, StringComparison.Ordinal);
        var mayGrantDto = await ReadDataAsync(mayHandoffResp);
        var mayGrant = mayGrantDto.GetProperty("grant").GetString()!;
        Assert.StartsWith("h_", mayGrant);
        Assert.True(mayGrantDto.GetProperty("hasDietaryRestrictions").GetBoolean());

        using var mayDietaryReq = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/dietary-restrictions")
        {
            Content = JsonContent.Create(new { dietaryRestrictions = "override", mutationId = Guid.NewGuid() }),
        };
        mayDietaryReq.Headers.Add("X-Hosting-Grant", mayGrant);
        Assert.Equal(HttpStatusCode.Conflict, (await guestClient.SendAsync(mayDietaryReq)).StatusCode);

        var grandpaHandoffResp = await guestClient.PostAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/handoff",
            new { participantId = grandpaPid, mutationId = Guid.NewGuid() });
        Assert.Equal(HttpStatusCode.OK, grandpaHandoffResp.StatusCode);
        var grandpaGrantDto = await ReadDataAsync(grandpaHandoffResp);
        var grandpaGrant = grandpaGrantDto.GetProperty("grant").GetString()!;
        Assert.False(grandpaGrantDto.GetProperty("hasDietaryRestrictions").GetBoolean());
        Assert.Equal(2, grandpaGrantDto.GetProperty("unvotedRecipeIds").GetArrayLength());

        using (var req = new HttpRequestMessage(HttpMethod.Get, $"/api/hosting/guest/{grandmaToken}"))
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.Forbidden, (await guestClient.SendAsync(req)).StatusCode);
        }
        using (var req = new HttpRequestMessage(HttpMethod.Post, $"/api/hosting/guest/{grandmaToken}/handoff")
        {
            Content = JsonContent.Create(new { participantId = auntMayPid, mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.Forbidden, (await guestClient.SendAsync(req)).StatusCode);
        }
        using (var req = new HttpRequestMessage(HttpMethod.Post, $"/api/hosting/guest/{grandmaToken}/plus-ones")
        {
            Content = JsonContent.Create(new { name = "Sneaky", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.Forbidden, (await guestClient.SendAsync(req)).StatusCode);
        }

        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/votes/{r1.Id}")
        {
            Content = JsonContent.Create(new { vote = "like", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.OK, (await guestClient.SendAsync(req)).StatusCode);
        }

        var grandmaCheck = await ReadDataAsync(await guestClient.GetAsync($"/api/hosting/guest/{grandmaToken}"));
        Assert.False(grandmaCheck.GetProperty("me").GetProperty("hasVoted").GetBoolean());
        var grandpaOther = grandmaCheck.GetProperty("otherGuests").EnumerateArray().Single(g => g.GetProperty("participantId").GetGuid() == grandpaPid);
        Assert.False(grandpaOther.GetProperty("voted").GetBoolean());

        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/dietary-restrictions")
        {
            Content = JsonContent.Create(new { dietaryRestrictions = "gluten free", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.OK, (await guestClient.SendAsync(req)).StatusCode);
        }
        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/dietary-restrictions")
        {
            Content = JsonContent.Create(new { dietaryRestrictions = "changed", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.Conflict, (await guestClient.SendAsync(req)).StatusCode);
        }

        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}")
        {
            Content = JsonContent.Create(new { vote = "pass", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant + "x");
            Assert.Equal(HttpStatusCode.Forbidden, (await guestClient.SendAsync(req)).StatusCode);
        }

        clock.UtcNow = clock.UtcNow.AddMinutes(30);
        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}")
        {
            Content = JsonContent.Create(new { vote = "pass", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", grandpaGrant);
            Assert.Equal(HttpStatusCode.Forbidden, (await guestClient.SendAsync(req)).StatusCode);
        }

        clock.UtcNow = FixedUtc;
        var freshGrant = (await ReadDataAsync(await guestClient.PostAsJsonAsync(
            $"/api/hosting/guest/{grandmaToken}/handoff",
            new { participantId = grandpaPid, mutationId = Guid.NewGuid() }))).GetProperty("grant").GetString()!;

        Assert.Equal(HttpStatusCode.OK, (await hostClient.DeleteAsync($"/api/hosting/{occasionId}/participants/{grandpaPid}")).StatusCode);
        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}")
        {
            Content = JsonContent.Create(new { vote = "pass", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", freshGrant);
            var goneResp = await guestClient.SendAsync(req);
            Assert.True(goneResp.StatusCode is HttpStatusCode.Gone or HttpStatusCode.Forbidden);
        }

        db.ChangeTracker.Clear();
        var occRow = await db.HostingOccasions.SingleAsync(o => o.Id == occasionId);
        var occNode = JsonNode.Parse(occRow.Document)!.AsObject();
        foreach (var pNode in occNode["participants"]!.AsArray())
        {
            if (pNode!["id"]!.GetValue<Guid>() == auntMayPid)
                pNode["tokenVersion"] = pNode["tokenVersion"]!.GetValue<int>() + 1;
        }
        occRow.Document = occNode.ToJsonString();
        await db.SaveChangesAsync();

        using (var req = new HttpRequestMessage(HttpMethod.Put, $"/api/hosting/guest/{grandmaToken}/votes/{r2.Id}")
        {
            Content = JsonContent.Create(new { vote = "like", mutationId = Guid.NewGuid() }),
        })
        {
            req.Headers.Add("X-Hosting-Grant", mayGrant);
            var bumpedResp = await guestClient.SendAsync(req);
            Assert.True(bumpedResp.StatusCode is HttpStatusCode.Forbidden or HttpStatusCode.Gone);
        }
    }

    [Fact]
    public async Task PlusOnes_CreateSyncsHeadcount_Throttle12PerMinWithRetryAfter_AndReplayDoesNotDoubleCount()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var (r1, r2, _, _) = await SeedRecipesAsync(db);

        using var hostClient = factory.CreateAuthenticatedClient();
        var (occasionId, created) = await CreateOccasionAsync(
            hostClient,
            Today.AddDays(4),
            "PlusOne Throttle",
            guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r1.Id, mutationId = Guid.NewGuid() });
        await hostClient.PostAsJsonAsync($"/api/hosting/{occasionId}/candidates", new { recipeId = r2.Id, mutationId = Guid.NewGuid() });

        var participants = created.GetProperty("participants").EnumerateArray().ToList();
        var grandmaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandma").GetProperty("id").GetGuid();
        var grandpaPid = participants.Single(p => p.GetProperty("displayName").GetString() == "Grandpa").GetProperty("id").GetGuid();
        var grandmaToken = await IssueLinkAsync(hostClient, occasionId, grandmaPid);
        var grandpaToken = await IssueLinkAsync(hostClient, occasionId, grandpaPid);

        using var guestClient = factory.CreateClient();

        var dup = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
        {
            name = "grandpa",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Conflict, dup.StatusCode);

        var replayMutation = Guid.NewGuid();
        var firstResp = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
        {
            name = "Plus 01",
            dietaryRestrictions = "no olives",
            mutationId = replayMutation,
        });
        Assert.Equal(HttpStatusCode.Created, firstResp.StatusCode);
        var firstGrant = await ReadDataAsync(firstResp);
        Assert.StartsWith("h_", firstGrant.GetProperty("grant").GetString()!);
        Assert.True(firstGrant.GetProperty("hasDietaryRestrictions").GetBoolean());

        for (var r = 0; r < 5; r++)
        {
            var replayResp = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
            {
                name = "Plus 01",
                dietaryRestrictions = "no olives",
                mutationId = replayMutation,
            });
            Assert.Equal(HttpStatusCode.Created, replayResp.StatusCode);
            Assert.Equal(firstGrant.GetProperty("targetParticipantId").GetGuid(), (await ReadDataAsync(replayResp)).GetProperty("targetParticipantId").GetGuid());
        }

        for (var i = 2; i <= 12; i++)
        {
            var ok = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
            {
                name = $"Plus {i:D2}",
                mutationId = Guid.NewGuid(),
            });
            Assert.Equal(HttpStatusCode.Created, ok.StatusCode);
        }

        var throttled = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
        {
            name = "Plus 13",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.TooManyRequests, throttled.StatusCode);
        Assert.True(throttled.Headers.TryGetValues("Retry-After", out var retryValues));
        Assert.True(int.Parse(Assert.Single(retryValues)) >= 1);

        var grandpaPlusOne = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandpaToken}/plus-ones", new
        {
            name = "Grandpa Plus 1",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, grandpaPlusOne.StatusCode);

        clock.UtcNow = clock.UtcNow.AddSeconds(61);
        var afterExpiry = await guestClient.PostAsJsonAsync($"/api/hosting/guest/{grandmaToken}/plus-ones", new
        {
            name = "Plus 14",
            mutationId = Guid.NewGuid(),
        });
        Assert.Equal(HttpStatusCode.Created, afterExpiry.StatusCode);

        var overview = await ReadDataAsync(await hostClient.GetAsync($"/api/hosting/{occasionId}"));
        Assert.Equal(17, overview.GetProperty("headcount").GetInt32());
        Assert.Equal(17, overview.GetProperty("portions").GetInt32());
        var plus01Row = overview.GetProperty("participants").EnumerateArray().Single(p => p.GetProperty("displayName").GetString() == "Plus 01");
        Assert.Equal("Grandma", plus01Row.GetProperty("addedByName").GetString());
    }

    [Fact]
    public async Task SupperServings_MarksActiveHostingNotEditable_AndRejectsPutServings()
    {
        var clock = new TestClock(FixedUtc);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(clock);
        using var hostClient = factory.CreateAuthenticatedClient();

        var saturday = Today.AddDays(5);
        await CreateOccasionAsync(
            hostClient,
            saturday,
            "Portions Sync",
            guests: [new { name = "Grandma" }, new { name = "Grandpa" }]);

        var servingsResp = await hostClient.GetAsync($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={Today:yyyy-MM-dd}");
        Assert.Equal(HttpStatusCode.OK, servingsResp.StatusCode);
        var servings = await ReadDataAsync(servingsResp);
        var satServings = servings.GetProperty("days").EnumerateArray().Single(d => d.GetProperty("date").GetString() == saturday.ToString("yyyy-MM-dd"));
        Assert.Equal(3, satServings.GetProperty("servings").GetInt32());
        Assert.False(satServings.GetProperty("editable").GetBoolean());

        var putResp = await hostClient.PutAsJsonAsync("/api/schedule/servings", new
        {
            referenceWeekStartDate = Today.ToString("yyyy-MM-dd"),
            weekOffset = 0,
            expectedVersion = servings.GetProperty("version").GetString(),
            days = new[] { new { date = saturday.ToString("yyyy-MM-dd"), servings = 10 } },
        });
        Assert.Equal(HttpStatusCode.BadRequest, putResp.StatusCode);
    }
}
