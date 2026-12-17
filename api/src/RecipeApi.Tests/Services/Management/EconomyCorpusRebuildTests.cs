using System.Net;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow;
using SkiaSharp;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Management;

public sealed class EconomyCorpusRebuildTests : IAsyncLifetime
{
    private const string RecipeJson = """
        {
          "@context": "https://schema.org/",
          "@type": "Recipe",
          "inLanguage": "en",
          "name": "Smoky chili",
          "recipeYield": "4 servings",
          "recipeIngredient": ["200 g beans"],
          "supply": [{ "@type": "HowToSupply", "identifier": "supply-1", "name": "beans" }],
          "tool": [],
          "recipeInstructions": [
            {
              "@type": "HowToSection",
              "identifier": "section-1",
              "name": "Cook",
              "itemListElement": [
                {
                  "@type": "HowToStep",
                  "identifier": "step-1",
                  "position": 1,
                  "text": "Simmer the beans.",
                  "itemListElement": [{ "@type": "HowToDirection", "identifier": "direction-1", "text": "Simmer the beans." }]
                }
              ]
            }
          ]
        }
        """;

    private static readonly byte[] CurrentHero = Picture(SKColors.Blue);
    private static readonly byte[] LiveHero = Picture(SKColors.Purple);

    private readonly DemoAiBoundaryTests.SyntheticHandler _liveImages = AnswerWith(LiveHero);
    private readonly List<string> _textSteps = [];
    private AiBatchTestHost _host = null!;
    private WorkflowWorker _worker = null!;

    public async Task InitializeAsync()
    {
        _host = await AiBatchTestHost.CreateAsync(services =>
        {
            services.AddSingleton<IRecipeStore, LocalRecipeStore>();
            services.Configure<GeminiOptions>(x => x.ApiKey = "test-key");
            services.AddSingleton<IHttpClientFactory>(new DemoAiBoundaryTests.ClientFactory(_liveImages));
            services.AddSingleton<IChatClient>(new StubChatClient(null, throwOnCall: true));
            services.AddScoped(_ => BundledWorkflows());
            services.AddScoped<IWorkflowOrchestrator, WorkflowOrchestrator>();
            services.RemoveAll<IWorkflowProcessor>();
            services.AddScoped<IWorkflowProcessor, CorpusRebuildCoordinatorProcessor>();
            services.AddScoped<IWorkflowProcessor, RecipeHeroAgent>();
            foreach (var step in new[] { "ConvertPdf", "ExtractRecipe", "SynthesizeRecipe", "SyncRecipe", "CategorizeIngredients",
                "CategorizeRecipe", "ClassifyRecipeVegetarian", "RecipeReady", "QueueRecipeSearchIndex" })
                services.AddSingleton<IWorkflowProcessor>(new DelegatingProcessor(step)
                {
                    Handler = _ =>
                    {
                        lock (_textSteps) _textSteps.Add(step);
                        return Task.FromResult<object?>(null);
                    }
                });
        });
        _worker = ActivatorUtilities.CreateInstance<WorkflowWorker>(_host.App.Services);
    }

    public async Task DisposeAsync()
    {
        _worker.Dispose();
        await _host.DisposeAsync();
    }

    [Theory]
    [InlineData("""{"mode":"upgrade"}""", CapturePace.Economy)]
    [InlineData("""{"mode":"rebuild"}""", CapturePace.Economy)]
    [InlineData("""{"mode":"rebuild","executionTier":"economy"}""", CapturePace.Economy)]
    [InlineData("""{"mode":"upgrade","executionTier":"live"}""", CapturePace.Fast)]
    [InlineData("""{"mode":"rebuild","executionTier":"live"}""", CapturePace.Fast)]
    public async Task Rebuild_CarriesItsTierToEveryPageAndRecipe(string request, string tier)
    {
        for (var recipe = 0; recipe < 3; recipe++) await AddRecipeAsync(json: null);
        var body = JsonNode.Parse(request)!.AsObject();
        body["batchSize"] = 2;

        await RebuildAsync(body);

        Assert.Equal([tier, tier], await TiersAsync("recipe-corpus-rebuild"));
        Assert.Equal([tier, tier, tier], await TiersAsync("recipe-rebuild"));
    }

    [Theory]
    [InlineData("\"fast\"")]
    [InlineData("\"flex\"")]
    [InlineData("\"\"")]
    public async Task UnknownTier_IsRejected(string tier)
    {
        using var client = _host.App.CreateAuthenticatedClient();

        var response = await client.PostAsJsonAsync("/api/management/recipes/rebuild", JsonNode.Parse($$"""{"mode":"rebuild","executionTier":{{tier}}}"""));

        Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        Assert.Empty(await TiersAsync("recipe-corpus-rebuild"));
    }

    [Fact]
    public async Task LiveRebuildWithANewHero_PlatesItNowAndQueuesNothing()
    {
        var recipeId = await AddRecipeAsync(hero: CurrentHero);

        await RebuildAsync(JsonNode.Parse("""{"mode":"rebuild","force":true,"regenerateHero":true,"executionTier":"live"}""")!);

        Agents.TestHeroPictures.AssertSavedHero(await HeroAsync(recipeId), 64, 64, SKColors.Purple);
        Assert.Equal(1, _liveImages.Sends);
        Assert.Empty(await _host.JobsAsync());
        Assert.Equal(TaskStatus.Completed, await HeroStatusAsync());
    }

