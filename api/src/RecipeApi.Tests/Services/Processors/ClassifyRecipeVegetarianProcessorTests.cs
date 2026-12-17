using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public class ClassifyRecipeVegetarianProcessorTests
{
    [Theory]
    [InlineData("[\"lentils\", \"eggs\"]", true)]
    [InlineData("[\"beef\"]", false)]
    [InlineData("[\"pork\"]", false)]
    [InlineData("[\"chicken\"]", false)]
    [InlineData("[\"salmon\"]", false)]
    [InlineData("[\"shrimp\"]", false)]
    [InlineData("[\"chicken stock\"]", false)]
    [InlineData("[\"fish sauce\"]", false)]
    [InlineData("[\"anchovy\"]", false)]
    public async Task ExecuteAsync_AcceptsExplicitClassificationForIngredientCases(string ingredients, bool expected)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe { Id = Guid.NewGuid(), RawMetadata = (string.IsNullOrWhiteSpace(ingredients) ? ingredients : "{\"recipeIngredient\":" + ingredients + "}") };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        var chat = ResponseChat(expected);
        var processor = new ClassifyRecipeVegetarianProcessor(db, chat.Object, Policy(), new FixedClock());

        await processor.ExecuteAsync(new WorkflowTask { Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) }, CancellationToken.None);

        Assert.Equal(expected, recipe.IsVegetarian);
    }

    [Fact]
    public async Task ExecuteAsync_ClassifiesFromIngredientsAndDoesNotRequireRecipeTitle()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Chicken named but bean recipe", RawMetadata = "{\"@context\":\"https://schema.org\",\"@type\":\"Recipe\",\"recipeIngredient\":[\"white beans\", \"eggs\"]}" };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        var chat = ResponseChat(true);
        var processor = new ClassifyRecipeVegetarianProcessor(db, chat.Object,
            Policy(), new FixedClock());

        var result = await processor.ExecuteAsync(new WorkflowTask { Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) }, CancellationToken.None);

        Assert.True(recipe.IsVegetarian);
        Assert.Contains("white beans", chat.Invocations.Single().Arguments.OfType<IEnumerable<ChatMessage>>().Single().Single().Text);
    }

    [Theory]
    [InlineData("```json\n{\"isVegetarian\":true}\n```", true)]
    [InlineData("```\n{\"isVegetarian\":false}\n```", false)]
    public async Task ExecuteAsync_AcceptsMarkdownFencedClassificationJson(string responseText, bool expected)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe { Id = Guid.NewGuid(), RawMetadata = "{\"@context\":\"https://schema.org\",\"@type\":\"Recipe\",\"recipeIngredient\":[\"lentils\"]}" };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        var chat = new Mock<IChatClient>();
        chat.Setup(client => client.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseText)));
        var processor = new ClassifyRecipeVegetarianProcessor(db, chat.Object,
            Policy(), new FixedClock());

        await processor.ExecuteAsync(new WorkflowTask { Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) }, CancellationToken.None);

        Assert.Equal(expected, recipe.IsVegetarian);
    }

    [Fact]
    public async Task ExecuteAsync_MalformedResponsePreservesConfirmedFact()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = new Recipe { Id = Guid.NewGuid(), RawMetadata = "{\"@context\":\"https://schema.org\",\"@type\":\"Recipe\",\"recipeIngredient\":[\"lentils\"]}", IsVegetarian = true };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        var chat = new Mock<IChatClient>();
        chat.Setup(client => client.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, "not-json")));
        var processor = new ClassifyRecipeVegetarianProcessor(db, chat.Object,
            Policy(), new FixedClock());

        await Assert.ThrowsAsync<JsonException>(() => processor.ExecuteAsync(new WorkflowTask { Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id }) }, CancellationToken.None));

        Assert.True(recipe.IsVegetarian);
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task ExecuteAsync_ReusesFactCategorizedInSameWorkflow(bool categorized)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = await RecipeAsync(db, isVegetarian: null);
        var categorizeChat = ChatReturning($$"""{"cuisineType":"Italian","mealTypes":["Supper"],"primaryMealType":"Supper","isVegetarian":{{categorized.ToString().ToLowerInvariant()}}}""");
        var task = await CategorizeThenQueueAsync(db, recipe, categorizeChat.Object);
        var classifyChat = ResponseChat(!categorized);

        var result = await new ClassifyRecipeVegetarianProcessor(db, classifyChat.Object, Policy(), new FixedClock())
            .ExecuteAsync(task, CancellationToken.None);

        Assert.Empty(classifyChat.Invocations);
        Assert.Equal(categorized, recipe.IsVegetarian);
        var receipt = JsonSerializer.Serialize(result, JsonDefaults.CamelCase);
        Assert.Equal(recipe.Id, ClassifyRecipeVegetarianProcessor.ValidateOriginalHistory(task.Payload, receipt));
        using var doc = JsonDocument.Parse(receipt);
        Assert.Equal(categorized, doc.RootElement.GetProperty("isVegetarian").GetBoolean());
    }

    [Theory]
    [InlineData("not-json")]
    [InlineData("""{"cuisineType":"Italian","mealTypes":["Supper"],"primaryMealType":"Supper","isVegetarian":null}""")]
    public async Task ExecuteAsync_ReclassifiesStaleFactWhenCategorizationProducedNone(string categorization)
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = await RecipeAsync(db, isVegetarian: true);
        var task = await CategorizeThenQueueAsync(db, recipe, ChatReturning(categorization).Object);
        var classifyChat = ResponseChat(false);

        await new ClassifyRecipeVegetarianProcessor(db, classifyChat.Object, Policy(), new FixedClock())
            .ExecuteAsync(task, CancellationToken.None);

        Assert.Single(classifyChat.Invocations);
        Assert.False(recipe.IsVegetarian);
    }

    [Fact]
    public async Task ExecuteAsync_IgnoresFactCategorizedInAnotherWorkflow()
    {
        await using var db = TestDbContextFactory.Create();
        var recipe = await RecipeAsync(db, isVegetarian: null);
        var categorizeChat = ChatReturning("""{"cuisineType":"Italian","mealTypes":["Supper"],"primaryMealType":"Supper","isVegetarian":true}""");
        var task = await CategorizeThenQueueAsync(db, recipe, categorizeChat.Object);
        task.InstanceId = Guid.NewGuid();
        var classifyChat = ResponseChat(false);

        await new ClassifyRecipeVegetarianProcessor(db, classifyChat.Object, Policy(), new FixedClock())
            .ExecuteAsync(task, CancellationToken.None);

        Assert.Single(classifyChat.Invocations);
        Assert.False(recipe.IsVegetarian);
    }

    private static async Task<Recipe> RecipeAsync(RecipeDbContext db, bool? isVegetarian)
    {
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Lentils", RawMetadata = "{\"recipeIngredient\":[\"lentils\"]}", IsVegetarian = isVegetarian };
        db.Recipes.Add(recipe);
        await db.SaveChangesAsync();
        return recipe;
    }

    private static async Task<WorkflowTask> CategorizeThenQueueAsync(RecipeDbContext db, Recipe recipe, IChatClient chat)
    {
        var instanceId = Guid.NewGuid();
        var payload = JsonSerializer.Serialize(new { recipeId = recipe.Id });
        var categorize = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instanceId,
            TaskName = "categorize_recipe",
            ProcessorName = "CategorizeRecipe",
            Payload = payload,
            Status = RecipeApi.Models.TaskStatus.Completed
        };
        var processor = new CategorizeRecipeProcessor(new FixedClock(), db, chat, NullLogger<CategorizeRecipeProcessor>.Instance, Policy(),
            new DemoModeOptions(new ConfigurationBuilder().Build()), Mock.Of<IRecipeStore>(), Mock.Of<IScheduleEventPublisher>());
        categorize.Result = JsonSerializer.Serialize(await processor.ExecuteAsync(categorize, CancellationToken.None), JsonDefaults.CamelCase);
        Assert.Equal(recipe.Id, CategorizeRecipeProcessor.ValidateOriginalHistory(payload, categorize.Result));
        db.WorkflowInstances.Add(new WorkflowInstance { Id = instanceId, WorkflowId = "recipe-rebuild", Tasks = [categorize] });
        await db.SaveChangesAsync();
        return new WorkflowTask { TaskId = Guid.NewGuid(), InstanceId = instanceId, ProcessorName = "ClassifyRecipeVegetarian", Payload = payload };
    }

    private sealed class FixedClock : IClock { public DateTimeOffset UtcNow => DateTimeOffset.Parse("2026-09-24T12:00:00Z"); }
    private static VegetarianClassificationPolicy Policy() => new(Options.Create(new VegetarianClassificationOptions()));
    private static Mock<IChatClient> ResponseChat(bool value) =>
        ChatReturning($"{{\"isVegetarian\":{value.ToString().ToLowerInvariant()}}}");

    private static Mock<IChatClient> ChatReturning(string response)
    {
        var chat = new Mock<IChatClient>();
        chat.Setup(client => client.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, response)));
        return chat;
    }
}
