using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;
using RecipeApi.Data;
using RecipeApi.Infrastructure.DependencyInjection;
using RecipeApi.Services.Ai.Batch;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Ai.Batch;

public sealed class AiBatchRegistrationTests
{
    [Fact]
    public async Task ProductionServices_RunThePollerAgainstTheGeminiClient()
    {
        var builder = WebApplication.CreateBuilder();
        builder.Configuration.AddInMemoryCollection([new("DataRoot", Path.GetTempPath()), new("GEMINI_API_KEY", "test-key")]);
        builder.Services.AddHttpClient();
        builder.Services
            .AddRecoveryAndStorageServices()
            .AddRecipeServices(builder.Configuration)
            .AddScheduleAndGroceryServices()
            .AddSearchServices(builder.Configuration)
            .AddWorkflowServices(builder.Configuration)
            .AddAiServices(builder.Configuration);
        builder.Services.AddDbContext<RecipeDbContext>(options => options.UseTestDatabase(nameof(AiBatchRegistrationTests)));
        await using var app = builder.Build();
        await using var scope = app.Services.CreateAsyncScope();

        Assert.IsType<GeminiBatchClient>(scope.ServiceProvider.GetRequiredService<IGeminiBatchClient>());
        Assert.False(await scope.ServiceProvider.GetRequiredService<AiBatchProcessor>().RunOnceAsync(CancellationToken.None));
        Assert.Single(app.Services.GetServices<IHostedService>().OfType<AiBatchPollerHostedService>());
    }
}
