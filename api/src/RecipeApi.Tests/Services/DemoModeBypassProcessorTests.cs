using Microsoft.Extensions.Configuration;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using Xunit;

namespace RecipeApi.Tests.Services;

public class DemoModeBypassProcessorTests
{
    [Fact]
    public async Task ExecuteAsync_WhenDemoModeEnabled_ThrowsDemoAiUnavailableException()
    {
        var processor = new DemoModeBypassProcessor(
            "ExtractRecipe",
            new DemoModeOptions(new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?> { ["DEMO_MODE"] = "true" })
                .Build()));

        await Assert.ThrowsAsync<DemoAiUnavailableException>(() =>
            processor.ExecuteAsync(new WorkflowTask { ProcessorName = "ExtractRecipe" }, CancellationToken.None));

        Assert.Equal("ExtractRecipe", processor.ProcessorName);
    }

    [Fact]
    public async Task ExecuteAsync_WhenDemoModeDisabled_ThrowsInvalidOperationException()
    {
        var processor = new DemoModeBypassProcessor(
            "ExtractRecipe",
            new DemoModeOptions(new ConfigurationBuilder()
                .AddInMemoryCollection(new Dictionary<string, string?> { ["DEMO_MODE"] = "false" })
                .Build()));

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            processor.ExecuteAsync(new WorkflowTask { ProcessorName = "ExtractRecipe" }, CancellationToken.None));

        Assert.Contains("ExtractRecipe", ex.Message, StringComparison.Ordinal);
    }
}
