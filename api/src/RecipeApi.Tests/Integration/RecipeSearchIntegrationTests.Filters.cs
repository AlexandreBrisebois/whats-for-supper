using System.Net;
using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeSearchIntegrationTests : IAsyncLifetime
{
    [Fact]
    public async Task Search_Mirrors_AppliedFilters_In_Response()
    {
        var response = await PostSearchAsync(new
        {
            query = "chicken",
            filters = new
            {
                newRecipes = true,
                neverCooked = false,
                familyFavorite = true,
                quickOnly = true,
                notCookedInLongTime = false,
                discoverableOnly = true
            }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var appliedFilters = document.RootElement.GetProperty("appliedFilters");
        Assert.True(appliedFilters.GetProperty("newRecipes").GetBoolean());
        Assert.False(appliedFilters.GetProperty("neverCooked").GetBoolean());
        Assert.True(appliedFilters.GetProperty("familyFavorite").GetBoolean());
        Assert.True(appliedFilters.GetProperty("quickOnly").GetBoolean());
        Assert.False(appliedFilters.GetProperty("notCookedInLongTime").GetBoolean());
        Assert.True(appliedFilters.GetProperty("discoverableOnly").GetBoolean());
    }

    [Fact]
    public async Task Search_WithNotCookedInLongTime_Orders_By_Oldest_LastCookedDate()
    {
        var oldest = CreateRecipe("Oldest Chicken", "Chicken dinner", "30 min");
        oldest.LastCookedDate = DateTimeOffset.UtcNow.AddDays(-45);
        oldest.CreatedAt = DateTimeOffset.UtcNow.AddDays(-1);

        var middle = CreateRecipe("Middle Chicken", "Chicken dinner", "30 min");
        middle.LastCookedDate = DateTimeOffset.UtcNow.AddDays(-20);
        middle.CreatedAt = DateTimeOffset.UtcNow.AddDays(-2);

        var newest = CreateRecipe("Newest Chicken", "Chicken dinner", "30 min");
        newest.LastCookedDate = DateTimeOffset.UtcNow.AddDays(-3);
        newest.CreatedAt = DateTimeOffset.UtcNow.AddDays(-3);

        await SeedRecipeAsync(newest);
        await SeedRecipeAsync(oldest);
        await SeedRecipeAsync(middle);

        var response = await PostSearchAsync(new
        {
            query = "",
            filters = new { notCookedInLongTime = true }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();

        Assert.Equal(oldest.Id, results[0].GetProperty("id").GetGuid());
        Assert.Equal(middle.Id, results[1].GetProperty("id").GetGuid());
        Assert.Equal(newest.Id, results[2].GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Search_ReviewFilters_UseReportedSupersetAndReadySubset_WithoutTopPick()
    {
        var reported = CreateRecipe("Reported Chicken", "Chicken dinner", "30 min");
        var failed = CreateRecipe("Failed Chicken", "Chicken dinner", "30 min");
        var ready = CreateRecipe("Ready Chicken", "Chicken dinner", "30 min");
        var unreported = CreateRecipe("Ordinary Chicken", "Chicken dinner", "30 min");

        await SeedRecipeAsync(reported);
        await SeedRecipeAsync(failed);
        await SeedRecipeAsync(ready);
        await SeedRecipeAsync(unreported);
        await SeedReportAsync(reported.Id, RecipeImportReportStatus.Reported);
        await SeedReportAsync(failed.Id, RecipeImportReportStatus.ReimportFailed);
        await SeedReportAsync(ready.Id, RecipeImportReportStatus.ReadyToReview);

        using var reportedDocument = await ReadDataAsync(await PostSearchAsync(new
        {
            query = "chicken",
            filters = new { reportedOnly = true }
        }));
        Assert.False(reportedDocument.RootElement.TryGetProperty("topPick", out _));
        Assert.Equal(
            new[] { failed.Id, ready.Id, reported.Id }.Order(),
            SearchResultIds(reportedDocument.RootElement).Order());

        using var readyDocument = await ReadDataAsync(await PostSearchAsync(new
        {
            query = "chicken",
            filters = new { readyToReviewOnly = true }
        }));
        Assert.False(readyDocument.RootElement.TryGetProperty("topPick", out _));
        Assert.Equal(new[] { ready.Id }, SearchResultIds(readyDocument.RootElement));

        using var bothDocument = await ReadDataAsync(await PostSearchAsync(new
        {
            query = "chicken",
            filters = new { reportedOnly = true, readyToReviewOnly = true }
        }));
        Assert.False(bothDocument.RootElement.TryGetProperty("topPick", out _));
        Assert.Equal(new[] { ready.Id }, SearchResultIds(bothDocument.RootElement));
    }

    [Fact]
    public async Task Search_ReviewFilter_ComposesWithTextAndExistingFilters()
    {
        var match = CreateRecipe("Healthy Discoverable Chicken", "Chicken dinner", "30 min");
        match.IsDiscoverable = true;

        var unhealthy = CreateRecipe("Unhealthy Discoverable Chicken", "Chicken dinner", "30 min");
        unhealthy.IsDiscoverable = true;

        var hidden = CreateRecipe("Healthy Hidden Chicken", "Chicken dinner", "30 min");

        var wrongText = CreateRecipe("Healthy Discoverable Pasta", "Pasta dinner", "30 min");
        wrongText.IsDiscoverable = true;
        wrongText.RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "pasta", "tomato" } });
        wrongText.Notes = "Pasta dinner";

        foreach (var recipe in new[] { match, unhealthy, hidden, wrongText })
        {
            await SeedRecipeAsync(recipe);
            await SeedReportAsync(recipe.Id, RecipeImportReportStatus.Reported);
        }

        using var document = await ReadDataAsync(await PostSearchAsync(new
        {
            query = "chicken",
            filters = new
            {
                reportedOnly = true,
                discoverableOnly = true,
                quickOnly = true
            }
        }));

        Assert.Equal(new[] { unhealthy.Id, match.Id }.Order(), SearchResultIds(document.RootElement).Order());
    }

    [Fact]
    public async Task Search_ProjectsPublicStatus_KeepsReportedRecipeOrdinaryAndAssigned_ButNeverTopPick()
    {
        var reported = CreateRecipe("Best Chicken", "Chicken dinner", "30 min");
        reported.Rating = RecipeRating.Love;
        reported.StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("chicken", null, null), ("garlic", null, null), ("spinach", null, null)]);
        var ready = CreateRecipe("Ready Chicken", "Chicken dinner", "30 min");
        var ordinary = CreateRecipe("Ordinary Chicken", "Chicken dinner", "30 min");
        ordinary.CreatedAt = TestNow;
        ready.CreatedAt = TestNow.AddMinutes(-1);
        reported.CreatedAt = TestNow.AddMinutes(-2);

        await SeedRecipeAsync(reported);
        await SeedRecipeAsync(ready);
        await SeedRecipeAsync(ordinary);
        await SeedReportAsync(reported.Id, RecipeImportReportStatus.Reimporting);
        await SeedReportAsync(ready.Id, RecipeImportReportStatus.ReadyToReview);

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(reported.Id),
                Date = GetMondayForWeekOffset(0),
                Status = CalendarEventStatus.Planned
            });
            await db.SaveChangesAsync();
        }

        using var document = await ReadDataAsync(await PostSearchAsync(new { query = "chicken" }));
        var root = document.RootElement;
        var results = root.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(ordinary.Id, results[0].GetProperty("id").GetGuid());
        Assert.Equal(JsonValueKind.Null, results[0].GetProperty("importIssueStatus").ValueKind);

        var reportedResult = results.Single(result => result.GetProperty("id").GetGuid() == reported.Id);
        var readyResult = results.Single(result => result.GetProperty("id").GetGuid() == ready.Id);
        Assert.Equal("reported", reportedResult.GetProperty("importIssueStatus").GetString());
        Assert.Equal("readyToReview", readyResult.GetProperty("importIssueStatus").GetString());
        Assert.False(root.GetRawText().Contains("lastError", StringComparison.Ordinal));
        Assert.False(root.GetRawText().Contains("lastWorkflowInstanceId", StringComparison.Ordinal));

        var schedule = await _factory.Services.GetRequiredService<ScheduleReadService>().GetScheduleAsync(0);
        Assert.Contains(schedule.Days, day => day.Plan is RecipeApi.Dto.MealPlan meal && meal.Dishes[0].Recipe.Id == reported.Id);
    }

    [Fact]
    public async Task Search_CannotPromoteAnActiveReport()
    {
        var reported = CreateRecipe("Reported Chicken", "Chicken dinner", "30 min");
        var ordinary = CreateRecipe("Ordinary Chicken", "Chicken dinner", "30 min");

        await SeedRecipeAsync(reported);
        await SeedRecipeAsync(ordinary);
        await SeedReportAsync(reported.Id, RecipeImportReportStatus.Reported);

        using var document = await ReadDataAsync(await PostSearchAsync(new { query = "chicken" }));

        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();
        Assert.Equal(ordinary.Id, results[0].GetProperty("id").GetGuid());
        Assert.Contains(
            results,
            result => result.GetProperty("id").GetGuid() == reported.Id && !result.GetProperty("isPromotionEligible").GetBoolean());
    }
}
