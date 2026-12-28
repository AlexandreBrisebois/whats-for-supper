using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Categorization;
using RecipeApi.Services.Management;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai.Batch;
using Xunit;

namespace RecipeApi.Tests.Services.Ai;

public sealed class FocusClassificationBatchTests : IAsyncLifetime
{
    private AiBatchTestHost _host = null!;

    public async Task InitializeAsync() => _host = await AiBatchTestHost.CreateAsync();

    public async Task DisposeAsync() => await _host.DisposeAsync();

    [Fact]
    public async Task RecipeCategorizer_NormalizesFocusesAndEnforcesVegetarianGuard()
    {
        var chatClient = new Mock<IChatClient>();
        chatClient.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "cuisineType": "Italian",
                  "mealTypes": ["Supper"],
                  "primaryMealType": "Supper",
                  "isVegetarian": true,
                  "focuses": ["pasta", "FISH", "seafood", "chicken", "vegetarian", "Pasta"]
                }
                """)));

        var categorizer = new RecipeCategorizer(
            chatClient.Object,
            new VegetarianClassificationPolicy(Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new ConfigurationBuilder().Build()),
            new SystemClock(),
            NullLogger<RecipeCategorizer>.Instance);

        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Veggie Pasta",
            RawMetadata = """{"recipeIngredient":["spaghetti","tomato"]}"""
        };

        var result = await categorizer.CategorizeAsync(recipe, CancellationToken.None);

        Assert.True(result.Succeeded);
        Assert.NotNull(result.Focuses);
        Assert.Equal(["pasta"], result.Focuses!);
    }

    [Fact]
    public async Task CategorizeRecipeProcessor_PersistsFocusesAndSyncsRecipeInfo()
    {
        var recipe = await AddRecipeAsync("Bouillabaisse", """{"recipeIngredient":["saffron","fennel"]}""", focuses: null);
        await WriteInfoAsync(recipe);

        var chatClient = new Mock<IChatClient>();
        chatClient.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "cuisineType": "French",
                  "mealTypes": ["Supper"],
                  "primaryMealType": "Supper",
                  "isVegetarian": false,
                  "focuses": ["fish", "seafood"]
                }
                """)));

        await _host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var store = sp.GetRequiredService<IRecipeStore>();
            var processor = new CategorizeRecipeProcessor(
                new SystemClock(),
                db,
                chatClient.Object,
                NullLogger<CategorizeRecipeProcessor>.Instance,
                new VegetarianClassificationPolicy(Options.Create(new VegetarianClassificationOptions())),
                new DemoModeOptions(new ConfigurationBuilder().Build()),
                store,
                sp.GetRequiredService<IScheduleEventPublisher>());

            await processor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "categorize_recipe",
                ProcessorName = "CategorizeRecipe",
                Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id })
            }, CancellationToken.None);
        });

        var persisted = await _host.QueryAsync(db => db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipe.Id));
        Assert.NotNull(persisted.Focuses);
        Assert.Equal(["fish"], persisted.Focuses!);

        var info = await _host.InScopeAsync(sp => sp.GetRequiredService<IRecipeStore>().ReadInfoAsync(recipe.Id, CancellationToken.None));
        Assert.NotNull(info);
        Assert.NotNull(info!.Focuses);
        Assert.Equal(["fish"], info.Focuses!);
    }

    [Fact]
    public async Task CategorizeRecipeProcessor_RefreshesSearchMetadataInPlaceWithoutInvalidatingReadyEmbedding()
    {
        var recipe = await AddRecipeAsync("Bouillabaisse", """{"recipeIngredient":["saffron","fennel"]}""", focuses: null);
        await WriteInfoAsync(recipe);

        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        var staleMetadata = """{"cuisineTypes":[],"ingredients":["fennel","saffron"],"mealTypes":[],"tags":[],"totalTimeMinutes":null}""";

        await _host.QueryAsync(async db =>
        {
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = staleMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiOptions.DefaultEmbeddingModelId,
                EmbeddingFingerprint = fingerprint,
                SourceFingerprint = fingerprint,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = _host.Clock.UtcNow
            });
            return await db.SaveChangesAsync();
        });

        var chatClient = new Mock<IChatClient>();
        chatClient.Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "cuisineType": "French",
                  "mealTypes": ["Supper"],
                  "primaryMealType": "Supper",
                  "isVegetarian": false,
                  "focuses": ["fish"]
                }
                """)));

        await _host.InScopeAsync(async sp =>
        {
            var db = sp.GetRequiredService<RecipeDbContext>();
            var store = sp.GetRequiredService<IRecipeStore>();
            var processor = new CategorizeRecipeProcessor(
                new SystemClock(),
                db,
                chatClient.Object,
                NullLogger<CategorizeRecipeProcessor>.Instance,
                new VegetarianClassificationPolicy(Options.Create(new VegetarianClassificationOptions())),
                new DemoModeOptions(new ConfigurationBuilder().Build()),
                store,
                sp.GetRequiredService<IScheduleEventPublisher>());

            await processor.ExecuteAsync(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = Guid.NewGuid(),
                TaskName = "categorize_recipe",
                ProcessorName = "CategorizeRecipe",
                Payload = JsonSerializer.Serialize(new { recipeId = recipe.Id })
            }, CancellationToken.None);
        });

        var doc = await _host.QueryAsync(db => db.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == recipe.Id));
        Assert.Equal("ready", doc.IndexStatus);
        Assert.Equal("ready", doc.EmbeddingStatus);
        Assert.Equal(fingerprint, doc.SourceFingerprint);
        using var meta = JsonDocument.Parse(doc.SearchMetadata);
        Assert.Equal(["french"], meta.RootElement.GetProperty("cuisineTypes").EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.Equal(["supper"], meta.RootElement.GetProperty("mealTypes").EnumerateArray().Select(x => x.GetString()!).ToArray());
        Assert.Equal(["fish"], meta.RootElement.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray());
    }

    [Fact]
    public async Task Reconciliation_RefreshesStaleMetadataInPlaceAndEnqueuesOneFocusBatchItem()
    {
        var recipe = await AddRecipeAsync("Bouillabaisse", """{"recipeIngredient":["saffron","fennel"]}""", focuses: null);
        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        var staleMetadata = """{"cuisineTypes":[],"ingredients":["fennel","saffron"],"mealTypes":[],"tags":[],"totalTimeMinutes":null}""";

        await _host.QueryAsync(async db =>
        {
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = staleMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiOptions.DefaultEmbeddingModelId,
                EmbeddingFingerprint = fingerprint,
                SourceFingerprint = fingerprint,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.1f, 0.2f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = _host.Clock.UtcNow
            });
            return await db.SaveChangesAsync();
        });

        await ReconcileAsync();
        await ReconcileAsync();

        var doc = await _host.QueryAsync(db => db.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == recipe.Id));
        Assert.Equal("ready", doc.EmbeddingStatus);
        Assert.Equal(fingerprint, doc.SourceFingerprint);
        using var meta = JsonDocument.Parse(doc.SearchMetadata);
        Assert.True(meta.RootElement.TryGetProperty("focuses", out _));

        var focusItems = await _host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking()
            .Include(x => x.BatchJob)
            .Where(x => x.RecipeId == recipe.Id && x.BatchJob.JobKind == AiBatchJobKind.FocusClassification)
            .ToListAsync());
        Assert.Empty(focusItems);
        Assert.Empty(await _host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking()
            .Include(x => x.BatchJob)
            .Where(x => x.RecipeId == recipe.Id && x.BatchJob.JobKind == AiBatchJobKind.Embeddings)
            .ToListAsync()));
    }

    [Theory]
    [InlineData(true, false)]
    [InlineData(false, true)]
    public async Task Reconciliation_InactiveAiOrDemoMode_EnqueuesZeroFocusBatchItems(bool demo, bool aiInactive)
    {
        await using var host = await AiBatchTestHost.CreateAsync(
            configure: aiInactive
                ? services =>
                {
                    var capability = new Mock<IAiCapabilityService>();
                    capability.SetupGet(x => x.IsActive).Returns(false);
                    services.AddSingleton(capability.Object);
                }
        : null,
            demo: demo);

        var recipeId = Guid.NewGuid();
        await host.QueryAsync(async db =>
        {
            db.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "Saumon au four",
                RawMetadata = """{"recipeIngredient":["saumon","citron"]}""",
                IsReady = true,
                Focuses = null,
                CreatedAt = host.Clock.UtcNow,
                UpdatedAt = host.Clock.UtcNow
            });
            return await db.SaveChangesAsync();
        });

        await host.InScopeAsync(sp => sp.GetRequiredService<SearchReconciliationWorkflow>().ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "reconcile_search",
            ProcessorName = "ReconcileRecipeSearch",
            Payload = "{}"
        }, CancellationToken.None));

        var items = await host.QueryAsync(db => db.AiBatchJobItems.AsNoTracking().ToListAsync());
        Assert.Empty(items);
    }

    [Theory]
    [InlineData("Bouillabaisse", """{"focuses":["fish"]}""", new[] { "fish" })]
    [InlineData("Chicken Pad Thai", """{"focuses":["poultry","seafood"]}""", new[] { "poultry" })]
    public async Task FocusBatchResultHandler_UpdatesPersistedFocusesInfoAndMetadataWithoutInvalidatingEmbedding(
        string name,
        string responseJson,
        string[] expected)
    {
        var recipe = await AddRecipeAsync(name, """{"recipeIngredient":["saffron","fish sauce"]}""", focuses: null);
        await WriteInfoAsync(recipe);

        var builder = new RecipeSearchDocumentBuilder();
        var content = builder.Build(recipe);
        var fingerprint = SearchFingerprintService.ComputeSourceFingerprint(recipe, content);
        await _host.QueryAsync(async db =>
        {
            db.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = recipe.Id,
                DocumentText = content.DocumentText,
                SearchMetadata = content.SearchMetadata,
                IndexStatus = "ready",
                EmbeddingStatus = "ready",
                EmbeddingModel = GeminiOptions.DefaultEmbeddingModelId,
                EmbeddingFingerprint = fingerprint,
                SourceFingerprint = fingerprint,
                EmbeddingJson = DatabaseSeeds.EmbeddingJson(0.5f, 0.25f),
                SchemaVersion = RecipeSearchDocumentBuilder.CurrentSchemaVersion,
                LastIndexedAt = _host.Clock.UtcNow
            });
            return await db.SaveChangesAsync();
        });

        await _host.InScopeAsync(sp => sp.GetRequiredService<RecipeEnrichmentService>()
            .EnrichAsync(new RecipeEnrichmentRequest(recipe.Id, ["focuses"], false), CancellationToken.None));
        await _host.FlushAsync();
        await _host.TickAsync();

        var sent = Assert.Single(_host.Gemini.Sent);
        Assert.False(sent.IncludeImageConfig);
        _host.Gemini.Answer = req => new GeminiBatchResult(req.Key) { Text = responseJson };
        _host.Gemini.Complete();
        await _host.TickAsync();

        var persisted = await _host.QueryAsync(db => db.Recipes.AsNoTracking().SingleAsync(r => r.Id == recipe.Id));
        Assert.NotNull(persisted.Focuses);
        Assert.Equal(expected, persisted.Focuses!);

        var info = await _host.InScopeAsync(sp => sp.GetRequiredService<IRecipeStore>().ReadInfoAsync(recipe.Id, CancellationToken.None));
        Assert.NotNull(info);
        Assert.NotNull(info!.Focuses);
        Assert.Equal(expected, info.Focuses!);

        var doc = await _host.QueryAsync(db => db.RecipeSearchDocuments.AsNoTracking().SingleAsync(d => d.RecipeId == recipe.Id));
        Assert.Equal("ready", doc.EmbeddingStatus);
        Assert.Equal(fingerprint, doc.SourceFingerprint);
        using var meta = JsonDocument.Parse(doc.SearchMetadata);
        Assert.Equal(expected, meta.RootElement.GetProperty("focuses").EnumerateArray().Select(x => x.GetString()!).ToArray());
    }

    private async Task<Recipe> AddRecipeAsync(string name, string ingredientsJson, string[]? focuses)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            RawMetadata = "{\"recipeIngredient\":" + JsonDocument.Parse(ingredientsJson).RootElement.GetProperty("recipeIngredient").GetRawText() + "}",
            IsReady = true,
            Focuses = focuses,
            CreatedAt = _host.Clock.UtcNow,
            UpdatedAt = _host.Clock.UtcNow
        };
        await _host.QueryAsync(async db =>
        {
            db.Recipes.Add(recipe);
            return await db.SaveChangesAsync();
        });
        return recipe;
    }

    private Task WriteInfoAsync(Recipe recipe) =>
        _host.InScopeAsync(sp => sp.GetRequiredService<IRecipeStore>().WriteInfoAsync(new RecipeInfo
        {
            Id = recipe.Id,
            Name = recipe.Name,
            CuisineType = recipe.CuisineType,
            MealTypes = recipe.MealTypes,
            Focuses = recipe.Focuses,
            IsReady = true,
            CreatedAt = recipe.CreatedAt
        }, CancellationToken.None));

    private Task ReconcileAsync() =>
        _host.InScopeAsync(sp => sp.GetRequiredService<SearchReconciliationWorkflow>().ExecuteAsync(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "reconcile_search",
            ProcessorName = "ReconcileRecipeSearch",
            Payload = "{}"
        }, CancellationToken.None));
}
