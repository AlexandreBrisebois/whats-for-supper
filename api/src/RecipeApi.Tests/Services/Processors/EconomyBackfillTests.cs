using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Services.Ai.Batch;
using RecipeApi.Workflow;
using Xunit;

namespace RecipeApi.Tests.Services.Processors;

public sealed class EconomyBackfillTests
{
    public static TheoryData<Type, string, string> Backfills() => new()
    {
        { typeof(BackfillRecipeCategorizationProcessor), "recipe-categorization-backfill", "categorize-recipe" },
        { typeof(BackfillVegetarianClassificationProcessor), "vegetarian-classification-backfill", "classify-recipe-vegetarian" }
    };

    [Theory]
    [MemberData(nameof(Backfills))]
    public async Task Backfill_RunsEveryRecipeAndPageAsEconomyWork(Type processor, string pageWorkflow, string recipeWorkflow)
    {
        await using var host = await CreateAsync(demo: false);

        await RunAsync(host, processor);

        Assert.Equal(Enumerable.Repeat(CapturePace.Economy, 25), Tiers(host, recipeWorkflow));
        Assert.Equal([CapturePace.Economy], Tiers(host, pageWorkflow));
    }

    [Theory]
    [MemberData(nameof(Backfills))]
    public async Task Backfill_QueuesNothingInDemoMode(Type processor, string pageWorkflow, string recipeWorkflow)
    {
        await using var host = await CreateAsync(demo: true);

        var metrics = JsonSerializer.SerializeToElement(await RunAsync(host, processor));

        Assert.Equal(0, metrics.GetProperty("Queued").GetInt32());
        Assert.Equal(JsonValueKind.Null, metrics.GetProperty("NextCursor").ValueKind);
        Assert.Empty(Tiers(host, recipeWorkflow));
        Assert.Empty(Tiers(host, pageWorkflow));
    }

    private static async Task<AiBatchTestHost> CreateAsync(bool demo)
    {
        var host = await AiBatchTestHost.CreateAsync(services => services.RemoveAll<IWorkflowProcessor>(), demo);
        await host.QueryAsync(db =>
        {
            for (var recipe = 0; recipe < 26; recipe++)
                db.Recipes.Add(new Recipe { Id = Guid.NewGuid(), Name = $"Recipe {recipe}", IsReady = true });
            return db.SaveChangesAsync();
        });
        return host;
    }

    private static Task<object?> RunAsync(AiBatchTestHost host, Type processor) => host.InScopeAsync(services =>
        ((IWorkflowProcessor)ActivatorUtilities.CreateInstance(services, processor)).ExecuteAsync(new WorkflowTask { Payload = "{}" }, CancellationToken.None));

    private static IEnumerable<string> Tiers(AiBatchTestHost host, string workflowId) => host.App.WorkflowOrchestratorMock.Invocations
        .Where(x => x.Method.Name == nameof(IWorkflowOrchestrator.TriggerAsync) && workflowId.Equals(x.Arguments[0]))
        .Select(x => ((Dictionary<string, string>)x.Arguments[1]!).GetValueOrDefault("executionTier", "none"));
}
