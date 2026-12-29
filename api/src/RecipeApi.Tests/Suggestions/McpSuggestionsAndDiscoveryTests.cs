using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Suggestions;

public class McpSuggestionsAndDiscoveryTests
{
    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    private static async Task<(TestWebApplicationFactory Factory, Mock<IScheduleEventPublisher> Publisher, MutableClock Clock)> CreateHostAsync()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 10, 14, 12, 0, 0, TimeSpan.Zero));
        var publisher = new Mock<IScheduleEventPublisher>();
        var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock: clock,
            configureServices: services =>
            {
                services.AddScoped<IScheduleEventPublisher>(_ => publisher.Object);
            });
        return (factory, publisher, clock);
    }

    private static Recipe MakeRecipe(string name, bool discoverable = true, bool cookedSuppressed = false, bool rotationHumanOff = false, bool supperSuitable = true, DateTimeOffset? lastCookedDate = null) => new()
    {
        Id = Guid.NewGuid(),
        Name = name,
        IsReady = true,
        IsDiscoverable = discoverable,
        CookedSuppressed = cookedSuppressed,
        RotationHumanOff = rotationHumanOff,
        SupperSuitable = supperSuitable,
        MealTypes = supperSuitable ? ["Supper"] : ["Dessert"],
        LastCookedDate = lastCookedDate,
        CreatedAt = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero),
        UpdatedAt = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero)
    };

    private static async Task SeedRecipesAsync(IServiceProvider services, params Recipe[] recipes)
    {
        using var scope = services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.Recipes.AddRange(recipes);
        await db.SaveChangesAsync();
    }

    [Fact]
    public async Task McpEndpoint_Returns401WithoutHearthCredentials()
    {
        var (factory, _, _) = await CreateHostAsync();
        await using var _ = factory;

        using var client = new McpTestClient(factory.CreateClient(), agentId: "dietitian", includeAuth: false);
        var response = await client.PostRawAsync(new { jsonrpc = "2.0", id = 1, method = "tools/list", @params = new { } });

        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
    }

    [Theory]
    [InlineData(true, null)]
    [InlineData(false, "")]
    [InlineData(false, "   ")]
    [InlineData(false, "bad agent id")]
    [InlineData(false, "agent/with/slash")]
    [InlineData(false, "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa")]
    public async Task McpEndpoint_Returns400ForMissingOrMalformedAgentId(bool omitHeader, string? agentId)
    {
        var (factory, _, _) = await CreateHostAsync();
        await using var _ = factory;

        using var client = new McpTestClient(factory.CreateClient(), agentId: agentId, includeAuth: true);
        var response = await client.PostRawAsync(
            new { jsonrpc = "2.0", id = 1, method = "tools/list", @params = new { } },
            overrideAgentId: agentId,
            omitAgentId: omitHeader);

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task SetListRemoveSuggestions_IsolatesAgentsAndComposesMultiAgentAgreement()
    {
        var (factory, publisher, clock) = await CreateHostAsync();
        await using var _ = factory;

        var salmon = MakeRecipe("Salmon");
        var cod = MakeRecipe("Cod");
        var pasta = MakeRecipe("Pasta");
        await SeedRecipesAsync(factory.Services, salmon, cod, pasta);

        using var dietitian = new McpTestClient(factory.CreateClient(), "dietitian");
        using var specials = new McpTestClient(factory.CreateClient(), "grocery-specials");
        await dietitian.InitializeAsync();
        await specials.InitializeAsync();

        var (setResult1, setErr1) = await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = salmon.Id, intent = "boost", priority = 2, ttlSeconds = 3 * 86400 },
                new { recipeId = cod.Id, intent = "boost", priority = 2 },
                new { recipeId = pasta.Id, intent = "hide" }
            }
        });
        Assert.False(setErr1, setResult1.ToString());

        var (setResult2, setErr2) = await specials.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = salmon.Id, intent = "boost", priority = 2 }
            }
        });
        Assert.False(setErr2, setResult2.ToString());

        var (dList, dErr) = await dietitian.CallToolAsync("list_my_suggestions");
        Assert.False(dErr);
        Assert.Equal(3, dList.GetProperty("items").GetArrayLength());

        var (sList, sErr) = await specials.CallToolAsync("list_my_suggestions");
        Assert.False(sErr);
        Assert.Equal(1, sList.GetProperty("items").GetArrayLength());

        using var authClient = factory.CreateAuthenticatedClient();
        authClient.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        var discJson = await authClient.GetFromJsonAsync<JsonElement>("/api/discovery");
        var discIds = discJson.GetProperty("data").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Equal([salmon.Id, cod.Id], discIds);

        var libJson = await authClient.GetFromJsonAsync<JsonElement>("/api/recipes?page=1&limit=20");
        var libIds = libJson.GetProperty("recipes").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Contains(pasta.Id, libIds);

        var (_, rmErr) = await specials.CallToolAsync("remove_suggestions", new { recipeIds = new[] { salmon.Id } });
        Assert.False(rmErr);

        var (dListAfter, _) = await dietitian.CallToolAsync("list_my_suggestions");
        Assert.Equal(3, dListAfter.GetProperty("items").GetArrayLength());

        publisher.Verify(p => p.PublishAllSuggestionsInvalidatedAsync(), Times.AtLeast(3));

        clock.UtcNow = clock.UtcNow.AddDays(4);
        var discAfterExpiry = await authClient.GetFromJsonAsync<JsonElement>("/api/discovery");
        var discIdsAfterExpiry = discAfterExpiry.GetProperty("data").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Equal([cod.Id, salmon.Id], discIdsAfterExpiry);
    }

    [Fact]
    public async Task SetSuggestions_EnforcesHumanPrecedenceAndRejectsInvalidBatchAtomically()
    {
        var (factory, publisher, _) = await CreateHostAsync();
        await using var _ = factory;

        var humanOff = MakeRecipe("HumanOff", discoverable: false, rotationHumanOff: true);
        var dessert = MakeRecipe("Dessert", discoverable: false, supperSuitable: false);
        var normal = MakeRecipe("Normal", discoverable: true);
        await SeedRecipesAsync(factory.Services, humanOff, dessert, normal);

        using var dietitian = new McpTestClient(factory.CreateClient(), "dietitian");
        await dietitian.InitializeAsync();

        var (_, errHumanOff) = await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = normal.Id, intent = "boost", priority = 1 },
                new { recipeId = humanOff.Id, intent = "boost", priority = 2 }
            }
        });
        Assert.True(errHumanOff);

        var (afterHumanOff, _) = await dietitian.CallToolAsync("list_my_suggestions");
        Assert.Equal(0, afterHumanOff.GetProperty("items").GetArrayLength());

        var (_, errDessert) = await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[] { new { recipeId = dessert.Id, intent = "show" } }
        });
        Assert.True(errDessert);

        var (_, hideErr) = await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[] { new { recipeId = normal.Id, intent = "hide" } }
        });
        Assert.False(hideErr);

        using var authClient = factory.CreateAuthenticatedClient();
        var patchResponse = await authClient.PatchAsJsonAsync($"/api/recipes/{normal.Id}", new { isDiscoverable = true });
        patchResponse.EnsureSuccessStatusCode();

        var (afterHumanOn, _) = await dietitian.CallToolAsync("list_my_suggestions");
        Assert.Equal(0, afterHumanOn.GetProperty("items").GetArrayLength());
        publisher.Verify(p => p.PublishAllSuggestionsInvalidatedAsync(), Times.AtLeast(2));
    }

    [Fact]
    public async Task DiscoveryAndSuggestions_RespectCooldownLiftVoteConvergenceAndLiveLikedPool1()
    {
        var (factory, _, clock) = await CreateHostAsync();
        await using var _ = factory;

        var cooledBoost = MakeRecipe("CooledBoost", discoverable: false, cookedSuppressed: true, lastCookedDate: clock.UtcNow.AddDays(-2));
        var cooledShow = MakeRecipe("CooledShow", discoverable: false, cookedSuppressed: true, lastCookedDate: clock.UtcNow.AddDays(-3));
        var liveLiked = MakeRecipe("LiveLiked", discoverable: true, lastCookedDate: clock.UtcNow.AddDays(-20));
        var plannedBoost = MakeRecipe("PlannedBoost", discoverable: true, lastCookedDate: clock.UtcNow.AddDays(-10));
        var hidden = MakeRecipe("HiddenPasta", discoverable: true, lastCookedDate: clock.UtcNow.AddDays(-15));

        var member2 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 2", CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
        await SeedRecipesAsync(factory.Services, cooledBoost, cooledShow, liveLiked, plannedBoost, hidden);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.FamilyMembers.Add(member2);
            db.RecipeVotes.Add(new RecipeVote { RecipeId = liveLiked.Id, FamilyMemberId = member2.Id, Vote = VoteType.Like, VotedAt = clock.UtcNow });
            db.RecipeVotes.Add(new RecipeVote { RecipeId = liveLiked.Id, FamilyMemberId = factory.DefaultFamilyMemberId, Vote = VoteType.Like, VotedAt = clock.UtcNow });
            var evtId = Guid.NewGuid();
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = evtId,
                Date = DateOnly.FromDateTime(clock.UtcNow.UtcDateTime).AddDays(10),
                Status = CalendarEventStatus.Planned,
                Dishes = [new SupperDish { OccurrenceId = evtId, RecipeId = plannedBoost.Id, Role = "main", Position = 0 }]
            });
            await db.SaveChangesAsync();
        }

        using var dietitian = new McpTestClient(factory.CreateClient(), "dietitian");
        await dietitian.InitializeAsync();
        var (_, setErr) = await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = cooledBoost.Id, intent = "boost", priority = 1 },
                new { recipeId = plannedBoost.Id, intent = "boost", priority = 2 },
                new { recipeId = cooledShow.Id, intent = "show" },
                new { recipeId = hidden.Id, intent = "hide" }
            }
        });
        Assert.False(setErr);

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var r = await db.Recipes.FindAsync(cooledBoost.Id);
            Assert.False(r!.IsDiscoverable);
            Assert.True(r.CookedSuppressed);
            Assert.False(r.RotationHumanOff);
        }

        var member3 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 3", CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.FamilyMembers.Add(member3);
            await db.SaveChangesAsync();
        }

        using var authClient = factory.CreateAuthenticatedClient();
        authClient.DefaultRequestHeaders.Add("X-Family-Member-Id", member3.Id.ToString());
        var discJson = await authClient.GetFromJsonAsync<JsonElement>("/api/discovery");
        var discIds = discJson.GetProperty("data").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Equal([liveLiked.Id, cooledBoost.Id, cooledShow.Id], discIds);

        var gapJson = await authClient.GetFromJsonAsync<JsonElement>("/api/schedule/fill-the-gap?weekOffset=0");
        var gapIds = gapJson.GetProperty("data").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Equal(liveLiked.Id, gapIds[0]);
        Assert.Equal(cooledBoost.Id, gapIds[1]);
        Assert.DoesNotContain(hidden.Id, gapIds);
        Assert.Contains(cooledShow.Id, gapIds);
    }
}