    [Fact]
    public async Task DefaultRebuildWithANewHero_QueuesItAndKeepsTheCurrentOne()
    {
        var recipeId = await AddRecipeAsync(hero: CurrentHero);

        await RebuildAsync(JsonNode.Parse("""{"mode":"rebuild","force":true,"regenerateHero":true}""")!);

        Assert.Equal(CurrentHero, await HeroAsync(recipeId));
        Assert.Equal(0, _liveImages.Sends);
        Assert.Equal(1, Assert.Single(await _host.JobsAsync()).ItemCount);
        Assert.Equal(TaskStatus.WaitingForBatch, await HeroStatusAsync());
    }

    [Fact]
    public async Task RebuildOfACurrentRecipe_NeedsNoAi()
    {
        var recipeId = await AddRecipeAsync();
        var outdated = await AddRecipeAsync(json: null);

        await RebuildAsync(JsonNode.Parse("""{"mode":"rebuild"}""")!);

        Assert.Equal(3, (await _host.QueryAsync(db => db.Recipes.AsNoTracking().SingleAsync(x => x.Id == recipeId))).ContentSchemaVersion);
        var rebuilt = Assert.Single(await ParametersAsync("recipe-rebuild"));
        Assert.Equal((outdated.ToString(), CapturePace.Economy), (rebuilt["recipeId"], rebuilt["executionTier"]));
        Assert.Single(_textSteps, "ExtractRecipe");
    }

    private async Task RebuildAsync(JsonNode request)
    {
        using var client = _host.App.CreateAuthenticatedClient();
        var response = await client.PostAsJsonAsync("/api/management/recipes/rebuild", request);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        while (await _worker.ProcessPendingTasksAsync(CancellationToken.None) > 0) { }
    }

    private async Task<Guid> AddRecipeAsync(string? json = RecipeJson, byte[]? hero = null)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Smoky chili",
            ImageCount = 1,
            IsReady = true,
            ContentSchemaVersion = 2,
            AddedBy = _host.App.DefaultFamilyMemberId,
            CreatedAt = AiBatchTestHost.Start,
            UpdatedAt = AiBatchTestHost.Start
        };
        await _host.QueryAsync(db =>
        {
            db.Recipes.Add(recipe);
            return db.SaveChangesAsync();
        });
        var store = _host.App.Services.GetRequiredService<IRecipeStore>();
        await store.SaveOriginalImageAsync(recipe.Id, 0, "image/jpeg", new MemoryStream(CurrentHero));
        await store.WriteInfoAsync(new RecipeInfo { Id = recipe.Id, Name = "Smoky chili", ImageCount = 1, FinishedDishImageIndex = 0 });
        if (json is not null) await store.WriteRecipeJsonAsync(recipe.Id, json);
        if (hero is not null) await store.SaveHeroImageAsync(recipe.Id, new MemoryStream(hero));
        return recipe.Id;
    }

    private async Task<string[]> TiersAsync(string workflowId) =>
        [.. (await ParametersAsync(workflowId)).Select(x => x.GetValueOrDefault("executionTier", "none"))];

    private Task<List<Dictionary<string, string>>> ParametersAsync(string workflowId) => _host.QueryAsync(async db =>
        (await db.WorkflowInstances.AsNoTracking().Where(x => x.WorkflowId == workflowId).Select(x => x.Parameters!).ToListAsync())
            .ConvertAll(x => JsonSerializer.Deserialize<Dictionary<string, string>>(x)!));

    private Task<TaskStatus> HeroStatusAsync() =>
        _host.QueryAsync(db => db.WorkflowTasks.Where(x => x.ProcessorName == "GenerateHero").Select(x => x.Status).SingleAsync());

    private async Task<byte[]> HeroAsync(Guid recipeId)
    {
        var hero = (await _host.App.Services.GetRequiredService<IRecipeStore>().ReadHeroImageAsync(recipeId))!.Value;
        await using var source = hero.Stream;
        using var copy = new MemoryStream();
        await source.CopyToAsync(copy);
        return copy.ToArray();
    }

    private static WorkflowRepository BundledWorkflows()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (!Directory.Exists(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows")))
            root = root.Parent ?? throw new DirectoryNotFoundException("The bundled workflows were not found above the test output.");
        var storage = new InMemoryStorageProvider();
        foreach (var name in new[] { "recipe-corpus-rebuild.yaml", "recipe-rebuild.yaml" })
            storage.SaveAsync("workflows", name, File.ReadAllText(Path.Combine(root.FullName, "src", "RecipeApi", "Workflows", name))).GetAwaiter().GetResult();
        return new(storage);
    }

    private static DemoAiBoundaryTests.SyntheticHandler AnswerWith(byte[] hero) => new(JsonSerializer.Serialize(new
    {
        candidates = new[] { new { content = new { parts = new[] { new { inlineData = new { mimeType = "image/jpeg", data = Convert.ToBase64String(hero) } } } } } }
    }));

    private static byte[] Picture(SKColor color)
    {
        using var bitmap = new SKBitmap(64, 64);
        bitmap.Erase(color);
        using var image = SKImage.FromBitmap(bitmap);
        using var encoded = image.Encode(SKEncodedImageFormat.Jpeg, 90);
        return encoded.ToArray();
    }
}
