using System.Net;
using System.Text;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Controllers;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Services.Captures;
using Xunit;

namespace RecipeApi.Tests.Services.Search;

public sealed class AdaptiveAiSearchTests
{
    [Theory]
    [InlineData(AiCapabilityStatus.Unconfigured)]
    [InlineData(AiCapabilityStatus.Paused)]
    public async Task SearchRetrieval_ReturnsLexicalOnlyWithZeroEmbeddingCalls_WhenAiIsNotActive(AiCapabilityStatus status)
    {
        using var db = CreateUnusedDbContext();
        var clock = new SystemClock();
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Adaptive Lentil Soup",
            IsReady = true,
            HeroSource = "none",
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var embeddingProvider = new CountingEmbeddingProvider();
        var capability = new FixedAiCapabilityService(status, status == AiCapabilityStatus.Paused ? AiPausedReason.LimitReached : null);
        var retrieval = new RecipeSearchRetrievalService(
            db,
            embeddingProvider,
            new RecipeLexicalSearchRepository(db, clock),
            null,
            new RecipeSearchRolloutOptions { Semantic = new RecipeSemanticSearchOptions { Enabled = true } },
            new DemoModeOptions(new ConfigurationBuilder().Build()),
            capability)
        {
            LexicalSearchOverride = (_, _, _) => Task.FromResult(new List<RankedRecipe>
            {
                new(recipe, 1.0, [], new Dictionary<string, double>())
            })
        };

        var result = await retrieval.RetrieveAsync(
            db.Recipes.Where(r => r.DeletedAt == null && r.IsReady),
            "lentil",
            "lentil",
            new RecipeSearchFiltersDto(),
            null,
            CancellationToken.None);

        Assert.Equal("lexical-only", result.ResultPath);
        Assert.Null(result.FailureClass);
        Assert.Equal(0, result.SemanticAttemptDurationMs);
        Assert.Equal(0, embeddingProvider.Calls);
        Assert.Contains(result.Candidates, c => c.Recipe.Id == recipe.Id);
    }

    [Theory]
    [InlineData(false, false, "fast", true)]
    [InlineData(false, true, "economy", true)]
    [InlineData(true, true, "fast", true)]
    [InlineData(false, true, "fast", false)]
    public void SearchIndexWorkflow_ShortCircuitsEmbeddings_WhenAiIsNotActiveOrDemoOrEconomy(
        bool demo,
        bool aiActive,
        string executionTier,
        bool expectedShortCircuit)
    {
        Assert.Equal(expectedShortCircuit, SearchIndexWorkflow.ShouldShortCircuitEmbedding(demo, aiActive, executionTier));
    }

    [Theory]
    [InlineData("ready", "failed", false, null)]
    [InlineData("ready", "pending", false, null)]
    [InlineData("ready", "indexing", false, null)]
    [InlineData("ready", "failed", true, "enrichment_paused")]
    [InlineData("ready", "pending", true, "enriching")]
    [InlineData("pending", "pending", false, "indexing")]
    public void CaptureActivityReader_OmitsEnrichmentPausedAndEnriching_WhenAiIsNotActive(
        string indexStatus,
        string embeddingStatus,
        bool aiActive,
        string? expectedStage)
    {
        var stage = CaptureActivityReader.ResolveSearchDocumentStage(indexStatus, embeddingStatus, aiActive);

        Assert.Equal(expectedStage, stage);
    }

    [Fact]
    public async Task GeminiBatchClient_And_AiBatchSubmitter_ShortCircuit_WhenAiIsNotActive()
    {
        using var handler = new CountingHttpHandler();
        var capability = new FixedAiCapabilityService(AiCapabilityStatus.Paused, AiPausedReason.LimitReached);
        var batchClient = new GeminiBatchClient(
            new StubHttpClientFactory(handler),
            Options.Create(new GeminiOptions { ApiKey = "real-key" }),
            new DemoModeOptions(new ConfigurationBuilder().Build()),
            capability);

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            batchClient.CreateEmbeddingJobAsync("gemini-embedding-2", [new("k1", "text")], "job-1", CancellationToken.None));
        Assert.Equal(0, handler.Calls);

