using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Categorization;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public sealed class CategorizeRecipeProcessorTests
{
    [Theory]
    [InlineData("Pâtes au pesto de basilic", "Vegetarian pasta tossed with fresh pesto.", "Dinner", "Supper")]
    [InlineData("Warm Harvest Salad with Maple Dressing", "Roasted squash and chickpeas with dressing.", "Supper", "Supper")]
    [InlineData("Saucisses et légumes rôtis", "French sausage sheet-pan supper with dip on the side.", "Supper", "Supper")]
    [InlineData("Huevos Rancheros with Salsa", "Crispy tortillas and eggs with tomato salsa.", "Breakfast", "Breakfast")]
    [InlineData("Avocado Toast with Vinaigrette", "Brunch toast with lemon vinaigrette.", "Brunch", "Brunch")]
    [InlineData("Grain Bowl with Herb Dressing", "Midday lunch bowl with green dressing.", "Lunch", "Lunch")]
    [InlineData("Warm Pear Crisp with Caramel Dip", "Sweet baked fruit dessert.", "Dessert", "Dessert")]
    public async Task EstablishedPrimaryMealType_IsNotOverriddenToSides_ByCondimentKeywords(
        string name,
        string description,
        string llmPrimaryMealType,
        string expectedMealType)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = description,
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["olive oil","herbs"]}""",
        };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();

        var chatClient = StubChatClient($$"""
            {
              "cuisineType": "Mediterranean",
              "mealTypes": ["{{llmPrimaryMealType}}"],
              "primaryMealType": "{{llmPrimaryMealType}}",
              "isVegetarian": true
            }
            """);

        var processor = new CategorizeRecipeProcessor(
            new SystemClock(),
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            Mock.Of<IRecipeStore>(),
            Mock.Of<IScheduleEventPublisher>());

        await processor.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipe.Id);
        Assert.NotNull(updated);
        Assert.Contains(expectedMealType, updated!.MealTypes ?? []);
        Assert.DoesNotContain("Sides", updated.MealTypes ?? []);
    }

    [Theory]
    [InlineData("Roasted Garlic Herb Dip", "Creamy party dip.", "Appetizer")]
    [InlineData("Classic Pan Gravy", "Rich gravy for roasting.", "Sides")]
    [InlineData("Fresh Tomato Salsa", "Bright chopped salsa.", null)]
    public async Task StandaloneSideOrDip_WithoutMainMealSlot_MapsToSides(
        string name,
        string description,
        string? llmPrimaryMealType)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            Description = description,
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["tomato","salt"]}""",
        };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();

        var primaryJson = llmPrimaryMealType is null ? "null" : $"\"{llmPrimaryMealType}\"";
        var mealTypesJson = llmPrimaryMealType is null ? "[]" : $"[\"{llmPrimaryMealType}\"]";
        var chatClient = StubChatClient($$"""
            {
              "cuisineType": "American",
              "mealTypes": {{mealTypesJson}},
              "primaryMealType": {{primaryJson}},
              "isVegetarian": true
            }
            """);

        var processor = new CategorizeRecipeProcessor(
            new SystemClock(),
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            Mock.Of<IRecipeStore>(),
            Mock.Of<IScheduleEventPublisher>());

        await processor.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipe.Id);
        Assert.NotNull(updated);
        Assert.Contains("Sides", updated!.MealTypes ?? []);
        if (llmPrimaryMealType is null)
        {
            Assert.DoesNotContain("Supper", updated.MealTypes ?? []);
        }
    }

    [Fact]
    public async Task CategorizeReadyUnknownRecipe_ReconcilesDiscoverabilityAndInfo_WithoutOverwritingDescription()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(
            configurationOverrides: new() { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var publisher = new Mock<IScheduleEventPublisher>();

        var recipeId = Guid.NewGuid();
        const string originalDescription = "Original user-preserved description.";
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Pasta al Pesto",
            Description = originalDescription,
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["spaghetti","basil","pine nuts"]}""",
            IsReady = true,
            IsDiscoverable = false,
            RotationSource = "Unknown",
            RotationHumanOff = false,
        });
        await db.SaveChangesAsync();

        await store.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Pasta al Pesto",
            Description = originalDescription,
            RotationVersion = 0,
        }, CancellationToken.None);

        var chatClient = StubChatClient("""
            {
              "cuisineType": "Italian",
              "mealTypes": ["Dinner"],
              "primaryMealType": "Dinner",
              "isVegetarian": true
            }
            """);

        var processor = new CategorizeRecipeProcessor(
            clock,
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            store,
            publisher.Object);

        await processor.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId }) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipeId);
        Assert.NotNull(updated);
        Assert.Equal(["Supper"], updated!.MealTypes!);
        Assert.Equal(originalDescription, updated.Description);
        Assert.True(updated.IsDiscoverable);
        Assert.Equal("AI", updated.RotationSource);

        var info = await store.ReadInfoAsync(recipeId, CancellationToken.None);
        Assert.NotNull(info);
        Assert.Equal(["Supper"], info!.MealTypes!);
        Assert.True(info.IsDiscoverable);
        Assert.Equal(1, info.RotationVersion);
        Assert.Equal("AI", info.RotationSource);
        using var infoDoc = JsonDocument.Parse(JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        Assert.False(infoDoc.RootElement.TryGetProperty("category", out _));
        publisher.Verify(p => p.PublishAllSuggestionsInvalidatedAsync(), Times.Once);
    }

    [Theory]
    [InlineData("celebration", "Celebration")]
    [InlineData("holiday", "Holiday")]
    [InlineData("tradition", "Tradition")]
    [InlineData("party", "Party")]
    public async Task OccasionMealTypes_AreNormalizedAndPreserved(string llmMealType, string expectedMealType)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Roast Turkey",
            Description = "Festive centerpiece roast.",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["turkey","herbs"]}""",
        };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();

        var chatClient = StubChatClient($$"""
            {
              "cuisineType": "Canadian",
              "mealTypes": ["Supper", "{{llmMealType}}"],
              "primaryMealType": "Supper",
              "isVegetarian": false
            }
            """);

        var processor = new CategorizeRecipeProcessor(
            new SystemClock(),
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            Mock.Of<IRecipeStore>(),
            Mock.Of<IScheduleEventPublisher>());

        await processor.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipe.Id);
        Assert.NotNull(updated);
        Assert.Equal(["Supper", expectedMealType], updated!.MealTypes!);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task LlmFailureOrMalformedJson_DoesNotClobberExistingCategorizationOrRotation(bool throwException)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Classic Lasagna",
            Description = "Layered pasta bake.",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["pasta","tomato sauce","ricotta"]}""",
            CuisineType = "Italian",
            MealTypes = ["Supper"],
            IsVegetarian = true,
            IsReady = true,
            IsDiscoverable = false,
            RotationSource = "Unknown",
            RotationHumanOff = false,
        };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();

        var chatClient = new Mock<IChatClient>();
        if (throwException)
        {
            chatClient.Setup(c => c.GetResponseAsync(
                    It.IsAny<IEnumerable<ChatMessage>>(),
                    It.IsAny<ChatOptions?>(),
                    It.IsAny<CancellationToken>()))
                .ThrowsAsync(new HttpRequestException("Transient LLM failure"));
        }
        else
        {
            chatClient.Setup(c => c.GetResponseAsync(
                    It.IsAny<IEnumerable<ChatMessage>>(),
                    It.IsAny<ChatOptions?>(),
                    It.IsAny<CancellationToken>()))
                .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, "not valid json {")));
        }

        var processor = new CategorizeRecipeProcessor(
            new SystemClock(),
            db,
            chatClient.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            Mock.Of<IRecipeStore>(),
            Mock.Of<IScheduleEventPublisher>());

        await processor.ExecuteAsync(
            new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) },
            CancellationToken.None);

        var updated = await db.Recipes.FindAsync(recipe.Id);
        Assert.NotNull(updated);
        Assert.Equal("Italian", updated!.CuisineType);
        Assert.NotNull(updated.MealTypes);
        Assert.Equal(["Supper"], updated.MealTypes);
        Assert.True(updated.IsVegetarian);
        Assert.False(updated.IsDiscoverable);
        Assert.Equal("Unknown", updated.RotationSource);
    }

    [Theory]
    [InlineData("""{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":[]}""")]
    [InlineData(null)]
    public async Task EmptyUnscaledIngredients_ForceNullIsVegetarian_AndNormalizeFocusesAgainstNull(string? rawMetadata)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Beef Pasta Bake",
            Description = "Hearty family supper.",
            RawMetadata = rawMetadata,
            IsVegetarian = null,
        };

        var chatClient = StubChatClient("""
            {
              "cuisineType": "Italian",
              "mealTypes": ["Supper"],
              "primaryMealType": "Supper",
              "isVegetarian": true,
              "focuses": ["beef", "pasta"]
            }
            """);

        var categorizer = new RecipeCategorizer(
            chatClient.Object,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            new SystemClock(),
            NullLogger<RecipeCategorizer>.Instance);

        var result = await categorizer.CategorizeAsync(recipe, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal("Italian", result.CuisineType);
        Assert.Equal(["Supper"], result.MealTypes);
        Assert.Null(result.IsVegetarian);
        Assert.Equal(["beef", "pasta"], result.Focuses!);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task NonEmptyUnscaledIngredients_PreserveModelIsVegetarian_AndNormalizeFocuses(bool modelIsVegetarian)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Pasta Dish",
            Description = "Weeknight dinner.",
            RawMetadata = """{"@context":"https://schema.org","@type":"Recipe","recipeIngredient":["pasta","tomato sauce"]}""",
            IsVegetarian = null,
        };

        var isVegJson = modelIsVegetarian ? "true" : "false";
        var chatClient = StubChatClient($$"""
            {
              "cuisineType": "Italian",
              "mealTypes": ["Supper"],
              "primaryMealType": "Supper",
              "isVegetarian": {{isVegJson}},
              "focuses": ["beef", "pasta"]
            }
            """);

        var categorizer = new RecipeCategorizer(
            chatClient.Object,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build()),
            new SystemClock(),
            NullLogger<RecipeCategorizer>.Instance);

        var result = await categorizer.CategorizeAsync(recipe, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.Equal(modelIsVegetarian, result.IsVegetarian);
        string[] expectedFocuses = modelIsVegetarian ? ["pasta"] : ["beef", "pasta"];
        Assert.Equal(expectedFocuses, result.Focuses!);
    }

    private static Mock<IChatClient> StubChatClient(string jsonResponse)
    {
        var mock = new Mock<IChatClient>();
        mock.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, jsonResponse)));
        return mock;
    }
}
