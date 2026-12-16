using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public class SynthesizeRecipeRebuildTests
{
    [Fact]
    public async Task ExecuteAsync_UpgradeV3RebuildMode_UpgradesSynthesizedRecipeFromExistingJsonText()
    {
        var recipeId = Guid.NewGuid();
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);
        var chatMock = SetupPass2Chat();

        var dbOptions = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase(Guid.NewGuid().ToString())
            .Options;
        using var db = new RecipeDbContext(dbOptions);

        var existingJson = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Quick Garlic Toast",
              "recipeYield": "2 portions",
              "recipeIngredient": ["2 slices bread", "1 tbsp butter"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "Toast",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Spread 1 tbsp butter on 2 slices bread and toast." }]
                }
              ]
            }
            """;
        var (v2Content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, existingJson, null, null, Guid.NewGuid(), "source");
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Quick Garlic Toast",
            Description = "Crispy garlic bread",
            IsSynthesized = true,
            ContentSchemaVersion = 2,
            Servings = 2,
            RawMetadata = existingJson,
            StructuredContent = JsonSerializer.Serialize(v2Content with { ContentSchemaVersion = 2 }, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
            FoodMappingEvidence = evidence
        });
        await db.SaveChangesAsync();
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.json", existingJson);
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.info", JsonSerializer.Serialize(new RecipeInfo { Id = recipeId, Name = "Quick Garlic Toast", IsSynthesized = true }, JsonDefaults.CamelCase));

        var processor = CreateProcessor(chatMock.Object, db, repo, storage);
        await processor.ExecuteAsync(new WorkflowTask
        {
            Payload = $"{{\"recipeId\": \"{recipeId}\", \"rebuildMode\": \"upgrade-v3\"}}"
        }, CancellationToken.None);

        var updated = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId);
        Assert.Equal(3, updated.ContentSchemaVersion);
        Assert.True(updated.IsSynthesized);
        Assert.Equal("Quick Garlic Toast", updated.Name);
    }

    [Fact]
    public async Task ExecuteAsync_UpgradeV3RebuildMode_UpgradesEmptyHtmlFallbackWithoutFlippingIsSynthesized()
    {
        var recipeId = Guid.NewGuid();
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);
        var chatMock = SetupPass2Chat();

        var dbOptions = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase(Guid.NewGuid().ToString())
            .Options;
        using var db = new RecipeDbContext(dbOptions);

        var existingJson = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "HTML Fallback Soup",
              "recipeYield": "4 portions",
              "recipeIngredient": ["4 cups broth"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "Simmer",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Simmer 4 cups broth." }]
                }
              ]
            }
            """;
        var (v2Content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            recipeId, existingJson, null, null, Guid.NewGuid(), "source");
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "HTML Fallback Soup",
            IsSynthesized = false,
            ImageCount = 0,
            ContentSchemaVersion = 2,
            Servings = 4,
            RawMetadata = existingJson,
            StructuredContent = JsonSerializer.Serialize(v2Content with { ContentSchemaVersion = 2 }, new JsonSerializerOptions(JsonSerializerDefaults.Web)),
            FoodMappingEvidence = evidence
        });
        await db.SaveChangesAsync();
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.json", existingJson);
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.info", JsonSerializer.Serialize(new RecipeInfo { Id = recipeId, Name = "HTML Fallback Soup", ImageCount = 0, IsSynthesized = false }, JsonDefaults.CamelCase));
        await storage.SaveAsync("recipes", $"{recipeId}/original/content.html", "   ");

        var processor = CreateProcessor(chatMock.Object, db, repo, storage);
        await processor.ExecuteAsync(new WorkflowTask
        {
            Payload = $"{{\"recipeId\": \"{recipeId}\", \"rebuildMode\": \"upgrade-v3\"}}"
        }, CancellationToken.None);

        var updated = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId);
        Assert.Equal(3, updated.ContentSchemaVersion);
        Assert.False(updated.IsSynthesized);
    }

    [Fact]
    public async Task ExecuteAsync_UpgradeV3RebuildMode_SkipsWhenAlreadyV3()
    {
        var recipeId = Guid.NewGuid();
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);
        var chatMock = new Mock<IChatClient>();

        var dbOptions = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase(Guid.NewGuid().ToString())
            .Options;
        using var db = new RecipeDbContext(dbOptions);

        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Already V3",
            IsSynthesized = false,
            ImageCount = 1,
            ContentSchemaVersion = 3,
            StructuredContent = "{}"
        });
        await db.SaveChangesAsync();

        var processor = CreateProcessor(chatMock.Object, db, repo, storage);
        await processor.ExecuteAsync(new WorkflowTask
        {
            Payload = $"{{\"recipeId\": \"{recipeId}\", \"rebuildMode\": \"upgrade-v3\"}}"
        }, CancellationToken.None);

        chatMock.Verify(
            c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    private static SynthesizeRecipeProcessor CreateProcessor(
        IChatClient chatClient,
        RecipeDbContext db,
        RecipeRepository repo,
        InMemoryStorageProvider storage)
    {
        var promptRepo = new Mock<IPromptRepository>();
        promptRepo.Setup(p => p.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");
        var configMock = new Mock<IConfiguration>();
        var sectionMock = new Mock<IConfigurationSection>();
        configMock.Setup(c => c.GetSection(It.IsAny<string>())).Returns(sectionMock.Object);
        sectionMock.Setup(s => s.GetSection(It.IsAny<string>())).Returns(sectionMock.Object);

        return new SynthesizeRecipeProcessor(
            chatClient,
            promptRepo.Object,
            configMock.Object,
            new Mock<ILogger<SynthesizeRecipeProcessor>>().Object,
            db,
            recipeStore: null,
            recipeRepository: repo,
            vocabulary: TestPublicationStore.Vocabulary(db, storage, new SystemClock()),
            clock: new SystemClock());
    }

    private static Mock<IChatClient> SetupPass2Chat()
    {
        var mock = new Mock<IChatClient>();
        mock.Setup(c => c.GetResponseAsync(
            It.IsAny<IEnumerable<ChatMessage>>(),
            It.IsAny<ChatOptions>(),
            It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}")));
        return mock;
    }
}
