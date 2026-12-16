using System.Net;
using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai;
using Xunit;

namespace RecipeApi.Tests.Services.Agents;

public class RecipePromptHygieneTests
{
    private const string TranslationMarker = "TRANSLATION INSTRUCTION";
    private const string CompleteRecipe = """
        {"name":"Soup","recipeIngredient":["1 carrot"],"recipeInstructions":[{"itemListElement":[{"text":"Simmer the carrot."}]}]}
        """;
    private const string IncompleteRecipe = """{"name":"Soup"}""";

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task Extraction_KeepsSystemPromptStaticAndTranslatesThroughUserMessage(bool fromHtml)
    {
        var (calls, promptType) = await ExtractAsync([CompleteRecipe], "French", fromHtml);

        var extraction = calls[0];
        Assert.Equal($"system:{promptType}", extraction.System);
        Assert.Contains(TranslationMarker, extraction.User);
        Assert.Contains("French", extraction.User);
    }

    [Fact]
    public async Task ExtractionRefinement_KeepsSystemPromptStaticAndRepeatsTranslationRequest()
    {
        var (calls, _) = await ExtractAsync([IncompleteRecipe, CompleteRecipe], "French", fromHtml: false);

        var refinement = calls[1];
        Assert.Contains("initial extraction was incomplete", refinement.User);
        Assert.Equal("Continue your extraction work.", refinement.System);
        Assert.Contains(TranslationMarker, refinement.User);
    }

    [Fact]
    public async Task Extraction_WithoutTargetLanguage_AddsNoTranslationRequest()
    {
        var (calls, _) = await ExtractAsync([IncompleteRecipe, CompleteRecipe], "NONE", fromHtml: false);

        Assert.All(calls, call => Assert.DoesNotContain(TranslationMarker, call.System + call.User));
    }

    [Fact]
    public async Task Synthesis_KeepsEverySystemPromptStaticAndTranslatesThroughUserMessages()
    {
        var calls = await SynthesizeAsync([IncompleteRecipe, CompleteRecipe, "A simple soup."], "French");

        Assert.Equal(
            [$"system:{PromptType.RecipeSynthesis}", $"system:{PromptType.RecipeSynthesis}", $"system:{PromptType.DescriptionGeneration}"],
            calls.Select(call => call.System).ToArray());
        Assert.All(calls, call => Assert.Contains(TranslationMarker, call.User));
        Assert.StartsWith("Description: ", calls[0].User);
    }

    [Fact]
    public async Task SynthesisDescription_SendsCompactRecipeSummary()
    {
        var calls = await SynthesizeAsync([CompleteRecipe, "A simple soup."], targetLanguage: null);

        var description = calls[^1];
        Assert.Equal($"system:{PromptType.DescriptionGeneration}", description.System);
        Assert.Contains("Simmer the carrot.", description.User);
        Assert.DoesNotContain("HowToStep", description.User);
        Assert.DoesNotContain(TranslationMarker, description.User);
    }

    [Fact]
    public async Task GenerateDescription_SendsCompactRecipeSummary()
    {
        var recipeId = Guid.NewGuid();
        var storage = await StorageAsync(recipeId, imageCount: 0);
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.json", CompactRecipePromptSummaryBuilderTests.V3RecipeJson);
        var (chat, calls) = Chat(["Des pâtes crémeuses."]);
        var processor = new GenerateDescriptionProcessor(chat, Prompts(), Config(null), NullLogger<GenerateDescriptionProcessor>.Instance,
            db: null, recipeStore: null, recipeRepository: new RecipeRepository(storage), clock: null);

        await processor.DoGenerateDescriptionAsync(recipeId, CancellationToken.None);

        var call = Assert.Single(calls);
        Assert.Contains("Pâtes crémeuses", call.User);
        Assert.Contains("Cuire les pâtes.", call.User);
        Assert.DoesNotContain("HowToDirection", call.User);
        Assert.DoesNotContain("supply-1-pates", call.User);
    }

