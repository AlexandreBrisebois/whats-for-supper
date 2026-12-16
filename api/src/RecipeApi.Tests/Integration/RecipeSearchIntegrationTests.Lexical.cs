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
    public async Task Search_WithChickenQuery_Returns_ChickenStirFry_From_NameMatch()
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Chicken Stir Fry",
            Description = "Weeknight skillet dinner",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken thighs", "broccoli", "soy sauce" } }),
            Notes = "Kids ask for this on busy nights.",
            CreatedAt = DateTimeOffset.UtcNow.AddDays(-1),
            UpdatedAt = DateTimeOffset.UtcNow.AddDays(-1)
        });

        var response = await PostSearchAsync(new { query = "chicken" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var data = document.RootElement;
        var results = data.GetProperty("results").EnumerateArray().ToList();
        var firstResult = Assert.Single(results);
        Assert.Equal("Chicken Stir Fry", firstResult.GetProperty("name").GetString());
        Assert.DoesNotContain(firstResult.GetProperty("reasons").EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "inventory-fit");
    }

    [Theory]
    [InlineData("végétarien")]
    [InlineData("vegetarien")]
    public async Task Search_MatchesFrenchVegetarianSpelling(string query)
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Curry végétarien de lentilles",
            Description = "Lentil supper",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "lentils", "tomato" } }),
            IsVegetarian = true,
            CreatedAt = TestNow,
            UpdatedAt = TestNow
        });

        using var document = await ReadDataAsync(await PostSearchAsync(new { query }));

        Assert.Equal("Curry végétarien de lentilles", document.RootElement.GetProperty("results")[0].GetProperty("name").GetString());
    }

    [Fact]
    public async Task Search_WithVegetarianOnly_Excludes_NonVegetarian_Recipes()
    {
        var vegetarian = CreateRecipe("Vegetarian chili", "Beans and vegetables", "30 min");
        vegetarian.IsVegetarian = true;
        var nonVegetarian = CreateRecipe("Beef chili", "Beef and beans", "30 min");
        nonVegetarian.IsVegetarian = false;
        var unknown = CreateRecipe("Unknown chili", "Beans and vegetables", "30 min");
        await SeedRecipeAsync(vegetarian);
        await SeedRecipeAsync(nonVegetarian);
        await SeedRecipeAsync(unknown);

        var response = await PostSearchAsync(new
        {
            query = "chili",
            filters = new { vegetarianOnly = true }
        });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        using var document = await ReadDataAsync(response);
        var returned = SearchResultIds(document.RootElement).ToHashSet();
        Assert.Equal([vegetarian.Id], returned);
    }

    [Fact]
    public async Task Search_Matches_Query_From_Notes_And_Emits_NotesReason()
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Lemon Pasta",
            Description = "Bright pantry pasta",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "pasta", "lemon", "parmesan" } }),
            Notes = "This is the cozy soup-adjacent pasta the family asks for when someone is sick.",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var response = await PostSearchAsync(new { query = "soup" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];
        Assert.Equal("Lemon Pasta", firstResult.GetProperty("name").GetString());

        var reasons = firstResult.GetProperty("reasons");
        Assert.Contains(reasons.EnumerateArray(), reason =>
            reason.GetProperty("source").GetString() == "notes-match" &&
            reason.GetProperty("label").GetString() == "Your notes mention this");
    }

    [Fact]
    public async Task Search_Returns_LexicalOnly_ResultPath_In_Phase1()
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Chicken Stir Fry",
            Description = "Fast dinner",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var response = await PostSearchAsync(new { query = "chicken" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var resultPath = document.RootElement.GetProperty("resultPath").GetString();
        Assert.True(resultPath == "lexical-only" || resultPath == "fallback-lexical", $"Expected lexical-only or fallback-lexical, got {resultPath}");
    }

    [Fact]
    public async Task Search_Returns_NonEmpty_Reasons_With_Source_And_Label()
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Chicken Stir Fry",
            Description = "Fast dinner",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
            Notes = "Chicken note",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var response = await PostSearchAsync(new { query = "chicken" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];
        var firstReason = firstResult.GetProperty("reasons")[0];

        Assert.False(string.IsNullOrWhiteSpace(firstReason.GetProperty("source").GetString()));
        Assert.False(string.IsNullOrWhiteSpace(firstReason.GetProperty("label").GetString()));
    }

    [Fact]
    public async Task Search_WithEmptyQuery_Returns_Newest_Recipes_First()
    {
        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Older Recipe",
            Description = "Earlier recipe",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "onion" } }),
            CreatedAt = DateTimeOffset.UtcNow.AddDays(-3),
            UpdatedAt = DateTimeOffset.UtcNow.AddDays(-3)
        });

        await SeedRecipeAsync(new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Newest Recipe",
            Description = "Latest recipe",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "garlic" } }),
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var response = await PostSearchAsync(new { query = "" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        Assert.False(document.RootElement.TryGetProperty("topPick", out _));
        Assert.Equal(
            new[] { "Newest Recipe", "Older Recipe" },
            document.RootElement.GetProperty("results").EnumerateArray()
                .Select(result => result.GetProperty("name").GetString()));
    }

    [Fact]
    public async Task Search_Excludes_NotReady_Recipes()
    {
        var ready = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Ready Chicken Dinner",
            Description = "Chicken dinner ready for search",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
            ImageCount = 1,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var pendingPhotoImport = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = null,
            Description = "Chicken dinner still extracting",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
            ImageCount = 1,
            CreatedAt = DateTimeOffset.UtcNow.AddSeconds(1),
            UpdatedAt = DateTimeOffset.UtcNow.AddSeconds(1)
        };

        var pendingUrlImport = new Recipe
        {
            Id = Guid.NewGuid(),
            AddedBy = _factory.DefaultFamilyMemberId,
            Name = "Captured Recipe",
            Description = "Chicken dinner still captured",
            RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "chicken" } }),
            ImageCount = 0,
            IsSynthesized = false,
            IsReady = false,
            CreatedAt = DateTimeOffset.UtcNow.AddSeconds(2),
            UpdatedAt = DateTimeOffset.UtcNow.AddSeconds(2)
        };

        await SeedRecipeAsync(ready);
        await SeedRecipeAsync(pendingPhotoImport);
        await SeedRecipeAsync(pendingUrlImport);

        var response = await PostSearchAsync(new { query = "chicken" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var returnedIds = SearchResultIds(document.RootElement);

        Assert.Contains(ready.Id, returnedIds);
        Assert.DoesNotContain(pendingPhotoImport.Id, returnedIds);
        Assert.DoesNotContain(pendingUrlImport.Id, returnedIds);
    }

    [Fact]
    public async Task Search_Prefers_Notes_Match_Over_Equivalent_NonNotes_Match()
    {
        var plainRecipe = CreateRecipe("Cozy Pasta", "Creamy pasta for busy nights", "30 min");
        plainRecipe.Notes = "Family likes this on weekends.";

        var notesRecipe = CreateRecipe("Weeknight Pasta", "Creamy pasta for busy nights", "30 min");
        notesRecipe.Notes = "This is the soup mood pasta everyone asks for.";

        await SeedRecipeAsync(plainRecipe);
        await SeedRecipeAsync(notesRecipe);

        var response = await PostSearchAsync(new { query = "soup pasta" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var firstResult = document.RootElement.GetProperty("results")[0];

        Assert.Equal(notesRecipe.Id, firstResult.GetProperty("id").GetGuid());
    }

    [Fact]
    public async Task Search_Love_Boost_Does_Not_Override_A_Completely_NonMatching_Query()
    {
        var matchingRecipe = CreateRecipe("Chicken Soup", "Comforting chicken soup", "40 min");

        var lovedNonMatch = CreateRecipe("Berry Pancakes", "Weekend breakfast favorite", "20 min");
        lovedNonMatch.Rating = RecipeRating.Love;
        lovedNonMatch.RawMetadata = JsonSerializer.Serialize(new { recipeIngredient = new[] { "berries", "flour", "milk" } });

        await SeedRecipeAsync(matchingRecipe);
        await SeedRecipeAsync(lovedNonMatch);

        var response = await PostSearchAsync(new { query = "chicken soup" });

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var document = await ReadDataAsync(response);
        var results = document.RootElement.GetProperty("results").EnumerateArray().ToList();

        Assert.Equal(matchingRecipe.Id, results[0].GetProperty("id").GetGuid());
        Assert.DoesNotContain(results, result => result.GetProperty("id").GetGuid() == lovedNonMatch.Id);
    }
}
