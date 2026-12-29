using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Suggestions;
using Xunit;

namespace RecipeApi.Tests.Mcp;

public class WfsMcpReadToolsTests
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

    [Fact]
    public async Task ToolsList_ExposesAllEightAgentBffTools()
    {
        var (factory, _) = await CreateHostAsync();
        await using var _ = factory;

        using var client = new McpTestClient(factory.CreateClient(), "dietitian");
        await client.InitializeAsync();
        var list = await client.ListToolsAsync();
        var names = list.GetProperty("result").GetProperty("tools").EnumerateArray()
            .Select(t => t.GetProperty("name").GetString()!)
            .OrderBy(n => n, StringComparer.Ordinal)
            .ToList();

        Assert.Equal([
            "get_historical_interest",
            "get_meal_plans",
            "get_recipes",
            "list_my_suggestions",
            "list_recipe_manifest",
            "remove_suggestions",
            "search_recipes",
            "set_suggestions"
        ], names);
    }

    [Fact]
    public async Task RecipeManifestAndBatchGetRecipes_SupportsIncrementalSyncDeletionsAndSchemaOrgV3()
    {
        var (factory, clock) = await CreateHostAsync();
        await using var _ = factory;

        var t0 = clock.UtcNow.AddDays(-10);
        var t1 = clock.UtcNow.AddDays(-2);
        var t2 = clock.UtcNow.AddDays(-1);

        var salmon = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Baked Salmon",
            Description = "Simple herb salmon",
            IsReady = true,
            IsDiscoverable = true,
            CookedSuppressed = false,
            RotationHumanOff = false,
            SupperSuitable = true,
            MealTypes = ["Supper"],
            Focuses = ["seafood"],
            Rating = RecipeRating.Love,
            Notes = "Family favorite",
            Servings = 4,
            RawMetadata = """
                {
                  "@context": "https://schema.org",
                  "@type": "Recipe",
                  "name": "Baked Salmon",
                  "recipeYield": "4 servings",
                  "suitableForDiet": ["https://schema.org/GlutenFreeDiet"],
                  "nutrition": { "@type": "NutritionInformation", "calories": "320 calories" },
                  "supply": [{ "@type": "HowToSupply", "identifier": "salmon-fillet", "name": "salmon fillet" }],
                  "recipeInstructions": [{ "@type": "HowToSection", "name": "Prep", "itemListElement": [{ "@type": "HowToStep", "identifier": "s1-1", "text": "Bake at 400F." }] }]
                }
                """,
            CreatedAt = t0,
            UpdatedAt = t1,
            LastCookedDate = t0
        };
        var softDeleted = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Old Stew",
            IsReady = true,
            IsDiscoverable = false,
            MealTypes = ["Supper"],
            CreatedAt = t0,
            UpdatedAt = t2,
            DeletedAt = t2
        };
        var physicalDeletedId = Guid.NewGuid();
        var missingId = Guid.NewGuid();

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(salmon, softDeleted);
            db.RecipePhysicalDeletions.Add(new RecipePhysicalDeletion
            {
                RecipeId = physicalDeletedId,
                OperationId = Guid.NewGuid(),
                Kind = "delete",
                Payload = "{}",
                PayloadHash = "h",
                RecipeHash = "r",
                CreatedAt = t2,
                FilesDeliveredAt = t2,
                FilesRemoved = true,
                CompletedAt = t2
            });
            await db.SaveChangesAsync();
        }

        using var client = new McpTestClient(factory.CreateClient(), "dietitian");
        await client.InitializeAsync();

        var (fullManifest, fullErr) = await client.CallToolAsync("list_recipe_manifest");
        Assert.False(fullErr, fullManifest.ToString());
        var fullItems = fullManifest.GetProperty("items").EnumerateArray().ToList();
        Assert.Single(fullItems);
        Assert.Equal(salmon.Id, fullItems[0].GetProperty("id").GetGuid());
        Assert.True(fullItems[0].GetProperty("isDiscoverable").GetBoolean());
        Assert.True(fullItems[0].GetProperty("supperSuitable").GetBoolean());

        var (deltaManifest, deltaErr) = await client.CallToolAsync("list_recipe_manifest", new { updatedSince = t1 });
        Assert.False(deltaErr, deltaManifest.ToString());
        var deletedIds = deltaManifest.GetProperty("deletedRecipeIds").EnumerateArray().Select(x => x.GetGuid()).ToList();
        Assert.Contains(softDeleted.Id, deletedIds);
        Assert.Contains(physicalDeletedId, deletedIds);

        var (batch, batchErr) = await client.CallToolAsync("get_recipes", new
        {
            recipeIds = new[] { salmon.Id, softDeleted.Id, missingId }
        });
        Assert.False(batchErr, batch.ToString());
        var recipes = batch.GetProperty("recipes").EnumerateArray().ToList();
        Assert.Single(recipes);
        var entry = recipes[0];
        Assert.Equal(salmon.Id, entry.GetProperty("id").GetGuid());
        Assert.Equal("Family favorite", entry.GetProperty("notes").GetString());
        Assert.Contains("seafood", entry.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()));
        var doc = entry.GetProperty("schemaOrg");
        Assert.Equal("Recipe", doc.GetProperty("@type").GetString());
        Assert.Equal("4 servings", doc.GetProperty("recipeYield").GetString());
        Assert.Equal("320 calories", doc.GetProperty("nutrition").GetProperty("calories").GetString());
        var notFound = batch.GetProperty("notFoundIds").EnumerateArray().Select(x => x.GetGuid()).ToList();
        Assert.Contains(softDeleted.Id, notFound);
        Assert.Contains(missingId, notFound);

        var tooMany = Enumerable.Range(0, 51).Select(_ => Guid.NewGuid()).ToArray();
        var (_, tooManyErr) = await client.CallToolAsync("get_recipes", new { recipeIds = tooMany });
        Assert.True(tooManyErr);

        var (search, searchErr) = await client.CallToolAsync("search_recipes", new { query = "", limit = 10 });
        Assert.False(searchErr, search.ToString());
        Assert.Contains(salmon.Id, search.GetProperty("results").EnumerateArray().Select(x => x.GetProperty("id").GetGuid()));
    }

    [Fact]
    public async Task GetMealPlansAndHistoricalInterest_ReturnsPortionsExtrasNonCookingAndAnonymousMatches()
    {
        var (factory, clock) = await CreateHostAsync();
        await using var _ = factory;

        var today = DateOnly.FromDateTime(clock.UtcNow.UtcDateTime);
        var monday = today.AddDays(-((int)today.DayOfWeek + 6) % 7);

        var mainDish = new Recipe { Id = Guid.NewGuid(), Name = "Roast Chicken", IsReady = true, IsDiscoverable = true, MealTypes = ["Supper"], CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
        var sideDish = new Recipe { Id = Guid.NewGuid(), Name = "Garlic Bread", IsReady = true, IsDiscoverable = true, MealTypes = ["Side"], CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
        var histDish = new Recipe { Id = Guid.NewGuid(), Name = "Chili", IsReady = true, IsDiscoverable = true, MealTypes = ["Supper"], CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
        var matchedDish = new Recipe { Id = Guid.NewGuid(), Name = "Tacos", IsReady = true, IsDiscoverable = true, MealTypes = ["Supper"], CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(mainDish, sideDish, histDish, matchedDish);

            var planEventId = Guid.NewGuid();
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = planEventId,
                Date = today,
                Status = CalendarEventStatus.Planned,
                Dishes =
                [
                    new SupperDish { OccurrenceId = planEventId, RecipeId = mainDish.Id, Role = "main", Position = 0 },
                    new SupperDish { OccurrenceId = planEventId, RecipeId = sideDish.Id, Role = "side", Position = 1 }
                ]
            });
            db.SupperServings.Add(new SupperServing
            {
                Date = today,
                OverrideServings = 6,
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow
            });
            db.HostingOccasions.Add(new HostingOccasion
            {
                Id = Guid.NewGuid(),
                ScheduleEntryId = planEventId,
                SupperDate = today,
                Status = "open",
                CreatedAt = clock.UtcNow,
                UpdatedAt = clock.UtcNow
            });
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = today.AddDays(1),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "order_in",
                NonCookingLabel = "Sushi night"
            });
            db.GroceryExtraOccurrences.Add(GroceryExtraOccurrence.Create(
                Guid.NewGuid(), Guid.NewGuid(), monday, "Bananas", "bananas", "Produce", clock.UtcNow));

            db.WeeklyHouseholdInterests.Add(new WeeklyHouseholdInterest
            {
                RecipeId = histDish.Id,
                WeekStartDate = monday.AddDays(-7),
                PositiveCount = 2,
                Selected = false
            });
            db.RecipeVotes.Add(new RecipeVote
            {
                RecipeId = matchedDish.Id,
                FamilyMemberId = factory.DefaultFamilyMemberId,
                Vote = VoteType.Like,
                VotedAt = clock.UtcNow
            });
            await db.SaveChangesAsync();
        }

        using var client = new McpTestClient(factory.CreateClient(), "dietitian");
        await client.InitializeAsync();

        var (_, spanErr) = await client.CallToolAsync("get_meal_plans", new { fromWeekOffset = -30, toWeekOffset = 25 });
        Assert.True(spanErr);

        var (plans, plansErr) = await client.CallToolAsync("get_meal_plans", new { fromWeekOffset = 0, toWeekOffset = 0 });
        Assert.False(plansErr, plans.ToString());
        Assert.Equal(today.ToString("yyyy-MM-dd"), plans.GetProperty("today").GetString());
        Assert.True(plans.GetProperty("usualServings").GetInt32() >= 1);

        var week = plans.GetProperty("weeks")[0];
        var extras = week.GetProperty("groceryExtras").EnumerateArray().ToList();
        Assert.Single(extras);
        Assert.Equal("Bananas", extras[0].GetProperty("name").GetString());
        Assert.Equal("Produce", extras[0].GetProperty("section").GetString());

        var days = week.GetProperty("days").EnumerateArray().ToList();
        var todayEntry = days.Single(d => d.GetProperty("date").GetString() == today.ToString("yyyy-MM-dd"));
        Assert.Equal(6, todayEntry.GetProperty("effectiveServings").GetInt32());
        Assert.True(todayEntry.GetProperty("isHosting").GetBoolean());
        Assert.Equal(2, todayEntry.GetProperty("dishes").GetArrayLength());

        var tomorrowEntry = days.Single(d => d.GetProperty("date").GetString() == today.AddDays(1).ToString("yyyy-MM-dd"));
        Assert.Equal("order_in", tomorrowEntry.GetProperty("nonCookingKind").GetString());
        Assert.Equal("Sushi night", tomorrowEntry.GetProperty("nonCookingLabel").GetString());

        var (interest, intErr) = await client.CallToolAsync("get_historical_interest");
        Assert.False(intErr, interest.ToString());
        Assert.Equal(1, interest.GetProperty("counts").GetProperty(histDish.Id.ToString()).GetInt32());
        var matches = interest.GetProperty("currentRoundMatchedRecipeIds").EnumerateArray().Select(x => x.GetGuid()).ToList();
        Assert.Contains(matchedDish.Id, matches);
        Assert.DoesNotContain(factory.DefaultFamilyMemberId.ToString(), interest.ToString());
    }
}