        using var db = CreateUnusedDbContext();
        var clock = new SystemClock();
        var submitter = new AiBatchSubmitter(
            db,
            clock,
            batchClient,
            Mock.Of<IRecipeStore>(),
            NullLogger<AiBatchSubmitter>.Instance,
            capability);

        var outcome = await submitter.SubmitAsync(new AiBatchJob { Id = Guid.NewGuid() }, CancellationToken.None);
        Assert.Null(outcome);
    }

    [Fact]
    public async Task SettingsController_AiStatusEndpoints_ReturnAndCheckStatus()
    {
        using var db = CreateUnusedDbContext();
        var clock = new SystemClock();
        using var handler = new CountingHttpHandler
        {
            NextResponse = new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"models":[]}""", Encoding.UTF8, "application/json")
            }
        };
        var scopeFactory = new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>();
        var capability = new AiCapabilityService(
            Options.Create(new GeminiOptions { ApiKey = "real-key" }),
            scopeFactory,
            new StubHttpClientFactory(handler),
            clock,
            NullLogger<AiCapabilityService>.Instance);

        await capability.RecordExceptionAsync(new HttpRequestException("quota exceeded", null, HttpStatusCode.TooManyRequests));

        var settingsService = new SettingsService(clock, db, NullLogger<SettingsService>.Instance);
        var demoMode = new DemoModeOptions(new ConfigurationBuilder().Build());
        var orchestrator = Mock.Of<IWorkflowOrchestrator>();
        var batches = new AiBatchCoordinatorService(
            db,
            clock,
            Mock.Of<IRecipeStore>(),
            demoMode,
            new AiBatchSignal(),
            NullLogger<AiBatchCoordinatorService>.Instance);
        var indexing = new SearchIndexWorkflow(
            clock,
            db,
            batches,
            null,
            NullLogger<SearchIndexWorkflow>.Instance,
            null,
            new RecipeSearchDocumentBuilder(),
            demoMode,
            null,
            Options.Create(new GeminiOptions()),
            capability);
        var reconciliation = new SearchReconciliationWorkflow(
            db,
            orchestrator,
            new RecipeSearchDocumentBuilder(),
            indexing,
            demoMode,
            NullLogger<SearchReconciliationWorkflow>.Instance,
            Options.Create(new GeminiOptions()),
            capability);

        var controller = new SettingsController(settingsService, capability, reconciliation);

        var getResult = Assert.IsType<OkObjectResult>(controller.GetAiStatus());
        Assert.NotNull(getResult.Value);

        var checkResult = Assert.IsType<OkObjectResult>(await controller.CheckAiStatus(CancellationToken.None));
        Assert.NotNull(checkResult.Value);
        Assert.Equal(AiCapabilityStatus.Active, capability.Status);
    }

    private static RecipeDbContext CreateUnusedDbContext() =>
        new(new DbContextOptionsBuilder<RecipeDbContext>()
            .UseNpgsql("Host=localhost;Database=unused")
            .Options);

    private sealed class CountingEmbeddingProvider : IEmbeddingProvider
    {
        public int Calls { get; private set; }

        public Task<float[]> GenerateAsync(string text, CancellationToken ct = default)
        {
            Calls++;
            return Task.FromResult(new float[1536]);
        }
    }

    private sealed class FixedAiCapabilityService(AiCapabilityStatus status, AiPausedReason? pausedReason) : IAiCapabilityService
    {
        public AiCapabilityStatus Status => status;
        public AiPausedReason? PausedReason => pausedReason;
        public DateTimeOffset? CheckedAt => null;
        public bool IsActive => status == AiCapabilityStatus.Active;
        public Task<bool> RecordExceptionAsync(Exception ex, CancellationToken ct = default) => Task.FromResult(false);
        public Task<AiCapabilityStatus> CheckAgainAsync(CancellationToken ct = default) => Task.FromResult(status);
    }

    private sealed class CountingHttpHandler : HttpMessageHandler
    {
        public int Calls { get; private set; }
        public HttpResponseMessage NextResponse { get; set; } = new(HttpStatusCode.OK);

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(NextResponse);
        }
    }

    private sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }
}
