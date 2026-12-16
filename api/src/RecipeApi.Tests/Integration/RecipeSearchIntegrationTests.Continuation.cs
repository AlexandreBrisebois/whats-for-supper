using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Models;
using Xunit;

namespace RecipeApi.Tests.Integration;

public partial class RecipeSearchIntegrationTests : IAsyncLifetime
{
    [Fact]
    public async Task Search_Rejects_An_OutOfRange_Limit()
    {
        for (var index = 0; index < 12; index++)
        {
            await SeedRecipeAsync(new Recipe
            {
                Id = Guid.NewGuid(),
                AddedBy = _factory.DefaultFamilyMemberId,
                Name = $"Chicken Dinner {index}",
                Description = "Chicken dinner",
                RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken", "garlic" } }),
                Notes = "Weeknight staple.",
                CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-index),
                UpdatedAt = DateTimeOffset.UtcNow.AddMinutes(-index)
            });
        }

        var response = await PostSearchAsync(new { query = "chicken", limit = 99 });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Search_Returns_Continuation_Batches_Without_Repeating_The_TopPick()
    {
        for (var index = 0; index < 15; index++)
        {
            await SeedRecipeAsync(new Recipe
            {
                Id = Guid.NewGuid(),
                AddedBy = _factory.DefaultFamilyMemberId,
                Name = $"Chicken continuation {index}",
                Description = "Chicken dinner",
                RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
                ImageCount = 1,
                CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-index),
                UpdatedAt = DateTimeOffset.UtcNow
            });
        }

        using var first = await ReadDataAsync(await PostSearchAsync(new { query = "chicken", limit = 12 }));
        var cursor = first.RootElement.GetProperty("nextCursor").GetString();

        Assert.False(string.IsNullOrWhiteSpace(cursor));
        Assert.Equal(12, SearchResultIds(first.RootElement).Count);

        using var next = await ReadDataAsync(await PostSearchAsync(new { query = "chicken", limit = 12, continuationToken = cursor }));
        var firstIds = SearchResultIds(first.RootElement).ToHashSet();

