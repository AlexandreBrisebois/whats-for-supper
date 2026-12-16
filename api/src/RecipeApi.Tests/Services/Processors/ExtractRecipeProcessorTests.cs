using RecipeApi.Tests.Infrastructure;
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
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public class ExtractRecipeProcessorTests : IDisposable
{
    private readonly Mock<IChatClient> _chatClientMock;
    private readonly InMemoryStorageProvider _storage;
    private readonly RecipeRepository _recipeRepository;
    private readonly RecipeDbContext _db;
    private readonly ExtractRecipeProcessor _agent;
    private readonly Guid _recipeId = Guid.NewGuid();

    public ExtractRecipeProcessorTests()
    {
        _chatClientMock = new Mock<IChatClient>();
        _storage = new InMemoryStorageProvider();
        _recipeRepository = new RecipeRepository(_storage);

        var promptRepositoryMock = new Mock<IPromptRepository>();
        promptRepositoryMock.Setup(p => p.GetPrompt(It.IsAny<PromptType>())).Returns("Extract prompt");

        var mockConfig = new Mock<IConfiguration>();
        var mockSection = new Mock<IConfigurationSection>();
        mockConfig.Setup(c => c.GetSection(It.IsAny<string>())).Returns(mockSection.Object);
        mockSection.Setup(s => s.GetSection(It.IsAny<string>())).Returns(mockSection.Object);

        var dbOptions = new DbContextOptionsBuilder<RecipeDbContext>()
            .UseTestDatabase(Guid.NewGuid().ToString())
            .Options;
        _db = new RecipeDbContext(dbOptions);
        _db.Recipes.Add(new Recipe { Id = _recipeId, Name = "Pending" });
        _db.SaveChanges();

        _agent = new ExtractRecipeProcessor(
            _chatClientMock.Object,
            promptRepositoryMock.Object,
            mockConfig.Object,
            new Mock<ILogger<ExtractRecipeProcessor>>().Object,
            _db,
            recipeStore: null,
            recipeRepository: _recipeRepository,
            vocabulary: TestPublicationStore.Vocabulary(_db, _storage, new SystemClock()),
            clock: null);
    }

    public void Dispose()
    {
    }

    [Fact]
    public async Task ExecuteAsync_ValidPayload_ExtractsRecipe()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 1 };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "dummy image data");

        var task = new WorkflowTask
        {
            Payload = $"{{\"recipeId\": \"{_recipeId}\"}}"
        };

        var jsonResponse = """
            {
              "name": "Test Recipe",
              "recipeIngredient": ["Ing 1"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Mix the ingredients." }]
                }
              ]
            }
            """;
        SetupTwoPassChat(jsonResponse);

        await _agent.ExecuteAsync(task, CancellationToken.None);

        var exists = await _storage.LoadAsync("recipes", $"{_recipeId}/recipe.json");
        Assert.NotNull(exists);
        var savedJson = System.Text.Encoding.UTF8.GetString(exists);
        Assert.Contains("Test Recipe", savedJson);
        using var doc = System.Text.Json.JsonDocument.Parse(savedJson);
        Assert.Equal("https://schema.org/", doc.RootElement.GetProperty("@context").GetString());
        Assert.Equal("Recipe", doc.RootElement.GetProperty("@type").GetString());
        Assert.False(doc.RootElement.TryGetProperty("format", out _));
        var publicationEntries = await _storage.FindAsync("recipes", ".publications");
        Assert.Empty(publicationEntries);
    }

    [Fact]
    public async Task ExecuteAsync_MissingRecipeInfo_ThrowsFileNotFoundException()
    {

        var task = new WorkflowTask
        {
            Payload = $"{{\"recipeId\": \"{_recipeId}\"}}"
        };

        await Assert.ThrowsAsync<FileNotFoundException>(() => _agent.ExecuteAsync(task, CancellationToken.None));
    }

    [Fact]
    public async Task ExecuteAsync_PersistsTotalTimeAndAppendsSwapNotesWithoutOverwritingUserNotes()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 2, Notes = "Kids loved this." };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "front image");
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/1.jpg", "back image");

        var existingRecipe = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existingRecipe.Notes = "Kids loved this.";
        await _db.SaveChangesAsync();

        var jsonResponse = """
            {
              "name": "One-Pan Chicken and Orzo",
              "recipeYield": "2 portions",
              "totalTime": "PT35M",
              "recipeIngredient": ["2 Chicken Breasts", "170 g Orzo"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "1. Prep and cook chicken",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Cook chicken for 4-6 min." }]
                }
              ],
              "comment": [
                {
                  "@type": "Comment",
                  "name": "Swap suggestion",
                  "text": "Substitute chicken thighs (270 g) or organic chicken breasts (2)."
                }
              ]
            }
            """;
        SetupTwoPassChat(jsonResponse);

        await _agent.ExecuteAsync(new WorkflowTask { Payload = $"{{\"recipeId\": \"{_recipeId}\"}}" }, CancellationToken.None);

        var updatedRecipe = await _db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal("PT35M", updatedRecipe.TotalTime);
        Assert.Equal("Kids loved this.", updatedRecipe.Notes);

        var updatedInfo = await _recipeRepository.GetInfoAsync(_recipeId, CancellationToken.None);
        Assert.Equal("PT35M", updatedInfo.TotalTime);
        Assert.Equal("Kids loved this.", updatedInfo.Notes);

        var savedJson = System.Text.Encoding.UTF8.GetString((await _storage.LoadAsync("recipes", $"{_recipeId}/recipe.json"))!);
        using var savedDoc = System.Text.Json.JsonDocument.Parse(savedJson);
        Assert.False(savedDoc.RootElement.TryGetProperty("notes", out _));
        Assert.Equal(
            "Substitute chicken thighs (270 g) or organic chicken breasts (2).",
            savedDoc.RootElement.GetProperty("comment")[0].GetProperty("text").GetString());
    }

    [Fact]
    public async Task ExecuteAsync_GuidedRepair_MergesCustomizationNotesWithoutOverwritingUserNotes()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 2, Name = "Parmesan Pan-Fried Gnocchi", Notes = "Family favorite." };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "front image");
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/1.jpg", "back image");

        var initialSchemaOrg = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Parmesan Pan-Fried Gnocchi",
              "recipeYield": "2 portions",
              "recipeIngredient": ["350 g Gnocchi", "56 g Baby Spinach"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "1. Prep veggies and sauce",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Chop spinach." }]
                }
              ]
            }
            """;
        var (structuredContent, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            _recipeId, initialSchemaOrg, null, null, Guid.NewGuid(), "source");

        var existingRecipe = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existingRecipe.Name = "Parmesan Pan-Fried Gnocchi";
        existingRecipe.Notes = "Family favorite.";
        existingRecipe.RawMetadata = initialSchemaOrg;
        existingRecipe.StructuredContent = System.Text.Json.JsonSerializer.Serialize(structuredContent, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
        existingRecipe.FoodMappingEvidence = evidence;
        existingRecipe.Servings = structuredContent.Servings;
        _db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = _recipeId,
            Reasons = ["ingredients", "steps"],
            Status = RecipeImportReportStatus.Reimporting
        });
        await _db.SaveChangesAsync();

        var repairedJsonResponse = """
            {
              "name": "Parmesan Pan-Fried Gnocchi",
              "recipeYield": "2 portions",
              "totalTime": "PT30M",
              "recipeIngredient": ["350 g Gnocchi", "56 g Baby Spinach"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "1. Prep veggies and sauce",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Chop spinach." }]
                }
              ],
              "comment": [
                {
                  "@type": "Comment",
                  "name": "Optional add-on",
                  "text": "Add shrimp (285 g); drain, rinse, pat dry, season with salt and pepper, cook in 1/2 tbsp oil for 2-3 min, and top bowls with shrimp."
                }
              ]
            }
            """;
        SetupTwoPassChat(repairedJsonResponse);

        await _agent.ExecuteAsync(new WorkflowTask { Payload = $"{{\"recipeId\": \"{_recipeId}\"}}" }, CancellationToken.None);

        var updatedRecipe = await _db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal("Family favorite.", updatedRecipe.Notes);
        var savedJson = System.Text.Encoding.UTF8.GetString((await _storage.LoadAsync("recipes", $"{_recipeId}/recipe.json"))!);
        using var savedDoc = System.Text.Json.JsonDocument.Parse(savedJson);
        Assert.False(savedDoc.RootElement.TryGetProperty("notes", out _));
        Assert.Equal(
            "Add shrimp (285 g); drain, rinse, pat dry, season with salt and pepper, cook in 1/2 tbsp oil for 2-3 min, and top bowls with shrimp.",
            savedDoc.RootElement.GetProperty("comment")[0].GetProperty("text").GetString());
    }

    [Fact]
    public async Task ExecuteAsync_GuidedIngredientOnlyRepair_AllowsChangedDescriptionsAndMembership()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 2, Name = "One-Pan Chicken and Orzo" };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "front image");
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/1.jpg", "back image");

        var initialSchemaOrg = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "One-Pan Chicken and Orzo",
              "recipeYield": "4 portions",
              "recipeIngredient": ["2 Chicken Breasts *", "270 g Chicken Thighs", "170 g Orzo"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "1. Prep and cook chicken",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Cook chicken in 1/2 tbsp oil." }]
                }
              ]
            }
            """;
        var (structuredContent, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            _recipeId, initialSchemaOrg, null, null, Guid.NewGuid(), "source");

        var existingRecipe = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existingRecipe.Name = "One-Pan Chicken and Orzo";
        existingRecipe.RawMetadata = initialSchemaOrg;
        existingRecipe.StructuredContent = System.Text.Json.JsonSerializer.Serialize(structuredContent, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
        existingRecipe.FoodMappingEvidence = evidence;
        existingRecipe.Servings = structuredContent.Servings;
        _db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = _recipeId,
            Reasons = ["ingredients"],
            Note = "Remove swap chicken thighs, strip asterisk, and include oil",
            Status = RecipeImportReportStatus.Reimporting
        });
        await _db.SaveChangesAsync();

        var repairedJsonResponse = """
            {
              "name": "One-Pan Chicken and Orzo",
              "recipeYield": "2 portions",
              "totalTime": "PT35M",
              "recipeIngredient": ["2 Chicken Breasts", "170 g Orzo", "0.5 tbsp oil"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "1. Prep and cook chicken",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Cook chicken in 1/2 tbsp oil." }]
                }
              ],
              "comment": [
                {
                  "@type": "Comment",
                  "name": "Swap suggestion",
                  "text": "Substitute chicken thighs (270 g) for chicken breasts."
                }
              ]
            }
            """;
        SetupTwoPassChat(repairedJsonResponse);

        await _agent.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            Payload = $"{{\"recipeId\": \"{_recipeId}\", \"repairReasons\": \"ingredients\", \"repairNote\": \"Remove swap chicken thighs, strip asterisk, and include oil\"}}"
        }, CancellationToken.None);

        var updatedRecipe = await _db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        var updatedContent = StructuredRecipeContentStore.Read(updatedRecipe)!;
        Assert.Equal(2, updatedContent.Servings);
        Assert.Contains(updatedContent.IngredientLines, l => l.Description == "Chicken Breasts");
        Assert.Contains(updatedContent.IngredientLines, l => l.Description == "Orzo");
        Assert.Contains(updatedContent.IngredientLines, l => l.Description == "oil");
        Assert.DoesNotContain(updatedContent.IngredientLines, l => l.Description == "Chicken Thighs");
        Assert.DoesNotContain(updatedContent.IngredientLines, l => l.Description.Contains('*'));

        var savedJsonBytes = await _storage.LoadAsync("recipes", $"{_recipeId}/recipe.json");
        Assert.NotNull(savedJsonBytes);
        var savedJson = System.Text.Encoding.UTF8.GetString(savedJsonBytes);
        Assert.Contains("Chicken Breasts", savedJson);
        Assert.DoesNotContain("Chicken Thighs", savedJson);
    }

    [Fact]
    public async Task ExecuteAsync_UpgradeV3RebuildMode_UpgradesToV3AndPreservesProtectedEditsAndNotesWithoutImportReport()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 1, Notes = "Family favorite" };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "front image");

        var initialSchemaOrg = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Weeknight Pasta",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g pasta", "2 tbsp olive oil"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "Cook",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Boil 200 g pasta." }]
                }
              ]
            }
            """;
        var (v2Content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            _recipeId, initialSchemaOrg, null, null, Guid.NewGuid(), "source");
        var protectedLine = v2Content.IngredientLines[0] with
        {
            Description = "250 g whole wheat pasta",
            Provenance = v2Content.IngredientLines[0].Provenance with { Origin = "human", ProtectedFields = ["description"] }
        };
        var editedContent = v2Content with
        {
            ContentSchemaVersion = 2,
            Servings = 6,
            IngredientLines = [protectedLine, v2Content.IngredientLines[1]]
        };

        var existingRecipe = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existingRecipe.Name = "Weeknight Pasta";
        existingRecipe.Notes = "Family favorite";
        existingRecipe.Rating = RecipeRating.Love;
        existingRecipe.ContentSchemaVersion = 2;
        existingRecipe.RawMetadata = initialSchemaOrg;
        existingRecipe.StructuredContent = System.Text.Json.JsonSerializer.Serialize(editedContent, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
        existingRecipe.FoodMappingEvidence = evidence;
        existingRecipe.Servings = 6;
        await _db.SaveChangesAsync();

        var freshExtractionJson = """
            {
              "name": "Weeknight Pasta",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g pasta", "2 tbsp olive oil"],
              "recipeInstructions": [
                {
                  "@type": "HowToSection",
                  "name": "Cook",
                  "itemListElement": [{ "@type": "HowToStep", "text": "Boil 200 g pasta." }]
                }
              ]
            }
            """;
        SetupTwoPassChat(freshExtractionJson);

        await _agent.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            Payload = $"{{\"recipeId\": \"{_recipeId}\", \"rebuildMode\": \"upgrade-v3\"}}"
        }, CancellationToken.None);

        var updated = await _db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal(3, updated.ContentSchemaVersion);
        Assert.Equal("Family favorite", updated.Notes);
        Assert.Equal(RecipeRating.Love, updated.Rating);
        Assert.Equal(6, updated.Servings);
        var updatedContent = StructuredRecipeContentStore.Read(updated)!;
        Assert.Equal(3, updatedContent.ContentSchemaVersion);
        Assert.Contains(updatedContent.IngredientLines, l => l.Description == "250 g whole wheat pasta");
    }

    [Fact]
    public async Task ExecuteAsync_ForceRebuildMode_PerformsCleanV3ExtractionWithoutImportReport()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 1 };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        await _storage.SaveAsync("recipes", $"{_recipeId}/original/0.jpg", "front image");

        var initialSchemaOrg = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Old Pasta",
              "recipeYield": "4 portions",
              "recipeIngredient": ["200 g pasta"],
              "recipeInstructions": [{ "@type": "HowToSection", "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "text": "Boil pasta." }] }]
            }
            """;
        var (v2Content, evidence) = StructuredRecipeContentStore.FromSchemaOrg(
            _recipeId, initialSchemaOrg, null, null, Guid.NewGuid(), "source");
        var existingRecipe = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existingRecipe.Name = "Old Pasta";
        existingRecipe.ContentSchemaVersion = 2;
        existingRecipe.Servings = 6;
        existingRecipe.RawMetadata = initialSchemaOrg;
        existingRecipe.StructuredContent = System.Text.Json.JsonSerializer.Serialize(v2Content with { ContentSchemaVersion = 2 }, new System.Text.Json.JsonSerializerOptions(System.Text.Json.JsonSerializerDefaults.Web));
        existingRecipe.FoodMappingEvidence = evidence;
        await _db.SaveChangesAsync();

        var freshExtractionJson = """
            {
              "name": "Rebuilt Pasta",
              "recipeYield": "4 portions",
              "recipeIngredient": ["250 g rigatoni"],
              "recipeInstructions": [{ "@type": "HowToSection", "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "text": "Boil 250 g rigatoni." }] }]
            }
            """;
        SetupTwoPassChat(freshExtractionJson);

        await _agent.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            Payload = $"{{\"recipeId\": \"{_recipeId}\", \"rebuildMode\": \"force-rebuild\"}}"
        }, CancellationToken.None);

        var updated = await _db.Recipes.AsNoTracking().SingleAsync(x => x.Id == _recipeId);
        Assert.Equal(3, updated.ContentSchemaVersion);
        Assert.Equal("Rebuilt Pasta", updated.Name);
        Assert.Equal(4, updated.Servings);
        var updatedContent = StructuredRecipeContentStore.Read(updated)!;
        Assert.Contains(updatedContent.IngredientLines, l => l.Description == "rigatoni");
    }

    [Fact]
    public async Task ExecuteAsync_RebuildMode_SkipsSynthesizedOrEmptyOriginalWithoutCallingChatClient()
    {
        var info = new RecipeInfo { Id = _recipeId, ImageCount = 0, IsSynthesized = true };
        await _storage.SaveAsync("recipes", $"{_recipeId}/recipe.info", System.Text.Json.JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        var existing = await _db.Recipes.SingleAsync(x => x.Id == _recipeId);
        existing.IsSynthesized = true;
        await _db.SaveChangesAsync();

        await _agent.ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            Payload = $"{{\"recipeId\": \"{_recipeId}\", \"rebuildMode\": \"upgrade-v3\"}}"
        }, CancellationToken.None);

        _chatClientMock.Verify(
            c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()),
            Times.Never);
    }

    private void SetupTwoPassChat(string pass1Json)
    {
        _chatClientMock.Setup(c => c.GetResponseAsync(
            It.IsAny<IEnumerable<ChatMessage>>(),
            It.IsAny<ChatOptions>(),
            It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> msgs, ChatOptions _, CancellationToken _) =>
            {
                var combined = string.Join("\n", msgs.Select(m => m.Text));
                if (combined.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                if (combined.Contains("Recipe Data (JSON)", StringComparison.Ordinal))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "A tasty dish."));
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, pass1Json));
            });
    }
}
