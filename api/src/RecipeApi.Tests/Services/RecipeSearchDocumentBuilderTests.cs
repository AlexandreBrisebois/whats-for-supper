using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public class RecipeSearchDocumentBuilderTests
{
    [Fact]
    public void Build_NormalizesAndOrdersMetadataDeterministically()
    {
        var recipe = Recipe(" [  \" Tomato  \", \"tomato\", {\"name\":\" Salmon \"}] ");
        recipe.MealTypes = ["Supper", " supper "];

        var builder = new RecipeSearchDocumentBuilder();
        var first = builder.Build(recipe);
        var second = builder.Build(recipe);

        Assert.Equal(first.DocumentText, second.DocumentText);
        Assert.Equal(first.SearchMetadata, second.SearchMetadata);
        Assert.Equal(5, RecipeSearchDocumentBuilder.CurrentSchemaVersion);
        Assert.Equal(5, first.SchemaVersion);
        Assert.DoesNotContain("Category:", first.DocumentText);
        using var metadata = JsonDocument.Parse(first.SearchMetadata);
        Assert.False(metadata.RootElement.TryGetProperty("category", out _));
        Assert.Equal(["italian"], metadata.RootElement.GetProperty("cuisineTypes").EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.Equal(["salmon", "tomato"], metadata.RootElement.GetProperty("ingredients").EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.Equal(["supper"], metadata.RootElement.GetProperty("mealTypes").EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.False(metadata.RootElement.TryGetProperty("dietaryProfile", out _));
        Assert.Equal(65, metadata.RootElement.GetProperty("totalTimeMinutes").GetInt32());
    }

    [Fact]
    public void Build_MalformedOptionalJsonIsEmptyRatherThanInvented()
    {
        var recipe = Recipe("not-json");

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        using var metadata = JsonDocument.Parse(content.SearchMetadata);

        Assert.Equal(0, metadata.RootElement.GetProperty("ingredients").GetArrayLength());
        Assert.Equal(0, metadata.RootElement.GetProperty("tags").GetArrayLength());
    }

    [Fact]
    public void Build_KnownVegetarianClassificationAddsRecipeOwnedFact()
    {
        var recipe = Recipe("[\"lentils\", \"eggs\"]");
        recipe.IsVegetarian = true;

        var content = new RecipeSearchDocumentBuilder().Build(recipe);

        using var metadata = JsonDocument.Parse(content.SearchMetadata);
        Assert.True(metadata.RootElement.GetProperty("isVegetarian").GetBoolean());
        Assert.Contains("Vegetarian: true.", content.DocumentText);
    }

    [Fact]
    public void Build_UnknownVegetarianClassificationDoesNotIndexFact()
    {
        var recipe = Recipe("[\"lentils\"]");
        recipe.IsVegetarian = null;

        var content = new RecipeSearchDocumentBuilder().Build(recipe);

        using var metadata = JsonDocument.Parse(content.SearchMetadata);
        Assert.False(metadata.RootElement.TryGetProperty("isVegetarian", out _));
        Assert.DoesNotContain("Vegetarian:", content.DocumentText);
    }

    [Fact]
    public void Fingerprint_ChangesForContentAndSchemaVersion()
    {
        var builder = new RecipeSearchDocumentBuilder();
        var recipe = Recipe("[\"chicken\"]");
        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);

        recipe.Name = "Changed";
        Assert.NotEqual(fingerprint, SearchFingerprintService.ComputeSourceFingerprint(recipe, builder.Build(recipe)));
        Assert.NotEqual(fingerprint, SearchFingerprintService.ComputeSourceFingerprint(recipe, content with { SchemaVersion = content.SchemaVersion + 1 }));
    }

    [Fact]
    public void Build_PersistedFocusesTakePrecedenceOverHeuristics()
    {
        var builder = new RecipeSearchDocumentBuilder();

        var emptyOverride = Recipe("[\"salmon\"]");
        emptyOverride.Name = "Baked Salmon";
        emptyOverride.Focuses = [];
        using var emptyMeta = JsonDocument.Parse(builder.Build(emptyOverride).SearchMetadata);
        Assert.Empty(ReadFocuses(emptyMeta));

        var explicitFish = Recipe("[\"saffron\", \"fennel\"]");
        explicitFish.Name = "Bouillabaisse";
        explicitFish.Focuses = ["fish"];
        using var fishMeta = JsonDocument.Parse(builder.Build(explicitFish).SearchMetadata);
        Assert.Equal(["fish"], ReadFocuses(fishMeta));
    }

    [Theory]
    [InlineData("Baked Lemon Salmon", "[\"salmon\", \"lemon\"]", new[] { "fish" })]
    [InlineData("Saumon au four", "[\"saumon\", \"citron\"]", new[] { "fish" })]
    [InlineData("Pâtes au poisson", "[\"pâtes\", \"filet de poisson\"]", new[] { "fish", "pasta" })]
    [InlineData("Beef Stew", "[\"beef chuck\", \"carrots\"]", new[] { "beef" })]
    [InlineData("Bœuf bourguignon", "[\"bœuf\", \"vin rouge\"]", new[] { "beef" })]
    [InlineData("Roast Chicken", "[\"whole chicken\", \"herbs\"]", new[] { "poultry" })]
    [InlineData("Poulet rôti", "[\"poulet\", \"ail\"]", new[] { "poultry" })]
    [InlineData("Dinde aux herbes", "[\"dinde\"]", new[] { "poultry" })]
    [InlineData("Pork Chops", "[\"pork chops\", \"garlic\"]", new[] { "pork" })]
    [InlineData("Côtelettes de porc", "[\"porc\"]", new[] { "pork" })]
    [InlineData("Quiche Lorraine", "[\"lardons\", \"eggs\"]", new[] { "pork" })]
    [InlineData("Spaghetti Carbonara", "[\"spaghetti\", \"eggs\"]", new[] { "pasta" })]
    [InlineData("Pâtes au pesto", "[\"pâtes\", \"basilic\"]", new[] { "pasta" })]
    [InlineData("Lasagne", "[\"tomate\", \"fromage\"]", new[] { "pasta" })]
    public void Build_DeterministicFallbackClassifiesBilingualFocuses(string name, string ingredientsJson, string[] expected)
    {
        var recipe = Recipe(ingredientsJson);
        recipe.Name = name;
        recipe.Description = null;
        recipe.Focuses = null;

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        using var metadata = JsonDocument.Parse(content.SearchMetadata);

        Assert.Equal(expected, ReadFocuses(metadata));
    }

    [Theory]
    [InlineData("fish sauce")]
    [InlineData("sauce de poisson")]
    [InlineData("worcestershire sauce")]
    [InlineData("oyster sauce")]
    public void Build_PoultryWithCondimentDoesNotTagFish(string condiment)
    {
        var recipe = Recipe(JsonSerializer.Serialize(new[] { "chicken breast", condiment }));
        recipe.Name = "Glazed Chicken";
        recipe.Description = $"Savory chicken with {condiment}";
        recipe.Focuses = null;

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        using var metadata = JsonDocument.Parse(content.SearchMetadata);

        Assert.Equal(["poultry"], ReadFocuses(metadata));
    }

    [Theory]
    [InlineData("Mini Quiches Bacon et Jalapeño", "Cuites dans des moules à muffins", new[] { "bacon", "jalapeño", "œufs", "crème" }, new[] { "pork" })]
    [InlineData("Mini Quiches Bacon et Jalapeño", "Un moule à quiche en silicone", new[] { "bacon", "fromage" }, new[] { "pork" })]
    [InlineData("Wraps au poulet", "Tortilla plié en deux avec poulet grillé", new[] { "poulet", "tortilla" }, new[] { "poultry" })]
    [InlineData("Vegetable Soup", "Classic broth soup", new[] { "2 celery ribs", "carrots", "onion" }, new string[0])]
    [InlineData("Moules marinières", "Classique", new[] { "1 kg moules", "vin blanc", "échalotes" }, new[] { "fish" })]
    public void Build_DeterministicFallbackAvoidsFrenchAndEnglishHomonymFalsePositives(
        string name,
        string description,
        string[] ingredients,
        string[] expected)
    {
        var recipe = Recipe(JsonSerializer.Serialize(ingredients));
        recipe.Name = name;
        recipe.Description = description;
        recipe.Focuses = null;

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        using var metadata = JsonDocument.Parse(content.SearchMetadata);

        Assert.Equal(expected, ReadFocuses(metadata));
    }

    [Fact]
    public void Build_VegetarianRecipeExcludesMeatAndFishButAllowsPasta()
    {
        var recipe = Recipe("[\"spaghetti\", \"fish sauce\", \"chicken broth\", \"salmon\"]");
        recipe.Name = "Vegetarian Pasta with Beef Style Broth";
        recipe.IsVegetarian = true;
        recipe.Focuses = ["beef", "poultry", "pork", "fish", "pasta"];

        var content = new RecipeSearchDocumentBuilder().Build(recipe);
        using var metadata = JsonDocument.Parse(content.SearchMetadata);

        Assert.Equal(["pasta"], ReadFocuses(metadata));

        recipe.Focuses = null;
        var fallbackContent = new RecipeSearchDocumentBuilder().Build(recipe);
        using var fallbackMeta = JsonDocument.Parse(fallbackContent.SearchMetadata);

        Assert.Equal(["pasta"], ReadFocuses(fallbackMeta));
    }

    [Fact]
    public void Fingerprint_IsIdenticalRegardlessOfFocuses()
    {
        var builder = new RecipeSearchDocumentBuilder();
        var recipe = Recipe("[\"salmon\", \"lemon\"]");
        recipe.Name = "Baked Lemon Salmon";

        recipe.Focuses = null;
        var nullContent = builder.Build(recipe);
        var nullFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, nullContent);

        recipe.Focuses = [];
        var emptyContent = builder.Build(recipe);
        var emptyFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, emptyContent);

        recipe.Focuses = ["fish"];
        var fishContent = builder.Build(recipe);
        var fishFingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, fishContent);

        Assert.Equal(nullFingerprint, emptyFingerprint);
        Assert.Equal(nullFingerprint, fishFingerprint);
    }

    private static string[] ReadFocuses(JsonDocument metadata) =>
        metadata.RootElement.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray();

    private static Recipe Recipe(string ingredients) => new()
    {
        Id = Guid.Parse("11111111-1111-1111-1111-111111111111"),
        Name = " Lemon  Pasta ",
        Description = " Bright pasta ",
        Notes = " Serve warm ",
        CuisineType = " Italian ",
        RawMetadata = (string.IsNullOrWhiteSpace(ingredients) ? ingredients : "{\"recipeIngredient\":" + ingredients + "}"),
        TotalTime = "PT1H5M"
    };
}