        Assert.False(next.RootElement.TryGetProperty("topPick", out _));
        Assert.Equal(3, SearchResultIds(next.RootElement).Count);
        Assert.DoesNotContain(SearchResultIds(next.RootElement), firstIds.Contains);
        Assert.Equal(JsonValueKind.Null, next.RootElement.GetProperty("nextCursor").ValueKind);
    }

    [Fact]
    public async Task Browse_Uses_Continuation_To_Reach_More_Than_Fifty_Eligible_Recipes()
    {
        for (var index = 0; index < 55; index++)
        {
            await SeedRecipeAsync(new Recipe
            {
                Id = Guid.NewGuid(),
                AddedBy = _factory.DefaultFamilyMemberId,
                Name = $"Browse recipe {index}",
                Description = "Library recipe",
                RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "pantry" } }),
                ImageCount = 1,
                CreatedAt = DateTimeOffset.UtcNow.AddMinutes(-index),
                UpdatedAt = DateTimeOffset.UtcNow
            });
        }

        var seen = new HashSet<Guid>();
        string? cursor = null;
        do
        {
            using var page = await ReadDataAsync(await PostSearchAsync(new { query = "", limit = 12, continuationToken = cursor }));
            foreach (var id in SearchResultIds(page.RootElement))
                Assert.True(seen.Add(id), $"Duplicate recipe {id}");
            cursor = page.RootElement.GetProperty("nextCursor").GetString();
        } while (cursor is not null);

        Assert.Equal(55, seen.Count);
    }

    [Fact]
    public async Task Search_Returns_Restart_Guidance_For_An_Expired_Continuation()
    {
        var response = await PostSearchAsync(new { query = "", continuationToken = "expired-cursor" });

        Assert.Equal(HttpStatusCode.Conflict, response.StatusCode);
        Assert.Contains("Restart the search", await response.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task Search_WithInvalidOrder_ReturnsBadRequest()
    {
        var response = await PostSearchAsync(new { query = "pasta", order = "invalid" });

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
    }

    [Fact]
    public async Task Search_FilterOnly_WithAlphabeticalOrder_SortsByNameAscending()
    {
        var zucchini = CreateRecipe("Zucchini Pasta", "Quick dinner", "20 min");
        zucchini.IsVegetarian = true;
        zucchini.CreatedAt = TestNow;
        var apple = CreateRecipe("Apple Tart", "Sweet dessert", "25 min");
        apple.IsVegetarian = true;
        apple.CreatedAt = TestNow.AddDays(-2);
        var basil = CreateRecipe("Basil Soup", "Warm bowl", "15 min");
        basil.IsVegetarian = true;
        basil.CreatedAt = TestNow.AddDays(-1);
        await SeedRecipeAsync(zucchini);
        await SeedRecipeAsync(apple);
        await SeedRecipeAsync(basil);

        var response = await PostSearchAsync(new
        {
            order = "alphabetical",
            filters = new { vegetarianOnly = true }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = await ReadDataAsync(response);
        var names = document.RootElement.GetProperty("results").EnumerateArray()
            .Select(result => result.GetProperty("name").GetString())
            .ToList();
        Assert.Equal(["Apple Tart", "Basil Soup", "Zucchini Pasta"], names);
    }

    [Fact]
    public async Task Search_FilterOnly_WithExploreOrder_UsesSmartBrowseRanking()
    {
        var recentlyCooked = CreateRecipe("Apple Tart", "Cooked recently", "25 min");
        recentlyCooked.IsVegetarian = true;
        recentlyCooked.CreatedAt = TestNow;
        recentlyCooked.LastCookedDate = TestNow.AddDays(-1);

        var neverCooked = CreateRecipe("Zucchini Pasta", "Never cooked", "20 min");
        neverCooked.IsVegetarian = true;
        neverCooked.CreatedAt = TestNow.AddDays(-2);
        neverCooked.LastCookedDate = null;

        await SeedRecipeAsync(recentlyCooked);
        await SeedRecipeAsync(neverCooked);

        var response = await PostSearchAsync(new
        {
            order = "explore",
            filters = new { vegetarianOnly = true }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = await ReadDataAsync(response);
        var names = document.RootElement.GetProperty("results").EnumerateArray()
            .Select(result => result.GetProperty("name").GetString())
            .ToList();
        Assert.Equal(["Zucchini Pasta", "Apple Tart"], names);
    }

    [Fact]
    public async Task Search_TextQuery_WithAlphabeticalOrder_SortsAndPaginatesAlphabetically()
    {
        var zucchini = CreateRecipe("Zucchini Chicken", "Exact name match", "20 min");
        var apple = CreateRecipe("Apple Skillet", "Uses chicken and apples", "25 min");
        var basil = CreateRecipe("Basil Bowl", "Roasted chicken with basil", "15 min");
        await SeedRecipeAsync(zucchini);
        await SeedRecipeAsync(apple);
        await SeedRecipeAsync(basil);

        var page1 = await PostSearchAsync(new
        {
            query = "chicken",
            order = "alphabetical",
            limit = 2
        });

        Assert.Equal(HttpStatusCode.OK, page1.StatusCode);
        using var doc1 = await ReadDataAsync(page1);
        var names1 = doc1.RootElement.GetProperty("results").EnumerateArray()
            .Select(result => result.GetProperty("name").GetString())
            .ToList();
        Assert.Equal(["Apple Skillet", "Basil Bowl"], names1);

        var nextCursor = doc1.RootElement.GetProperty("nextCursor").GetString();
        Assert.False(string.IsNullOrWhiteSpace(nextCursor));

        var page2 = await PostSearchAsync(new
        {
            query = "chicken",
            order = "alphabetical",
            limit = 2,
            continuationToken = nextCursor
        });

        Assert.Equal(HttpStatusCode.OK, page2.StatusCode);
        using var doc2 = await ReadDataAsync(page2);
        var names2 = doc2.RootElement.GetProperty("results").EnumerateArray()
            .Select(result => result.GetProperty("name").GetString())
            .ToList();
        Assert.Equal(["Zucchini Chicken"], names2);
    }

    [Fact]
    public async Task Search_Continuation_WithChangedOrder_ReturnsConflict()
    {
        var zucchini = CreateRecipe("Zucchini Chicken", "Exact name match", "20 min");
        var apple = CreateRecipe("Apple Skillet", "Uses chicken and apples", "25 min");
        var basil = CreateRecipe("Basil Bowl", "Roasted chicken with basil", "15 min");
        await SeedRecipeAsync(zucchini);
        await SeedRecipeAsync(apple);
        await SeedRecipeAsync(basil);

        var page1 = await PostSearchAsync(new
        {
            query = "chicken",
            order = "alphabetical",
            limit = 2
        });

        Assert.Equal(HttpStatusCode.OK, page1.StatusCode);
        using var doc1 = await ReadDataAsync(page1);
        var nextCursor = doc1.RootElement.GetProperty("nextCursor").GetString();
        Assert.False(string.IsNullOrWhiteSpace(nextCursor));

        var page2 = await PostSearchAsync(new
        {
            query = "chicken",
            order = "explore",
            limit = 2,
            continuationToken = nextCursor
        });

        Assert.Equal(HttpStatusCode.Conflict, page2.StatusCode);
    }
}