    [Fact]
    public async Task FallbackHero_SendsCompactRecipeSummary()
    {
        var recipeId = Guid.NewGuid();
        var store = new Mock<IRecipeStore>();
        store.Setup(s => s.ReadInfoAsync(recipeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new RecipeInfo { Id = recipeId, ImageCount = 0 });
        store.Setup(s => s.ReadRecipeJsonAsync(recipeId, It.IsAny<CancellationToken>()))
            .ReturnsAsync(CompactRecipePromptSummaryBuilderTests.V3RecipeJson);
        using var handler = new CapturingHandler();
        var agent = new RecipeHeroAgent(store.Object, DemoAiBoundaryTests.Config(demo: false),
            NullLogger<RecipeHeroAgent>.Instance, new DemoAiBoundaryTests.ClientFactory(handler));

        await agent.CreateHeroImageAsync(recipeId);

        using var body = JsonDocument.Parse(handler.Body!);
        var prompt = body.RootElement.GetProperty("contents")[0].GetProperty("parts")[0].GetProperty("text").GetString()!;
        Assert.Contains("400x400 WebP hero image", prompt);
        Assert.Contains("Pâtes crémeuses", prompt);
        Assert.Contains("Cuire les pâtes.", prompt);
        Assert.DoesNotContain("HowToDirection", prompt);
        Assert.DoesNotContain("supply-1-pates", prompt);
        store.Verify(s => s.SaveHeroImageAsync(recipeId, It.IsAny<Stream>(), It.IsAny<CancellationToken>()), Times.Once);
    }

    private static async Task<(List<Call> Calls, PromptType PromptType)> ExtractAsync(
        string[] responses, string targetLanguage, bool fromHtml)
    {
        var recipeId = Guid.NewGuid();
        await using var db = TestDbContextFactory.Create();
        db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pending" });
        await db.SaveChangesAsync();
        var storage = await StorageAsync(recipeId, imageCount: 1);
        var repository = new RecipeRepository(storage);
        if (fromHtml) await repository.SaveContentHtmlAsync(recipeId, "<html><body>Soup</body></html>", CancellationToken.None);
        var (chat, calls) = Chat(responses);
        var processor = new ExtractRecipeProcessor(chat, Prompts(), Config(targetLanguage), NullLogger<ExtractRecipeProcessor>.Instance,
            db, recipeStore: null, recipeRepository: repository,
            vocabulary: TestPublicationStore.Vocabulary(db, storage, new SystemClock()), clock: null);

        await processor.DoExtractRecipeAsync(recipeId, CancellationToken.None);

        return (calls, fromHtml ? PromptType.WebRecipeExtraction : PromptType.RecipeExtraction);
    }

    private static async Task<List<Call>> SynthesizeAsync(string[] responses, string? targetLanguage)
    {
        var recipeId = Guid.NewGuid();
        await using var db = TestDbContextFactory.Create();
        db.Recipes.Add(new Recipe { Id = recipeId, Name = "Soup" });
        await db.SaveChangesAsync();
        var storage = await StorageAsync(recipeId, imageCount: 0);
        var (chat, calls) = Chat(responses);
        var processor = new SynthesizeRecipeProcessor(chat, Prompts(), Config(targetLanguage), NullLogger<SynthesizeRecipeProcessor>.Instance,
            db, recipeStore: null, recipeRepository: new RecipeRepository(storage),
            vocabulary: TestPublicationStore.Vocabulary(db, storage, new SystemClock()), clock: new SystemClock());

        await processor.DoSynthesizeRecipeAsync(recipeId, "A carrot soup.", CancellationToken.None);

        return calls;
    }

    private static async Task<InMemoryStorageProvider> StorageAsync(Guid recipeId, int imageCount)
    {
        var storage = new InMemoryStorageProvider();
        await storage.SaveAsync("recipes", $"{recipeId}/recipe.info",
            JsonSerializer.Serialize(new RecipeInfo { Id = recipeId, ImageCount = imageCount }, JsonDefaults.CamelCase));
        for (var index = 0; index < imageCount; index++)
            await storage.SaveAsync("recipes", $"{recipeId}/original/{index}.jpg", new byte[] { 0xFF, 0xD8, 0xFF });
        return storage;
    }

    private static IConfiguration Config(string? targetLanguage) =>
        new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["IMPORT_TARGET_LANGUAGE"] = targetLanguage
        }).Build();

    private static IPromptRepository Prompts()
    {
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(p => p.GetPrompt(It.IsAny<PromptType>())).Returns((PromptType type) => $"system:{type}");
        return prompts.Object;
    }

    private static (IChatClient Chat, List<Call> Calls) Chat(string[] responses)
    {
        var calls = new List<Call>();
        var chat = new Mock<IChatClient>();
        chat.Setup(c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions?>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> messages, ChatOptions? options, CancellationToken _) =>
            {
                var sent = messages.ToList();
                var system = string.Concat(sent.Where(m => m.Role == ChatRole.System).Select(m => m.Text)) + options?.Instructions;
                if (system == $"system:{PromptType.RecipeStepBinding}")
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                calls.Add(new Call(system, string.Join("\n", sent.Where(m => m.Role == ChatRole.User).Select(m => m.Text))));
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, responses[Math.Min(calls.Count, responses.Length) - 1]));
            });
        return (chat.Object, calls);
    }

    private sealed record Call(string System, string User);

    private sealed class CapturingHandler : HttpMessageHandler
    {
        public string? Body { get; private set; }

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Body = await request.Content!.ReadAsStringAsync(ct);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(
                    """{"candidates":[{"content":{"parts":[{"inlineData":{"mimeType":"image/webp","data":"BAUG"}}]}}]}""",
                    System.Text.Encoding.UTF8, "application/json")
            };
        }
    }
}
