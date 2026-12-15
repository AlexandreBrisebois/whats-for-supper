using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public class CategorizeIngredientsProcessorTests : IDisposable
{
    private readonly RecipeDbContext _db;
    private readonly Mock<IChatClient> _chatClientMock;
    private readonly CategorizeIngredientsProcessor _processor;

    private readonly Guid _recipeId = Guid.NewGuid();

    public CategorizeIngredientsProcessorTests()
    {
        _db = TestDbContextFactory.Create();
        _chatClientMock = new Mock<IChatClient>();

        _processor = new CategorizeIngredientsProcessor(
            new RecipeApi.Services.SystemClock(), _db,
            _chatClientMock.Object,
            new Mock<ILogger<CategorizeIngredientsProcessor>>().Object);
    }

    public void Dispose() => _db.Dispose();


    private static string BuildRawMetadata(params string[] ingredientNames)
    {
        var supply = ingredientNames.Select(n => new { name = n });
        return JsonSerializer.Serialize(new { supply });
    }

    private static WorkflowTask MakeTask(Guid recipeId) => new()
    {
        TaskId = Guid.NewGuid(),
        Payload = JsonSerializer.Serialize(new { recipeId }),
    };

    private static string BuildLlmResponse(params (string key, string section)[] entries)
    {
        var items = entries.Select(e => new
        {
            normalizedKey = e.key,
            section = e.section,
            confidence = 0.95,
        });
        return JsonSerializer.Serialize(items);
    }

    private void SetupLlmResponse(string responseJson)
    {
        _chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, responseJson)));
    }

    private void SetupLlmFailure()
    {
        _chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ThrowsAsync(new HttpRequestException("LLM service unavailable"));
    }


    [Fact]
    public async Task DelayedProvider_RetainsArrivingManualCorrectionAndDiscardsForeignKeys()
    {
        _db.Recipes.Add(new Recipe { Id = _recipeId, RawMetadata = BuildRawMetadata("onion") });
        await _db.SaveChangesAsync();
        _chatClientMock.Setup(c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(),
            It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()))
            .Returns(async () =>
            {
                _db.IngredientCategories.Add(new IngredientCategory
                { NormalizedKey = "onion", GrocerySection = "Pantry", Source = "manual", Confidence = 1 });
                await _db.SaveChangesAsync();
                return new ChatResponse(new ChatMessage(ChatRole.Assistant,
                    BuildLlmResponse(("onion", "Produce"), ("foreign purchase", "Meat"))));
            });
        await _processor.ExecuteAsync(MakeTask(_recipeId), default);
        var correction = Assert.Single(_db.IngredientCategories);
        Assert.Equal("onion", correction.NormalizedKey);
        Assert.Equal("Pantry", correction.GrocerySection);
        Assert.Equal("manual", correction.Source);
        Assert.Equal(1, correction.Confidence);
    }

    [Fact]
    public async Task StructuredRecipe_UsesCurrentShoppingNamesInsteadOfOldSupply()
    {
        var current = new StructuredRecipeContent(2, "content.current", "source.current", 4,
            [new RecipeIngredientLineDto
            {
                Id = Guid.NewGuid(), Description = "fresh", Amount = null, AmountText = null,
                Unit = null, Scaling = "proportional", Package = null,
                Shopping = new("fresh", null, null), Provenance = new("human", null, [])
            }], []);
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            RawMetadata = BuildRawMetadata("stale"),
            StructuredContent = JsonSerializer.Serialize(current)
        });
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "fresh",
            GrocerySection = "Produce",
            Confidence = 0.99,
            Source = "llm"
        });
        await _db.SaveChangesAsync();

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        _chatClientMock.Verify(c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(),
            It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()), Times.Never);
    }

    [Fact]
    public async Task AllIngredientsCached_NoLlmCall()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "Cached Recipe",
            RawMetadata = BuildRawMetadata("chicken breast", "tomato"),
        });
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "chicken breast",
            GrocerySection = "Meat",
            Confidence = 0.99,
            Source = "llm",
        });
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "tomato",
            GrocerySection = "Produce",
            Confidence = 0.98,
            Source = "llm",
        });
        await _db.SaveChangesAsync();

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        _chatClientMock.Verify(
            c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()),
            Times.Never);
    }

    [Fact]
    public async Task SomeUncached_LlmCalledWithOnlyUncachedNames()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "Partial Cache Recipe",
            RawMetadata = BuildRawMetadata("chicken breast", "tomato", "heavy cream"),
        });
        _db.IngredientCategories.Add(new IngredientCategory
        {
            NormalizedKey = "tomato",
            GrocerySection = "Produce",
            Confidence = 0.98,
            Source = "llm",
        });
        await _db.SaveChangesAsync();

        string? capturedPrompt = null;
        _chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .Callback<IEnumerable<ChatMessage>, ChatOptions?, CancellationToken>((msgs, _, _) =>
            {
                capturedPrompt = msgs.FirstOrDefault()?.Text ?? string.Empty;
            })
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant,
                BuildLlmResponse(("chicken breast", "Meat"), ("heavy cream", "Dairy & Eggs")))));

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        _chatClientMock.Verify(
            c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()),
            Times.Once);

        Assert.NotNull(capturedPrompt);
        Assert.Contains("chicken breast", capturedPrompt);
        Assert.Contains("heavy cream", capturedPrompt);
        Assert.DoesNotContain("tomato", capturedPrompt);
    }

    [Fact]
    public async Task LlmPrompt_ContainsMeatAndSeafoodAsSeparateEntries_NotCombined()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "Section Check Recipe",
            RawMetadata = BuildRawMetadata("salmon fillet"),
        });
        await _db.SaveChangesAsync();

        string? capturedPrompt = null;
        _chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .Callback<IEnumerable<ChatMessage>, ChatOptions?, CancellationToken>((msgs, _, _) =>
            {
                capturedPrompt = msgs.FirstOrDefault()?.Text ?? string.Empty;
            })
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant,
                BuildLlmResponse(("salmon fillet", "Seafood")))));

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        Assert.NotNull(capturedPrompt);
        Assert.Contains("\"Meat\"", capturedPrompt);
        Assert.Contains("\"Seafood\"", capturedPrompt);

        Assert.DoesNotContain("Meat & Seafood", capturedPrompt);

        Assert.Contains("\"Grocery\"", capturedPrompt);
        Assert.DoesNotContain("\"Uncategorized\"", capturedPrompt);
    }

    [Fact]
    public async Task LlmReturnsMeatAndSeafood_EntryDiscarded()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "Invalid Section Recipe",
            RawMetadata = BuildRawMetadata("beef steak"),
        });
        await _db.SaveChangesAsync();

        SetupLlmResponse(BuildLlmResponse(("beef steak", "Meat & Seafood")));

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        var entry = await _db.IngredientCategories.FindAsync("beef steak");
        Assert.Null(entry);
    }

    [Fact]
    public async Task LlmReturnsInvalidSection_InvalidDiscarded_ValidUpserted()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "Mixed Validity Recipe",
            RawMetadata = BuildRawMetadata("chicken breast", "mystery ingredient"),
        });
        await _db.SaveChangesAsync();

        SetupLlmResponse(BuildLlmResponse(
            ("chicken breast", "Meat"),
            ("mystery ingredient", "NotARealSection")));

        await _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None);

        var chickenEntry = await _db.IngredientCategories.FindAsync("chicken breast");
        Assert.NotNull(chickenEntry);
        Assert.Equal("Meat", chickenEntry.GrocerySection);

        var mysteryEntry = await _db.IngredientCategories.FindAsync("mystery ingredient");
        Assert.Null(mysteryEntry);
    }

    [Fact]
    public async Task LlmCallFails_ProcessorCompletesWithoutThrowing()
    {
        _db.Recipes.Add(new Recipe
        {
            Id = _recipeId,
            Name = "LLM Failure Recipe",
            RawMetadata = BuildRawMetadata("olive oil"),
        });
        await _db.SaveChangesAsync();

        SetupLlmFailure();

        var exception = await Record.ExceptionAsync(() =>
            _processor.ExecuteAsync(MakeTask(_recipeId), CancellationToken.None));

        Assert.Null(exception);

        var entry = await _db.IngredientCategories.FindAsync("olive oil");
        Assert.Null(entry);
    }
}
