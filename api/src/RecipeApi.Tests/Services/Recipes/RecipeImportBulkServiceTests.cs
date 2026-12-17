using System.Net;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Services.Ai.Batch;
using Xunit;

namespace RecipeApi.Tests.Services.Recipes;

public sealed class RecipeImportBulkServiceTests
{
    [Fact]
    public async Task BulkImport_ReadsEveryUnnamedRecipeAsEconomyWork()
    {
        await using var host = await AiBatchTestHost.CreateAsync();
        var waiting = await AddRecipesAsync(host);
        using var client = host.App.CreateAuthenticatedClient();

        var response = await client.PostAsync("/api/recipes/imports/bulk", null);

        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        Assert.Equal(waiting.Select(x => (x.ToString(), CapturePace.Economy)).Order(),
            Imports(host).Select(x => (x["recipeId"], x.GetValueOrDefault("executionTier", "none"))).Order());
    }

    [Fact]
    public async Task BulkImport_QueuesNothingInDemoMode()
    {
        await using var host = await AiBatchTestHost.CreateAsync(demo: true);
        await AddRecipesAsync(host);
        using var client = host.App.CreateAuthenticatedClient();

        var response = await client.PostAsync("/api/recipes/imports/bulk", null);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        Assert.Empty(Imports(host));
    }

    private static async Task<Guid[]> AddRecipesAsync(AiBatchTestHost host)
    {
        Guid[] waiting = [Guid.NewGuid(), Guid.NewGuid()];
        await host.QueryAsync(db =>
        {
            db.Recipes.AddRange(waiting.Select(id => new Recipe { Id = id, ImageCount = 1 }));
            db.Recipes.Add(new Recipe { Id = Guid.NewGuid(), Name = "Smoky chili", ImageCount = 1 });
            return db.SaveChangesAsync();
        });
        return waiting;
    }

    private static IEnumerable<Dictionary<string, string>> Imports(AiBatchTestHost host) => host.App.WorkflowOrchestratorMock.Invocations
        .Where(x => x.Method.Name == nameof(IWorkflowOrchestrator.TriggerAsync) && "recipe-import".Equals(x.Arguments[0]))
        .Select(x => (Dictionary<string, string>)x.Arguments[1]!);
}
