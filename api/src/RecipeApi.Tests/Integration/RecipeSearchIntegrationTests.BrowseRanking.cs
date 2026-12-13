using System.Net;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeSearchIntegrationTests : IAsyncLifetime
{
    [Fact]
    public async Task Browse_Promotes_Liked_LongUncooked_Recipes_But_Not_Disliked_Or_NeverCooked_Likes()
    {
        var favorite = CreateRecipe("Forgotten favorite", "Loved long ago", "30 min");
        favorite.CreatedAt = DateTimeOffset.UtcNow.AddDays(-90);
        var disliked = CreateRecipe("Old dislike", "Not a favorite", "30 min");
        disliked.CreatedAt = DateTimeOffset.UtcNow.AddDays(-80);
        var neverCookedLiked = CreateRecipe("Never cooked liked", "Still new", "30 min");
        neverCookedLiked.CreatedAt = DateTimeOffset.UtcNow;
        await SeedRecipeAsync(favorite);
        await SeedRecipeAsync(disliked);
        await SeedRecipeAsync(neverCookedLiked);
        await SeedAffinityFactsAsync(
            (favorite.Id, 3, new DateOnly(2026, 8, 1)),
            (disliked.Id, -2, new DateOnly(2026, 7, 1)),
            (neverCookedLiked.Id, 2, null));

        using var document = await ReadDataAsync(await PostSearchAsync(new { query = "", limit = 12 }));

        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(favorite.Id, results[0].GetProperty("id").GetGuid());
        Assert.True(results[0].GetProperty("isPromotionEligible").GetBoolean());
        Assert.Contains(results, result => result.GetProperty("id").GetGuid() == disliked.Id &&
            !result.GetProperty("isPromotionEligible").GetBoolean());
        Assert.Contains(results, result => result.GetProperty("id").GetGuid() == neverCookedLiked.Id &&
            !result.GetProperty("isPromotionEligible").GetBoolean());
    }

    [Fact]
    public async Task Browse_CalendarGuards_Block_ActiveFuture_And_SameWeekCooked_Favorites_Without_Hiding_Them()
    {
        var favorite = CreateRecipe("Guarded favorite", "Loved long ago", "30 min");
        var fallback = CreateRecipe("Available favorite", "Loved long ago", "30 min");
        await SeedRecipeAsync(favorite);
        await SeedRecipeAsync(fallback);
        await SeedAffinityFactsAsync(
            (favorite.Id, 4, new DateOnly(2026, 8, 1)),
            (fallback.Id, 2, new DateOnly(2026, 7, 1)));
        await SeedCalendarEventsAsync(
            (favorite.Id, new DateOnly(2026, 9, 20), CalendarEventStatus.Planned),
            (favorite.Id, new DateOnly(2026, 10, 12), CalendarEventStatus.Locked),
            (favorite.Id, new DateOnly(2026, 9, 17), CalendarEventStatus.Cooked));

        using var document = await ReadDataAsync(await PostSearchAsync(new { query = "", limit = 12, weekOffset = 0 }));

        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(fallback.Id, results[0].GetProperty("id").GetGuid());
        var guardedFavorite = results
            .Single(result => result.GetProperty("id").GetGuid() == favorite.Id);
        Assert.False(guardedFavorite.GetProperty("isPromotionEligible").GetBoolean());
    }

    [Fact]
    public async Task Browse_Skipped_Assignment_Does_Not_Block_But_Another_Active_Assignment_Does()
    {
        var favorite = CreateRecipe("Duplicated favorite", "Loved long ago", "30 min");
        var fallback = CreateRecipe("Fallback favorite", "Loved long ago", "30 min");
        await SeedRecipeAsync(favorite);
        await SeedRecipeAsync(fallback);
        await SeedAffinityFactsAsync((favorite.Id, 4, new DateOnly(2026, 8, 1)), (fallback.Id, 2, new DateOnly(2026, 7, 1)));
        await SeedCalendarEventsAsync(
            (favorite.Id, new DateOnly(2026, 9, 21), CalendarEventStatus.Skipped),
            (favorite.Id, new DateOnly(2026, 9, 22), CalendarEventStatus.AwaitingConsensus));

        using var blocked = await ReadDataAsync(await PostSearchAsync(new { query = "", limit = 12 }));
        Assert.Equal(fallback.Id, blocked.RootElement.GetProperty("results")[0].GetProperty("id").GetGuid());

        await RemoveCalendarEventsAsync(favorite.Id, CalendarEventStatus.AwaitingConsensus);
        using var restored = await ReadDataAsync(await PostSearchAsync(new { query = "", limit = 12 }));
        Assert.Equal(favorite.Id, restored.RootElement.GetProperty("results")[0].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Browse_Rediscovery_Uses_DeploymentCalendar_Toronto_Today_Across_UtcMidnight()
    {
        var utcMondayMorning = new DateTimeOffset(2026, 9, 21, 1, 30, 0, TimeSpan.Zero);
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new FixedClock(utcMondayMorning),
            new Dictionary<string, string?> { ["Calendar:TimeZone"] = "America/Toronto" });
        using var client = factory.CreateAuthenticatedClient();

        var cookedThisTorontoWeek = CreateRecipe("Toronto Week Cooked Favorite", "Loved long ago", "30 min");
        cookedThisTorontoWeek.AddedBy = factory.DefaultFamilyMemberId;
        cookedThisTorontoWeek.IsReady = true;
        var cooked27DaysAgoToronto = CreateRecipe("Toronto 27 Days Ago Favorite", "Loved recently", "30 min");
        cooked27DaysAgoToronto.AddedBy = factory.DefaultFamilyMemberId;
        cooked27DaysAgoToronto.IsReady = true;
        var plannedTonightToronto = CreateRecipe("Toronto Tonight Planned Favorite", "Planned Sunday", "30 min");
        plannedTonightToronto.AddedBy = factory.DefaultFamilyMemberId;
        plannedTonightToronto.IsReady = true;
        var eligibleFallback = CreateRecipe("Toronto Eligible Fallback", "Ready to rediscover", "30 min");
        eligibleFallback.AddedBy = factory.DefaultFamilyMemberId;
        eligibleFallback.IsReady = true;

        using (var scope = factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                cookedThisTorontoWeek,
                cooked27DaysAgoToronto,
                plannedTonightToronto,
                eligibleFallback);
            db.RecipeSearchAffinityFacts.AddRange(
                new RecipeSearchAffinityFact
                {
                    RecipeId = cookedThisTorontoWeek.Id,
                    Affinity = 4,
                    LastCookedOn = new DateOnly(2026, 8, 1),
                    GeneratedAt = utcMondayMorning
                },
                new RecipeSearchAffinityFact
                {
                    RecipeId = cooked27DaysAgoToronto.Id,
                    Affinity = 4,
                    LastCookedOn = new DateOnly(2026, 8, 24),
                    GeneratedAt = utcMondayMorning
                },
                new RecipeSearchAffinityFact
                {
                    RecipeId = plannedTonightToronto.Id,
                    Affinity = 4,
                    LastCookedOn = new DateOnly(2026, 7, 15),
                    GeneratedAt = utcMondayMorning
                },
                new RecipeSearchAffinityFact
                {
                    RecipeId = eligibleFallback.Id,
                    Affinity = 2,
                    LastCookedOn = new DateOnly(2026, 7, 1),
                    GeneratedAt = utcMondayMorning
                });
            var cookedEventId = Guid.NewGuid();
            var plannedEventId = Guid.NewGuid();
            db.CalendarEvents.AddRange(
                new CalendarEvent
                {
                    Id = cookedEventId,
                    Date = new DateOnly(2026, 9, 17),
                    Status = CalendarEventStatus.Cooked,
                    MealSlot = 0,
                    Dishes = [new SupperDish { OccurrenceId = cookedEventId, RecipeId = cookedThisTorontoWeek.Id, Role = "main", Position = 0 }]
                },
                new CalendarEvent
                {
                    Id = plannedEventId,
                    Date = new DateOnly(2026, 9, 20),
                    Status = CalendarEventStatus.Planned,
                    MealSlot = 0,
                    Dishes = [new SupperDish { OccurrenceId = plannedEventId, RecipeId = plannedTonightToronto.Id, Role = "main", Position = 0 }]
                });
            await db.SaveChangesAsync();
        }

        var response = await client.PostAsJsonAsync("/api/recipes/search", new { query = "", limit = 12, weekOffset = 0 });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(eligibleFallback.Id, results[0].GetProperty("id").GetGuid());
        Assert.False(results.Single(r => r.GetProperty("id").GetGuid() == cookedThisTorontoWeek.Id).GetProperty("isPromotionEligible").GetBoolean());
        Assert.False(results.Single(r => r.GetProperty("id").GetGuid() == cooked27DaysAgoToronto.Id).GetProperty("isPromotionEligible").GetBoolean());
        Assert.False(results.Single(r => r.GetProperty("id").GetGuid() == plannedTonightToronto.Id).GetProperty("isPromotionEligible").GetBoolean());
    }

    [Fact]
    public async Task Search_IgnoresRetiredSimilarToRecipeIdAndFallsBackToDiscovery()
    {
        var source = CreateRecipe("Herbed Tomato Pasta", "Tomato pasta with basil", "30 min");
        await SeedRecipeAsync(source);

        using var document = await ReadDataAsync(await PostSearchAsync(new { query = "", similarToRecipeId = source.Id }));

        Assert.Equal("discovery", document.RootElement.GetProperty("searchMode").GetString());
    }

    [Fact]
    public async Task Search_WithPlannerContext_DoesNotDemote_AlreadyAssigned_ExplicitRecipe()
    {
        var assignedRecipe = CreateRecipe(
            "Assigned Chicken",
            "Chicken dinner already planned this week",
            totalTime: "45 min");

        var availableRecipe = CreateRecipe(
            "Available Chicken",
            "Chicken dinner still available",
            totalTime: "35 min");

        await SeedRecipeAsync(assignedRecipe);
        await SeedRecipeAsync(availableRecipe);
        await SeedWeekAsync(
            weekOffset: 0,
            assignedRecipeIds: [assignedRecipe.Id]);

        var response = await PostSearchAsync(new { query = "assigned chicken", weekOffset = 0, dayIndex = 2 });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        var firstResult = results[0];

        Assert.Equal(assignedRecipe.Id, firstResult.GetProperty("id").GetGuid());
        Assert.Contains(results, result => result.GetProperty("id").GetGuid() == availableRecipe.Id);
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "planner-fit");
    }

    [Fact]
    public async Task Search_WithoutPlannerContext_Keeps_TopPick_Based_On_QueryFit_Only()
    {
        var exactMatch = CreateRecipe(
            "Quick Chicken Tacos",
            "Fast and easy tacos",
            totalTime: "35 min");

        var veggieRecipe = CreateRecipe(
            "Garden Tacos",
            "Fast and easy tacos",
            totalTime: "35 min");

        await SeedRecipeAsync(exactMatch);
        await SeedRecipeAsync(veggieRecipe);

        var response = await PostSearchAsync(new { query = "quick chicken tacos" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];

        Assert.Equal(exactMatch.Id, firstResult.GetProperty("id").GetGuid());
        Assert.False(firstResult.TryGetProperty("plannerFitNote", out _));
    }

    [Fact]
    public async Task Search_DoesNotEmit_RatingBoost_ForExplicitSearch()
    {
        var neutralRecipe = CreateRecipe("Chicken Pasta", "Bright lemon chicken pasta", "30 min");
        neutralRecipe.Rating = RecipeRating.Unknown;

        var lovedRecipe = CreateRecipe("Chicken Pasta Supreme", "Bright lemon chicken pasta", "30 min");
        lovedRecipe.Rating = RecipeRating.Love;
        neutralRecipe.CreatedAt = TestNow;
        lovedRecipe.CreatedAt = TestNow.AddMinutes(-1);

        await SeedRecipeAsync(neutralRecipe);
        await SeedRecipeAsync(lovedRecipe);

        var response = await PostSearchAsync(new { query = "chicken pasta" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];

        Assert.Equal(neutralRecipe.Id, firstResult.GetProperty("id").GetGuid());
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "rating-boost");
    }

    [Fact]
    public async Task Search_DoesNotDemote_Disliked_ExplicitRecipe()
    {
        var neutralRecipe = CreateRecipe("Chicken Tacos", "Fast chicken taco night", "25 min");
        neutralRecipe.Rating = RecipeRating.Unknown;

        var dislikedRecipe = CreateRecipe("Chicken Tacos Deluxe", "Fast chicken taco night", "25 min");
        dislikedRecipe.Rating = RecipeRating.Dislike;
        dislikedRecipe.CreatedAt = TestNow;
        neutralRecipe.CreatedAt = TestNow.AddMinutes(-1);

        await SeedRecipeAsync(neutralRecipe);
        await SeedRecipeAsync(dislikedRecipe);

        var response = await PostSearchAsync(new { query = "chicken tacos" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        var firstResult = results[0];
        var neutralResult = results
            .Single(result => result.GetProperty("id").GetGuid() == neutralRecipe.Id);

        Assert.Equal(dislikedRecipe.Id, firstResult.GetProperty("id").GetGuid());
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "rating-boost");
        Assert.DoesNotContain(neutralResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "rating-boost");
    }

    [Fact]
    public async Task Search_DoesNotEmit_VoteBoost_ForExplicitSearch()
    {
        var neutralRecipe = CreateRecipe("Chicken Rice Bowl", "Fresh bowl for busy nights", "30 min");
        var votedRecipe = CreateRecipe("Chicken Rice Bowl Plus", "Fresh bowl for busy nights", "30 min");
        neutralRecipe.CreatedAt = TestNow;
        votedRecipe.CreatedAt = TestNow.AddMinutes(-1);

        await SeedRecipeAsync(neutralRecipe);
        await SeedRecipeAsync(votedRecipe);
        await SeedLikeVotesAsync(votedRecipe.Id, 2);

        var response = await PostSearchAsync(new { query = "chicken rice bowl" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];

        Assert.Equal(neutralRecipe.Id, firstResult.GetProperty("id").GetGuid());
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "vote-boost");
    }

    [Fact]
    public async Task Search_DoesNotApply_VoteCounts_ToExplicitOrder()
    {
        var cappedRecipe = CreateRecipe("Chicken Rice Bowl Capped", "Fresh bowl for busy nights", "30 min");
        var baselineRecipe = CreateRecipe("Chicken Rice Bowl Baseline", "Fresh bowl for busy nights", "30 min");

        await SeedRecipeAsync(cappedRecipe);
        await SeedRecipeAsync(baselineRecipe);
        await SeedLikeVotesAsync(cappedRecipe.Id, 10);
        await SeedLikeVotesAsync(baselineRecipe.Id, 3);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var r = db.Recipes.Find(cappedRecipe.Id);
            if (r != null) { r.CreatedAt = DateTimeOffset.UtcNow.AddSeconds(10); await db.SaveChangesAsync(); }
        }

        var response = await PostSearchAsync(new { query = "chicken rice bowl" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        var firstResult = results[0];

        Assert.Equal(cappedRecipe.Id, firstResult.GetProperty("id").GetGuid());
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "vote-boost");

        var baselineResult = results.Single(result => result.GetProperty("id").GetGuid() == baselineRecipe.Id);
        Assert.DoesNotContain(baselineResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "vote-boost");
    }
}
