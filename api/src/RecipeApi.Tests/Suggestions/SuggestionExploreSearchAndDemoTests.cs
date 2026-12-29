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

public class SuggestionExploreSearchAndDemoTests
{
    private sealed class MutableClock(DateTimeOffset initial) : IClock
    {
        public DateTimeOffset UtcNow { get; set; } = initial;
    }

    private static async Task<(TestWebApplicationFactory Factory, MutableClock Clock)> CreateHostAsync()
    {
        var clock = new MutableClock(new DateTimeOffset(2026, 10, 14, 12, 0, 0, TimeSpan.Zero));
        var publisher = new Mock<IScheduleEventPublisher>();
        var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            clock: clock,
            configureServices: services =>
            {
                services.AddScoped<IScheduleEventPublisher>(_ => publisher.Object);
            });
        return (factory, clock);
    }

    private static Recipe MakeRecipe(string name, DateTimeOffset? lastCookedDate = null, DateTimeOffset? createdAt = null) => new()
    {
        Id = Guid.NewGuid(),
        Name = name,
        IsReady = true,
        IsDiscoverable = true,
        SupperSuitable = true,
        MealTypes = ["Supper"],
        LastCookedDate = lastCookedDate,
        CreatedAt = createdAt ?? new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero),
        UpdatedAt = new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero)
    };

    [Fact]
    public async Task LibraryExplore_RanksUnblockedBoostsFirstKeepsHideVisibleAndRotatesGeneration()
    {
        var (factory, clock) = await CreateHostAsync();
        await using var _ = factory;

        var boostedSingle = MakeRecipe("BoostedSingle", lastCookedDate: clock.UtcNow.AddDays(-2));
        var boostedAgreed = MakeRecipe("BoostedAgreed", lastCookedDate: clock.UtcNow.AddDays(-1));
        var boostedPlanned = MakeRecipe("BoostedPlanned", lastCookedDate: clock.UtcNow.AddDays(-3));
        var neverCooked = MakeRecipe("NeverCooked", lastCookedDate: null);
        var hidden = MakeRecipe("HiddenDish", lastCookedDate: clock.UtcNow.AddDays(-20));

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(boostedSingle, boostedAgreed, boostedPlanned, neverCooked, hidden);
            var evtId = Guid.NewGuid();
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = evtId,
                Date = DateOnly.FromDateTime(clock.UtcNow.UtcDateTime).AddDays(2),
                Status = CalendarEventStatus.Planned,
                Dishes = [new SupperDish { OccurrenceId = evtId, RecipeId = boostedPlanned.Id, Role = "main", Position = 0 }]
            });
            await db.SaveChangesAsync();
        }

        using var dietitian = new McpTestClient(factory.CreateClient(), "dietitian");
        using var specials = new McpTestClient(factory.CreateClient(), "grocery-specials");
        await dietitian.InitializeAsync();
        await specials.InitializeAsync();

        await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = boostedSingle.Id, intent = "boost", priority = 2 },
                new { recipeId = boostedAgreed.Id, intent = "boost", priority = 2 },
                new { recipeId = boostedPlanned.Id, intent = "boost", priority = 1 },
                new { recipeId = hidden.Id, intent = "hide" }
            }
        });
        await specials.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = boostedAgreed.Id, intent = "boost", priority = 2 }
            }
        });

        using var authClient = factory.CreateAuthenticatedClient();
        var page1 = await authClient.GetFromJsonAsync<JsonElement>("/api/recipes?page=1&limit=10&order=explore");
        var ids = page1.GetProperty("recipes").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        var generation1 = page1.GetProperty("historyGeneration").GetString();

        Assert.Equal(5, ids.Count);
        Assert.Equal(boostedAgreed.Id, ids[0]);
        Assert.Equal(boostedSingle.Id, ids[1]);
        Assert.Equal(neverCooked.Id, ids[2]);
        Assert.Contains(hidden.Id, ids);
        Assert.Contains(boostedPlanned.Id, ids);
        Assert.NotEqual(boostedPlanned.Id, ids[0]);

        await dietitian.CallToolAsync("remove_suggestions", new { recipeIds = new[] { boostedSingle.Id } });
        var stalePage2 = await authClient.GetAsync($"/api/recipes?page=2&limit=2&order=explore&historyGeneration={Uri.EscapeDataString(generation1!)}");
        Assert.Equal(HttpStatusCode.Conflict, stalePage2.StatusCode);

        clock.UtcNow = clock.UtcNow.AddDays(8);
        var afterExpiry = await authClient.GetFromJsonAsync<JsonElement>("/api/recipes?page=1&limit=10&order=explore");
        var idsAfterExpiry = afterExpiry.GetProperty("recipes").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()).ToList();
        Assert.Equal(neverCooked.Id, idsAfterExpiry[0]);
    }

    [Fact]
    public async Task SearchBrowse_RanksUnblockedBoostsAheadOfAffinityAndCoolsDownPlanned()
    {
        var (factory, clock) = await CreateHostAsync();
        await using var _ = factory;

        var boosted = MakeRecipe("BoostedSearchDish", lastCookedDate: clock.UtcNow.AddDays(-1));
        var promoted = MakeRecipe("PromotedAffinityDish", lastCookedDate: clock.UtcNow.AddDays(-60));
        var plannedBoost = MakeRecipe("PlannedBoostSearch", lastCookedDate: clock.UtcNow.AddDays(-5));
        var hidden = MakeRecipe("HiddenSearchDish", lastCookedDate: clock.UtcNow.AddDays(-10));

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(boosted, promoted, plannedBoost, hidden);
            db.RecipeSearchAffinityFacts.Add(new RecipeSearchAffinityFact
            {
                RecipeId = promoted.Id,
                Affinity = 10,
                LastCookedOn = DateOnly.FromDateTime(clock.UtcNow.UtcDateTime).AddDays(-60)
            });
            var evtId = Guid.NewGuid();
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = evtId,
                Date = DateOnly.FromDateTime(clock.UtcNow.UtcDateTime).AddDays(3),
                Status = CalendarEventStatus.Planned,
                Dishes = [new SupperDish { OccurrenceId = evtId, RecipeId = plannedBoost.Id, Role = "main", Position = 0 }]
            });
            await db.SaveChangesAsync();
        }

        using var dietitian = new McpTestClient(factory.CreateClient(), "dietitian");
        await dietitian.InitializeAsync();
        await dietitian.CallToolAsync("set_suggestions", new
        {
            items = new object[]
            {
                new { recipeId = boosted.Id, intent = "boost", priority = 1 },
                new { recipeId = plannedBoost.Id, intent = "boost", priority = 1 },
                new { recipeId = hidden.Id, intent = "hide" }
            }
        });

        using var authClient = factory.CreateAuthenticatedClient();
        var searchResp = await authClient.PostAsJsonAsync("/api/recipes/search", new
        {
            query = "",
            order = "explore",
            limit = 10
        });
        searchResp.EnsureSuccessStatusCode();
        var body = await searchResp.Content.ReadFromJsonAsync<JsonElement>();
        var results = body.GetProperty("results").EnumerateArray().ToList();
        var ids = results.Select(x => x.GetProperty("id").GetGuid()).ToList();

        Assert.Equal(boosted.Id, ids[0]);
        Assert.Equal(promoted.Id, ids[1]);
        Assert.Contains(hidden.Id, ids);
        Assert.Contains(plannedBoost.Id, ids);

        var nextPage = await authClient.PostAsJsonAsync("/api/recipes/search", new
        {
            query = "",
            limit = 1
        });
        var firstCursor = (await nextPage.Content.ReadFromJsonAsync<JsonElement>())
            .GetProperty("nextCursor").GetString();
        Assert.False(string.IsNullOrEmpty(firstCursor));

        await dietitian.CallToolAsync("remove_suggestions", new { recipeIds = new[] { boosted.Id } });
        var staleResp = await authClient.PostAsJsonAsync("/api/recipes/search", new
        {
            query = "",
            limit = 1,
            continuationToken = firstCursor
        });
        Assert.Equal(HttpStatusCode.Conflict, staleResp.StatusCode);
    }

    [Fact]
    public void DemoDispositions_ClearsAgentSuggestionsOnDemoReset()
    {
        Assert.True(RecoveryDemoBaselineCoordinator.DemoDispositions.TryGetValue("agent_suggestions", out var disposition));
        Assert.Equal("clear", disposition);
    }
}
