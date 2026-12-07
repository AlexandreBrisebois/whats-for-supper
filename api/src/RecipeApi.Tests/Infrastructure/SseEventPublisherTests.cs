using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Infrastructure;

/// <summary>
/// Verifies that each <see cref="SseEventPublisher"/> method calls
/// <see cref="SseConnectionManager.BroadcastAsync"/> with the correct
/// event type string and a serialised payload that matches the contract.
/// </summary>
public class SseEventPublisherTests
{
    [Fact]
    public async Task PublishGroceryExtrasUpdatedAsync_UsesDedicatedAbsoluteWeekPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);
        var week = new DateOnly(2026, 10, 19);
        var extra = new GroceryExtraDto(Guid.NewGuid(), Guid.NewGuid(), week, "Coffee", "coffee", "Beverages", false, 2, "extra", false);

        await publisher.PublishGroceryExtrasUpdatedAsync(week, [extra]);

        var (eventType, data) = ParseSseFrame(ReadBody(body));
        Assert.Equal("grocery_extras_updated", eventType);
        Assert.Equal("2026-10-19", data.GetProperty("weekStartDate").GetString());
        Assert.Equal(extra.Id, data.GetProperty("groceryExtras")[0].GetProperty("id").GetGuid());
    }
    // -------------------------------------------------------------------------
    // Helpers
    // -------------------------------------------------------------------------

    /// <summary>
    /// Creates a real <see cref="SseConnectionManager"/> wired to an in-memory
    /// response body so we can inspect the raw SSE bytes without network I/O.
    /// </summary>
    private static (SseConnectionManager Manager, MemoryStream Body) MakeManager()
    {
        var manager = new SseConnectionManager();
        var ctx = new DefaultHttpContext();
        var body = new MemoryStream();
        ctx.Response.Body = body;
        manager.AddConnection(ctx.Response);
        return (manager, body);
    }

    private static string ReadBody(MemoryStream body)
    {
        body.Position = 0;
        return Encoding.UTF8.GetString(body.ToArray());
    }

    /// <summary>
    /// Parses the raw SSE frame and returns (eventType, dataJson).
    /// Expected format: "event: {type}\ndata: {json}\n\n"
    /// </summary>
    private static (string EventType, JsonElement Data) ParseSseFrame(string raw)
    {
        var lines = raw.Split('\n', StringSplitOptions.RemoveEmptyEntries);
        var eventType = lines[0].Replace("event: ", "").Trim();
        var dataJson = lines[1].Replace("data: ", "").Trim();
        return (eventType, JsonDocument.Parse(dataJson).RootElement);
    }

    // -------------------------------------------------------------------------
    // PublishSlotUpdatedAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task NonCookingSlotUpdate_CarriesCustomMessage()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);
        await publisher.PublishSlotUpdatedAsync(new DateOnly(2026, 10, 12), 3, new NotCookingPlan(new NotCookingDetailsDto("custom", "Birthday supper")));
        var (_, data) = ParseSseFrame(ReadBody(body));
        Assert.Equal("notCooking", data.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal("custom", data.GetProperty("plan").GetProperty("notCooking").GetProperty("kind").GetString());
        Assert.Equal("Birthday supper", data.GetProperty("plan").GetProperty("notCooking").GetProperty("customLabel").GetString());
    }

    [Fact]
    public async Task PublishSlotUpdatedAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var date = new DateOnly(2025, 6, 15);
        var recipe = new ScheduleRecipeDto(Guid.NewGuid(), "Lasagna", "/img/lasagna.jpg");
        const int status = 0;

        var occurrence = Guid.NewGuid();
        await publisher.PublishSlotUpdatedAsync(date, status, new MealPlan([new SupperDishDto("main", recipe)]), occurrenceId: occurrence);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("slot_updated", eventType);
        Assert.Equal("2025-06-15", data.GetProperty("date").GetString());
        Assert.Equal("meal", data.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(recipe.Id.ToString(), data.GetProperty("plan").GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetString());
        Assert.Equal(status, data.GetProperty("status").GetInt32());
        Assert.Equal(occurrence, data.GetProperty("occurrenceId").GetGuid());
        Assert.True(data.TryGetProperty("revision", out _));
        Assert.False(data.TryGetProperty("recipe", out _));
        Assert.False(data.TryGetProperty("nonCooking", out _));
    }

    [Fact]
    public async Task PublishSlotUpdatedAsync_EmptyPlan_SerializesEmptyKindInPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        await publisher.PublishSlotUpdatedAsync(new DateOnly(2025, 6, 15), 3, new NotCookingPlan(new NotCookingDetailsDto("order_in")));

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("slot_updated", eventType);
        Assert.Equal("notCooking", data.GetProperty("plan").GetProperty("kind").GetString());
        Assert.Equal(3, data.GetProperty("status").GetInt32());
    }

    [Fact]
    public async Task PublishSlotUpdatedAsync_EmitsExplicitSupperPlanForAllKinds()
    {
        var date = new DateOnly(2026, 10, 12);
        var recipe = new ScheduleRecipeDto(Guid.NewGuid(), "Lasagna", "/img/lasagna.jpg");

        // Meal
        {
            var (manager, body) = MakeManager();
            var publisher = new SseEventPublisher(manager);
            await publisher.PublishSlotUpdatedAsync(date, 1, new MealPlan([new SupperDishDto("main", recipe)]));
            var (_, data) = ParseSseFrame(ReadBody(body));
            var plan = data.GetProperty("plan");
            Assert.Equal("meal", plan.GetProperty("kind").GetString());
            Assert.Equal("main", plan.GetProperty("dishes")[0].GetProperty("role").GetString());
            Assert.Equal(recipe.Id.ToString(), plan.GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetString());
        }

        // NotCooking (custom)
        {
            var (manager, body) = MakeManager();
            var publisher = new SseEventPublisher(manager);
            var nc = new NotCookingPlan(new NotCookingDetailsDto("custom", "Pizza night"));
            await publisher.PublishSlotUpdatedAsync(date, 3, nc);
            var (_, data) = ParseSseFrame(ReadBody(body));
            var plan = data.GetProperty("plan");
            Assert.Equal("notCooking", plan.GetProperty("kind").GetString());
            Assert.Equal("custom", plan.GetProperty("notCooking").GetProperty("kind").GetString());
            Assert.Equal("Pizza night", plan.GetProperty("notCooking").GetProperty("customLabel").GetString());
        }

        // Mystery
        {
            var (manager, body) = MakeManager();
            var publisher = new SseEventPublisher(manager);
            await publisher.PublishSlotUpdatedAsync(date, 3, new MysteryPlan());
            var (_, data) = ParseSseFrame(ReadBody(body));
            var plan = data.GetProperty("plan");
            Assert.Equal("mystery", plan.GetProperty("kind").GetString());
            Assert.False(plan.TryGetProperty("notCooking", out _));
        }

        // Empty
        {
            var (manager, body) = MakeManager();
            var publisher = new SseEventPublisher(manager);
            await publisher.PublishSlotUpdatedAsync(date, 0, new EmptyPlan());
            var (_, data) = ParseSseFrame(ReadBody(body));
            Assert.Equal("empty", data.GetProperty("plan").GetProperty("kind").GetString());
        }
    }

    // -------------------------------------------------------------------------
    // PublishWeekUpdatedAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task PublishWeekUpdatedAsync_PreparationUsesExplicitLowerCamelReceiptAndOccurrenceAssociation()
    {
        var (manager, body) = MakeManager();
        var occurrence = Guid.NewGuid(); var recipe = Guid.NewGuid();
        var preparation = new SupperPreparationDto { PreparedOn = new(2026, 10, 13), PreparedAtUtc = DateTimeOffset.Parse("2026-10-13T12:00:00Z"), Servings = 6, OriginalServings = 2, PortionContext = "dated", PlanToken = "v1." + new string('A', 43), ServingVersion = new string('A', 64) };
        var schedule = new ScheduleDays(0, false, 0, [new("Friday", "2026-10-16", 2, OccurrenceId: occurrence, Preparation: preparation) { Plan = new MealPlan([new SupperDishDto("main", new(recipe, "Pasta", ""))]) }],
            new RecipeApi.Services.DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()).Capture(DateTimeOffset.Parse("2026-10-13T12:00:00Z")), new(2026, 10, 12));
        await new SseEventPublisher(manager).PublishWeekUpdatedAsync(schedule);
        var (_, data) = ParseSseFrame(ReadBody(body)); var day = data.GetProperty("schedule").GetProperty("days")[0];
        Assert.Equal(occurrence, day.GetProperty("occurrenceId").GetGuid()); Assert.Equal(recipe, day.GetProperty("plan").GetProperty("dishes")[0].GetProperty("recipe").GetProperty("id").GetGuid());
        var receipt = day.GetProperty("preparation");
        Assert.Equal(new[] { "originalServings", "planToken", "portionContext", "preparedAtUtc", "preparedOn", "servingVersion", "servings" }, receipt.EnumerateObject().Select(p => p.Name).OrderBy(x => x, StringComparer.Ordinal));
        Assert.Equal("2026-10-13", receipt.GetProperty("preparedOn").GetString()); Assert.Equal(6, receipt.GetProperty("servings").GetInt32());
    }

    [Theory]
    [InlineData("updating")]
    [InlineData("failed")]
    public async Task PublishWeekUpdatedAsync_ServingFreshnessUsesCaseSensitiveContractNames(string status)
    {
        var (manager, body) = MakeManager();
        var workflow = Guid.NewGuid();
        var schedule = new ScheduleDays(0, false, 0, [],
            new RecipeApi.Services.DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build())
                .Capture(DateTimeOffset.Parse("2026-10-12T12:00:00Z")), new DateOnly(2026, 10, 12)) {
            GroceryRefresh = new ServingGroceryRefreshDto(status, "pending-input", "old-applied", "old-reset", workflow),
        };
        await new SseEventPublisher(manager).PublishWeekUpdatedAsync(schedule);
        var (_, data) = ParseSseFrame(ReadBody(body));
        var freshness = data.GetProperty("schedule").GetProperty("groceryRefresh");
        Assert.Equal(status, freshness.GetProperty("status").GetString());
        Assert.Equal("pending-input", freshness.GetProperty("version").GetString());
        Assert.Equal("old-applied", freshness.GetProperty("appliedVersion").GetString());
        Assert.Equal("old-reset", freshness.GetProperty("resetSummaryVersion").GetString());
        Assert.Equal(workflow, freshness.GetProperty("workflowId").GetGuid());
        Assert.Equal(new[] { "appliedVersion", "resetSummaryVersion", "status", "version", "workflowId" },
            freshness.EnumerateObject().Select(x => x.Name).OrderBy(x => x, StringComparer.Ordinal));
    }

    [Fact]
    public async Task PublishWeekUpdatedAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var schedule = new ScheduleDays(0, false, 0, [],
            new RecipeApi.Services.DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build())
                .Capture(DateTimeOffset.Parse("2026-10-12T01:30:00Z")), new DateOnly(2026, 10, 12))
        {
            Revision = 12,
        };

        await publisher.PublishWeekUpdatedAsync(schedule);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("week_updated", eventType);
        Assert.Equal(0, data.GetProperty("schedule").GetProperty("weekOffset").GetInt32());
        Assert.Equal(12, data.GetProperty("schedule").GetProperty("revision").GetInt64());
    }

    // -------------------------------------------------------------------------
    // PublishVoteUpdatedAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task PublishVoteUpdatedAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var recipeId = Guid.NewGuid();
        const int voteCount = 3;

        await publisher.PublishVoteUpdatedAsync(recipeId, voteCount);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("vote_updated", eventType);
        Assert.Equal(recipeId.ToString(), data.GetProperty("recipeId").GetString());
        Assert.Equal(voteCount, data.GetProperty("voteCount").GetInt32());
    }

    // -------------------------------------------------------------------------
    // PublishSmartDefaultsUpdatedAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task PublishSmartDefaultsUpdatedAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var defaults = new SmartDefaultsDto(0, 4, 3, [], [], 0, new DateOnly(2025, 1, 6));

        await publisher.PublishSmartDefaultsUpdatedAsync(0, defaults);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("smart_defaults_updated", eventType);
        Assert.Equal(0, data.GetProperty("weekOffset").GetInt32());
        Assert.Equal(4, data.GetProperty("defaults").GetProperty("familySize").GetInt32());
    }

    // -------------------------------------------------------------------------
    // PublishFillTheGapInvalidatedAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task PublishFillTheGapInvalidatedAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        await publisher.PublishFillTheGapInvalidatedAsync(1, new DateOnly(2025, 1, 13));

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("fill_the_gap_invalidated", eventType);
        Assert.Equal(1, data.GetProperty("weekOffset").GetInt32());
    }

    // -------------------------------------------------------------------------
    // PublishRecipeReadyAsync
    // -------------------------------------------------------------------------

    [Fact]
    public async Task PublishRecipeReadyAsync_BroadcastsCorrectEventTypeAndPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var recipeId = Guid.NewGuid();
        const string name = "Spaghetti Carbonara";
        var imageUrl = $"/api/recipes/{recipeId}/image/0";

        await publisher.PublishRecipeReadyAsync(recipeId, name, imageUrl);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("recipe_ready", eventType);
        Assert.Equal(recipeId.ToString(), data.GetProperty("recipeId").GetString());
        Assert.Equal(name, data.GetProperty("name").GetString());
        Assert.Equal(imageUrl, data.GetProperty("imageUrl").GetString());
    }

    [Fact]
    public async Task PublishRecipeReadyAsync_NullImageUrl_SerializesNullInPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var recipeId = Guid.NewGuid();

        await publisher.PublishRecipeReadyAsync(recipeId, "No Image Recipe", null);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("recipe_ready", eventType);
        Assert.Equal(recipeId.ToString(), data.GetProperty("recipeId").GetString());
        Assert.Equal("No Image Recipe", data.GetProperty("name").GetString());
        Assert.Equal(JsonValueKind.Null, data.GetProperty("imageUrl").ValueKind);
    }

    [Fact]
    public async Task PublishRecipeReadyAsync_WithSuspectedDuplicate_SerializesFlagInPayload()
    {
        var (manager, body) = MakeManager();
        var publisher = new SseEventPublisher(manager);

        var recipeId = Guid.NewGuid();

        await publisher.PublishRecipeReadyAsync(recipeId, "Duplicate Pasta", null, isSuspectedDuplicate: true);

        var (eventType, data) = ParseSseFrame(ReadBody(body));

        Assert.Equal("recipe_ready", eventType);
        Assert.True(data.TryGetProperty("isSuspectedDuplicate", out var flag) && flag.GetBoolean());
    }

    // -------------------------------------------------------------------------
    // Capture isolation from VotingSession recalculation / broadcasts
    // -------------------------------------------------------------------------

    [Fact]
    public async Task CaptureLifecycleBroadcasts_DoNotInvokeVotingSessionOrEmitVotingUpdates()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync();
        using (var seedScope = factory.Services.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<RecipeApi.Data.RecipeDbContext>();
            var recipe = new RecipeApi.Models.Recipe
            {
                Id = Guid.NewGuid(),
                Name = "Active Round Candidate",
                MealTypes = ["Supper"],
                IsReady = true,
                IsDiscoverable = true,
            };
            db.Recipes.Add(recipe);
            await db.SaveChangesAsync();

            var voting = seedScope.ServiceProvider.GetRequiredService<ScheduleVotingService>();
            await voting.OpenVotingAsync(1);
        }

        var manager = factory.Services.GetRequiredService<SseConnectionManager>();
        var ctx = new DefaultHttpContext();
        var body = new MemoryStream();
        ctx.Response.Body = body;
        manager.AddConnection(ctx.Response);

        var innerScopeFactory = factory.Services.GetRequiredService<IServiceScopeFactory>();
        var spyScopeFactory = new CountingScopeFactory(innerScopeFactory);
        using var session = new VotingSession(spyScopeFactory, NullLogger<VotingSession>.Instance);
        var publisher = new SseEventPublisher(manager, session);

        var recipeId = Guid.NewGuid();
        var workflowId = Guid.NewGuid();

        await publisher.PublishRecipeReadyAsync(recipeId, "Tomato Soup", "/img/soup.jpg");
        await publisher.PublishRecipeSearchableAsync(recipeId, "Tomato Soup");
        await publisher.PublishRecipeFailedAsync(recipeId, workflowId, "Extraction failed", "extract_recipe", null);

        Assert.Equal(0, spyScopeFactory.ScopeCount);

        var frames = ParseAllSseFrames(ReadBody(body));
        Assert.Equal(
            ["recipe_ready", "recipe_searchable", "recipe_failed"],
            frames.Select(f => f.EventType).ToArray());
        Assert.DoesNotContain(frames, f => f.EventType is "voting_session_updated" or "smart_defaults_updated");
    }

    private static List<(string EventType, JsonElement Data)> ParseAllSseFrames(string raw)
    {
        var frames = new List<(string EventType, JsonElement Data)>();
        foreach (var block in raw.Split("\n\n", StringSplitOptions.RemoveEmptyEntries))
        {
            frames.Add(ParseSseFrame(block + "\n\n"));
        }
        return frames;
    }

    private sealed class CountingScopeFactory(IServiceScopeFactory inner) : IServiceScopeFactory
    {
        private int _scopeCount;
        public int ScopeCount => Volatile.Read(ref _scopeCount);

        public IServiceScope CreateScope()
        {
            Interlocked.Increment(ref _scopeCount);
            return inner.CreateScope();
        }
    }
}
