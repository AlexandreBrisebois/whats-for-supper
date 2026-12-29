using System.Net;
using System.Reflection;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed partial class RecipeSynthesisStructuredTests
{
    [Theory]
    [InlineData("valid")]
    [InlineData("malformed")]
    [InlineData("missing-name")]
    public async Task DescribeBootstrap_RealSynthesisPublishesStructuredGeneratedFactsOrHonestEmptyFallback(string mode)
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new Integration.DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = DateTimeOffset.Parse("2026-10-12T16:00:00Z") }, new()
            { ["Calendar:TimeZone"] = "America/Toronto", ["Tests:LocalRecipeStore"] = "true", ["Tests:RealWorkflowOrchestrator"] = "true" });
        await QualifySynthesisAsync(factory, mode);
    }

    internal static async Task QualifySynthesisAsync(TestWebApplicationFactory factory, string mode)
    {
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var storage = services.GetRequiredService<IStorageProvider>();
        await storage.SaveAsync("workflows", "goto-synthesis.yaml", await File.ReadAllTextAsync(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(), "api/src/RecipeApi/Workflows/goto-synthesis.yaml")));
        using var client = factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        const string description = "Make a simple pasta supper.";
        using var response = await client.PostAsJsonAsync("/api/recipes/describe", new { name = "Requested pasta", description });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("id").GetGuid();
        var db = services.GetRequiredService<RecipeDbContext>();
        var workflow = await db.WorkflowInstances.Include(x => x.Tasks).SingleAsync(x => x.WorkflowId == "goto-synthesis");
        var task = Assert.Single(workflow.Tasks, x => x.ProcessorName == "SynthesizeRecipe");
        const string source = """{"name":"Synthesized pasta","recipeYield":"4 servings","recipeIngredient":["200 g pasta","salt to taste"],"supply":[{"name":"pasta","requiredQuantity":{"value":200,"unitText":"g"}}],"recipeInstructions":[{"name":"Cook","itemListElement":[{"text":"Cook all 200 g pasta for 10 minutes."}]}]}""";
        var chat = new Mock<IChatClient>();
        var calls = 0;
        chat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> messages, ChatOptions _, CancellationToken _) =>
            {
                calls++;
                if (messages.Any(x => x.Text != null && x.Text.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal)))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                var result = messages.Any(x => x.Text.StartsWith("Description: ", StringComparison.Ordinal))
                    ? mode == "valid" ? source : mode == "malformed" ? "not valid JSON" : "{}"
                    : "A generated pasta dish.";
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, result));
            });
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(x => x.GetPrompt(It.IsAny<PromptType>())).Returns("Generate the selected recipe response.");
        var agent = ActivatorUtilities.CreateInstance<SynthesizeRecipeProcessor>(services, chat.Object, prompts.Object);
        var returned = await agent.ExecuteAsync(task, default);
        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        var structured = StructuredRecipeContentStore.Read(saved);
        Assert.NotNull(structured);
        Assert.True(saved.IsSynthesized);
        Assert.False(saved.IsReady);
        if (mode == "valid")
        {
            Assert.Equal(4, saved.Servings);
            Assert.Equal(4, structured.Servings);
            Assert.Equal("200", structured.IngredientLines[0].Amount!.Value!.N);
            Assert.Equal("g", structured.IngredientLines[0].Unit!.Text);
            Assert.Equal(new[] { "200 g pasta", "salt to taste" }, structured.IngredientLines.Select(StructuredRecipeContentStore.Render));
            Assert.All(structured.IngredientLines, line =>
            {
                Assert.Equal("source", line.Provenance.Origin);
                Assert.Equal(structured.SourceRevision, line.Provenance.SourceRef);
            });
        }
        else
        {
            Assert.Equal("Requested pasta", saved.Name);
            Assert.Empty(structured.IngredientLines);
            Assert.Empty(structured.InstructionSections);
            Assert.Null(structured.Servings);
        }
        var beforeReplay = calls;
        await agent.ExecuteAsync(task, default);
        Assert.Equal(beforeReplay, calls);

        var recipeStore = services.GetRequiredService<IRecipeStore>();
        await using (var heroStream = new MemoryStream([1, 2, 3]))
            await recipeStore.SaveHeroImageAsync(id, heroStream, default);

        var sync = Assert.Single(workflow.Tasks, x => x.ProcessorName == "SyncRecipe");
        var syncProcessor = ActivatorUtilities.CreateInstance<SyncRecipeProcessor>(services);
        var syncReturned = await syncProcessor.ExecuteAsync(sync, default);
        var validateSync = typeof(SyncRecipeProcessor).GetMethod("ValidateOriginalHistory", BindingFlags.Static | BindingFlags.NonPublic)!;
        Assert.Equal(id, validateSync.Invoke(null, [sync.Payload, JsonSerializer.Serialize(syncReturned, JsonDefaults.CamelCase)]));

        var categorization = Assert.Single(workflow.Tasks, x => x.ProcessorName == "CategorizeRecipe");
        var catChat = new Mock<IChatClient>();
        catChat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """{"cuisineType":"Italian","mealTypes":["Supper"],"primaryMealType":"Supper","isVegetarian":true}""")));
        var categorizeProcessor = ActivatorUtilities.CreateInstance<CategorizeRecipeProcessor>(services, catChat.Object);
        await categorizeProcessor.ExecuteAsync(categorization, default);
        db.ChangeTracker.Clear();
        var completed = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        Assert.Equal<string>(["Supper"], completed.MealTypes!);
        Assert.Equal(saved.StructuredContent, completed.StructuredContent);

        var ready = Assert.Single(workflow.Tasks, x => x.ProcessorName == "RecipeReady");
        var readyProcessor = ActivatorUtilities.CreateInstance<RecipeReadyProcessor>(services);
        await readyProcessor.ExecuteAsync(ready, default);
        await readyProcessor.ExecuteAsync(ready, default);
        db.ChangeTracker.Clear();
        var finalized = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        Assert.True(finalized.IsReady);
        Assert.True(finalized.IsSynthesized);
        Assert.Equal(saved.StructuredContent, finalized.StructuredContent);
        var read = await client.GetFromJsonAsync<RecipeDetailResponseDto>($"/api/recipes/{id}");
        Assert.Equal("synthesized", read!.Recipe.SourceType);
        if (mode == "valid")
        {
            const string week = "2026-10-12";
            var portions = (await client.GetFromJsonAsync<JsonElement>($"/api/schedule/servings?weekOffset=0&referenceWeekStartDate={week}")).GetProperty("data");
            using var chosen = await client.PutAsJsonAsync("/api/schedule/servings", new
            {
                referenceWeekStartDate = week,
                weekOffset = 0,
                expectedVersion = portions.GetProperty("version").GetString(),
                days = new[] { new { date = week, servings = 8 } }
            });
            Assert.Equal(HttpStatusCode.OK, chosen.StatusCode);
            using var assigned = await client.PostAsJsonAsync($"/api/schedule/assign?referenceWeekStartDate={week}",
                new { weekOffset = 0, dayIndex = 0, recipeId = id, requireEmpty = true });
            Assert.Equal(HttpStatusCode.OK, assigned.StatusCode);
            await services.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(new(2026, 10, 12), default);
            var schedule = (await client.GetFromJsonAsync<JsonElement>($"/api/schedule?weekOffset=0&referenceWeekStartDate={week}")).GetProperty("data");
            var pasta = Assert.Single(schedule.GetProperty("groceryItems").EnumerateArray(), row => row.GetProperty("normalizedKey").GetString() == "pasta");
            Assert.Equal("400", pasta.GetProperty("quantity").GetProperty("value").GetProperty("n").GetString());
            Assert.Equal("1", pasta.GetProperty("quantity").GetProperty("value").GetProperty("d").GetString());
            using var cleared = await client.PatchAsJsonAsync($"/api/recipes/{id}", new
            {
                expectedContentRevision = structured.ContentRevision,
                servings = 4,
                ingredientLines = structured.IngredientLines.Select((line, index) => new
                {
                    id = line.Id,
                    description = line.Description,
                    amount = index == 0 ? null : line.Amount,
                    amountText = index == 0 ? null : line.AmountText,
                    unit = line.Unit is null ? null : new RecipeUnitDto(line.Unit.Text, line.Unit.DefinitionId),
                    scaling = line.Scaling,
                    package = line.Package,
                    shopping = line.Shopping
                }).ToArray()
            });
            Assert.Equal(HttpStatusCode.OK, cleared.StatusCode);
            db.ChangeTracker.Clear();
            var human = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
            var protectedContent = StructuredRecipeContentStore.Read(human)!;
            Assert.Null(protectedContent.IngredientLines[0].Amount);
            Assert.Contains("amount", protectedContent.IngredientLines[0].Provenance.ProtectedFields);
            var callsBeforeLateReplay = calls;
            await agent.ExecuteAsync(task, default);
            Assert.Equal(callsBeforeLateReplay, calls);
            db.ChangeTracker.Clear();
            var afterReplay = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
            Assert.Equal(human.StructuredContent, afterReplay.StructuredContent);
            Assert.Equal(human.RawMetadata, afterReplay.RawMetadata);
            Assert.Equal([1, 2, 3], await services.GetRequiredService<IStorageProvider>().LoadAsync("recipes", $"{id}/hero.webp"));
        }
    }

    [Fact]
    public async Task SynthesizeRecipe_TolerantSchemaOrgPayload_WritesSchemaOrgWithoutPublicationsAndResolvesBilingualFoodIds()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new Integration.DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = DateTimeOffset.Parse("2026-10-12T16:00:00Z") }, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:LocalRecipeStore"] = "true",
                ["Tests:RealWorkflowOrchestrator"] = "true"
            });
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var storage = services.GetRequiredService<IStorageProvider>();
        await storage.SaveAsync("workflows", "goto-synthesis.yaml", await File.ReadAllTextAsync(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(), "api/src/RecipeApi/Workflows/goto-synthesis.yaml")));
        await services.GetRequiredService<FoodVocabularySeeder>().EnsureSeededAsync(default);

        using var client = factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        using var response = await client.PostAsJsonAsync("/api/recipes/describe", new { name = "Bilingual Beef Skillet", description = "Savory beef skillet" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("id").GetGuid();

        var db = services.GetRequiredService<RecipeDbContext>();
        var workflow = await db.WorkflowInstances.Include(x => x.Tasks).SingleAsync(x => x.WorkflowId == "goto-synthesis");
        var synthTask = Assert.Single(workflow.Tasks, x => x.ProcessorName == "SynthesizeRecipe");

        const string tolerantSchemaOrg = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Bilingual Beef Skillet",
              "recipeYield": "4 portions",
              "recipeIngredient": [
                "500 g ground beef",
                "30 ml of All-Purpose Flour",
                "2 c. à soupe d'huile d'olive",
                "1 onion, diced",
                "Salt"
              ],
              "supply": [
                { "@type": "HowToSupply", "name": "Ground beef", "requiredQuantity": { "@type": "QuantitativeValue", "value": 500, "unitText": "g" } },
                { "@type": "HowToSupply", "name": "All-purpose flour", "requiredQuantity": { "@type": "QuantitativeValue", "value": 30, "unitText": "ml" } },
                { "@type": "HowToSupply", "name": "Olive oil", "requiredQuantity": { "@type": "QuantitativeValue", "value": 2, "unitText": "tablespoon" } },
                { "@type": "HowToSupply", "name": "Onion", "requiredQuantity": { "@type": "QuantitativeValue", "value": 1 } },
                { "@type": "HowToSupply", "name": "Salt" }
              ],
              "recipeInstructions": [
                { "@type": "HowToSection", "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "text": "Brown 500 g ground beef with 1 onion, diced." }] }
              ]
            }
            """;

        var chat = new Mock<IChatClient>();
        chat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> messages, ChatOptions _, CancellationToken _) =>
            {
                if (messages.Any(x => x.Text != null && x.Text.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal)))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                var text = messages.Any(x => x.Text.StartsWith("Description: ", StringComparison.Ordinal))
                    ? tolerantSchemaOrg
                    : """{"cuisineType":"Canadian","mealTypes":["Supper"],"primaryMealType":"Supper","isVegetarian":false}""";
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, text));
            });
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(x => x.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");

        var agent = ActivatorUtilities.CreateInstance<SynthesizeRecipeProcessor>(services, chat.Object, prompts.Object);
        await agent.ExecuteAsync(synthTask, default);

        var recipeRepo = services.GetRequiredService<RecipeRepository>();
        var rawDiskJson = await recipeRepo.GetRecipeJsonAsync(id, default);
        using var diskDoc = JsonDocument.Parse(rawDiskJson);
        Assert.Equal("https://schema.org/", diskDoc.RootElement.GetProperty("@context").GetString());
        Assert.Equal("Recipe", diskDoc.RootElement.GetProperty("@type").GetString());
        Assert.False(diskDoc.RootElement.TryGetProperty("format", out _));
        Assert.False(diskDoc.RootElement.TryGetProperty("backupContentVersion", out _));

        var root = services.GetRequiredService<RecipesRootResolver>().Root;
        Assert.False(Directory.Exists(Path.Combine(root, id.ToString(), ".publications")));

        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        var structured = StructuredRecipeContentStore.Read(saved);
        Assert.NotNull(structured);
        Assert.Equal(4, structured.Servings);
        Assert.Equal(5, structured.IngredientLines.Count);
        Assert.Equal("500", structured.IngredientLines[0].Amount?.Value?.N);
        Assert.Equal("30", structured.IngredientLines[1].Amount?.Value?.N);
        Assert.Equal("2", structured.IngredientLines[2].Amount?.Value?.N);
        Assert.Equal("1", structured.IngredientLines[3].Amount?.Value?.N);
        Assert.Null(structured.IngredientLines[4].Amount);
        Assert.Contains(structured.IngredientLines, l => l.Shopping.FoodId is not null);

        var categorizeTask = Assert.Single(workflow.Tasks, x => x.ProcessorName == "CategorizeRecipe");
        var categorizeProcessor = ActivatorUtilities.CreateInstance<CategorizeRecipeProcessor>(services, chat.Object);
        await categorizeProcessor.ExecuteAsync(categorizeTask, default);

        var readyTask = Assert.Single(workflow.Tasks, x => x.ProcessorName == "RecipeReady");
        var readyProcessor = ActivatorUtilities.CreateInstance<RecipeReadyProcessor>(services);
        await readyProcessor.ExecuteAsync(readyTask, default);

        db.ChangeTracker.Clear();
        var finalized = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        Assert.True(finalized.IsReady);
        Assert.Equal("Canadian", finalized.CuisineType);
    }

    [Fact]
    public async Task SynthesizeRecipe_TolerantPayloadWithFractionsNumericYieldAndFlatSteps_ParsesFullRecipe()
    {
        var recordedOptions = new List<ChatOptions?>();
        var chat = new Mock<IChatClient>();

        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new Integration.DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = DateTimeOffset.Parse("2026-10-12T16:00:00Z") }, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:LocalRecipeStore"] = "true",
                ["Tests:RealWorkflowOrchestrator"] = "true"
            },
            configureServices: s => s.AddKeyedSingleton<IChatClient>(AiChatClients.Lite, (_, _) => chat.Object));
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var storage = services.GetRequiredService<IStorageProvider>();
        await storage.SaveAsync("workflows", "goto-synthesis.yaml", await File.ReadAllTextAsync(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(), "api/src/RecipeApi/Workflows/goto-synthesis.yaml")));

        const string description = """
            Pour 4 portion.
            Ingrédients
            4 poitrines de poulet désossée, sans la peau, coupée en cubes de 2,5 cm (1 po)
            1 ml (1/4 de c. à thé) de sel
            1 ml (1/4 de c. à thé) de poivre noir
            30 ml (2 c. à soupe) de beurre
            1/2 oignon, coupé en dés
            1 gousse d’ail, émincée
            1 pot (341 ml chacun) de Sauce pour poulet au beurre VH®
            125 ml (1/2 tasse) de crème à fouetter à 35 %
            Directives
            Étape 1
            Saler et poivrer le poulet.
            Étape 2
            Faire fondre le beurre et cuire le poulet, l'oignon et l'ail.
            Étape 3
            Ajouter la sauce et la crème et laisser mijoter.
            """;

        using var client = factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        using var response = await client.PostAsJsonAsync("/api/recipes/describe", new { name = "Poulet au beurre VH", description });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("id").GetGuid();

        var db = services.GetRequiredService<RecipeDbContext>();
        var workflow = await db.WorkflowInstances.Include(x => x.Tasks).SingleAsync(x => x.WorkflowId == "goto-synthesis");
        var synthTask = Assert.Single(workflow.Tasks, x => x.ProcessorName == "SynthesizeRecipe");

        const string tolerantAiPayload = """
            {
              "@context": "https://schema.org/",
              "@type": "Recipe",
              "name": "Poulet au beurre VH",
              "recipeYield": 4,
              "recipeIngredient": [
                "4 poitrines de poulet désossée",
                "1 ml (1/4 de c. à thé) de sel",
                "1 ml (1/4 de c. à thé) de poivre noir",
                "30 ml (2 c. à soupe) de beurre",
                "1/2 oignon, coupé en dés",
                "1 gousse d'ail, émincée",
                "1 pot (341 ml) de Sauce pour poulet au beurre VH",
                "125 ml (1/2 tasse) de crème à fouetter à 35 %"
              ],
              "supply": [
                { "name": "Poitrines de poulet", "requiredQuantity": { "value": 4 } },
                { "name": "Sel", "requiredQuantity": { "value": "1/4", "unitText": "tsp" } },
                { "name": "Poivre noir", "requiredQuantity": { "value": "1/4", "unitText": "tsp" } },
                { "name": "Beurre", "requiredQuantity": { "value": 30, "unitText": "ml" } },
                { "name": "Oignon", "requiredQuantity": { "value": "1/2" } },
                { "name": "Ail", "requiredQuantity": { "value": 1 } },
                { "name": "Sauce pour poulet au beurre VH", "requiredQuantity": { "value": 341, "unitText": "ml" } },
                { "name": "Crème à fouetter 35 %", "requiredQuantity": { "value": 125, "unitText": "ml" } }
              ],
              "recipeInstructions": [
                { "@type": "HowToStep", "text": "Saler et poivrer le poulet." },
                { "@type": "HowToStep", "text": "Faire fondre le beurre et cuire le poulet, l'oignon et l'ail." },
                { "@type": "HowToStep", "text": "Ajouter la sauce et la crème et laisser mijoter." }
              ]
            }
            """;

        chat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> messages, ChatOptions options, CancellationToken _) =>
            {
                recordedOptions.Add(options);
                if (messages.Any(x => x.Text != null && x.Text.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal)))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                var text = messages.Any(x => x.Text.StartsWith("Description: ", StringComparison.Ordinal))
                    ? tolerantAiPayload
                    : "A creamy butter chicken supper.";
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, text));
            });
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(x => x.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");

        var agent = ActivatorUtilities.CreateInstance<SynthesizeRecipeProcessor>(services, chat.Object, prompts.Object);
        await agent.ExecuteAsync(synthTask, default);

        Assert.Equal(3, recordedOptions.Count);
        Assert.Equal(ChatResponseFormat.Json, recordedOptions[0]?.ResponseFormat);
        Assert.Equal(16384, recordedOptions[0]?.MaxOutputTokens);
        Assert.Equal(ChatResponseFormat.Json, recordedOptions[1]?.ResponseFormat);
        Assert.Equal(16384, recordedOptions[1]?.MaxOutputTokens);
        Assert.Null(recordedOptions[2]?.ResponseFormat);
        Assert.Equal(16384, recordedOptions[2]?.MaxOutputTokens);

        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        var structured = StructuredRecipeContentStore.Read(saved);
        Assert.NotNull(structured);
        Assert.True(saved.IsSynthesized);
        Assert.Equal("Poulet au beurre VH", saved.Name);
        Assert.Equal(8, structured.IngredientLines.Count);
        var section = Assert.Single(structured.InstructionSections);
        Assert.Equal(3, section.Steps.Count);
    }

    [Fact]
    public async Task SynthesizeRecipe_MalformedFirstResponse_RefinesAndRecoversRecipe()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new Integration.DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = DateTimeOffset.Parse("2026-10-12T16:00:00Z") }, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:LocalRecipeStore"] = "true",
                ["Tests:RealWorkflowOrchestrator"] = "true"
            });
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var storage = services.GetRequiredService<IStorageProvider>();
        await storage.SaveAsync("workflows", "goto-synthesis.yaml", await File.ReadAllTextAsync(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(), "api/src/RecipeApi/Workflows/goto-synthesis.yaml")));

        using var client = factory.CreateAuthenticatedClient();
        client.DefaultRequestHeaders.Add("X-Family-Member-Id", factory.DefaultFamilyMemberId.ToString());
        using var response = await client.PostAsJsonAsync("/api/recipes/describe", new { name = "Quick Chili", description = "Beef and bean chili" });
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var id = (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data").GetProperty("id").GetGuid();

        var db = services.GetRequiredService<RecipeDbContext>();
        var workflow = await db.WorkflowInstances.Include(x => x.Tasks).SingleAsync(x => x.WorkflowId == "goto-synthesis");
        var synthTask = Assert.Single(workflow.Tasks, x => x.ProcessorName == "SynthesizeRecipe");

        const string validRefined = """
            {
              "name": "Quick Chili",
              "recipeYield": "4 portions",
              "recipeIngredient": ["500 g ground beef", "400 g kidney beans"],
              "supply": [
                { "name": "Ground beef", "requiredQuantity": { "value": 500, "unitText": "g" } },
                { "name": "Kidney beans", "requiredQuantity": { "value": 400, "unitText": "g" } }
              ],
              "recipeInstructions": [
                { "@type": "HowToSection", "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "text": "Brown beef and simmer with beans." }] }
              ]
            }
            """;

        var synthesisCalls = 0;
        var chat = new Mock<IChatClient>();
        chat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((IEnumerable<ChatMessage> messages, ChatOptions _, CancellationToken _) =>
            {
                if (messages.Any(x => x.Text != null && x.Text.Contains("Bind consuming ingredient occurrences", StringComparison.Ordinal)))
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, "{\"steps\":[]}"));
                if (messages.Any(x => x.Text.StartsWith("Description: ", StringComparison.Ordinal)))
                {
                    synthesisCalls++;
                    return new ChatResponse(new ChatMessage(ChatRole.Assistant, synthesisCalls == 1 ? "not valid json" : validRefined));
                }
                return new ChatResponse(new ChatMessage(ChatRole.Assistant, "A hearty beef and bean chili."));
            });
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(x => x.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");

        var agent = ActivatorUtilities.CreateInstance<SynthesizeRecipeProcessor>(services, chat.Object, prompts.Object);
        await agent.ExecuteAsync(synthTask, default);

        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == id);
        var structured = StructuredRecipeContentStore.Read(saved);
        Assert.NotNull(structured);
        Assert.Equal(2, synthesisCalls);
        Assert.Equal("Quick Chili", saved.Name);
        Assert.Equal(2, structured.IngredientLines.Count);
        Assert.Single(structured.InstructionSections);
    }

    [Fact]
    public async Task SynthesizeRecipe_FallbackWithEmptyRequestedName_TruncatesMultilineDescription()
    {
        await using var factory = await TestWebApplicationFactory.CreateWithAuthAsync(
            new Integration.DeploymentCalendarIntegrationTests.CalendarClock { UtcNow = DateTimeOffset.Parse("2026-10-12T16:00:00Z") }, new()
            {
                ["Calendar:TimeZone"] = "America/Toronto",
                ["Tests:LocalRecipeStore"] = "true",
                ["Tests:RealWorkflowOrchestrator"] = "true"
            });
        using var scope = factory.Services.CreateScope();
        var services = scope.ServiceProvider;
        var recipeId = Guid.NewGuid();
        var db = services.GetRequiredService<RecipeDbContext>();
        db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "",
            Description = "First line title\nSecond line ingredients\nThird line steps",
            ImageCount = 0,
            IsSynthesized = false,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await db.SaveChangesAsync();

        var chat = new Mock<IChatClient>();
        chat.Setup(x => x.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, "not valid json")));
        var prompts = new Mock<IPromptRepository>();
        prompts.Setup(x => x.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");

        var agent = ActivatorUtilities.CreateInstance<SynthesizeRecipeProcessor>(services, chat.Object, prompts.Object);
        await agent.DoSynthesizeRecipeAsync(recipeId, "First line title\nSecond line ingredients\nThird line steps", default);

        db.ChangeTracker.Clear();
        var saved = await db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId);
        Assert.Equal("First line title", saved.Name);
        Assert.DoesNotContain("\n", saved.Name);
    }
}
