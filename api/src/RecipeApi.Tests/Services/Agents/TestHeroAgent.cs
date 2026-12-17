using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Tests.Services.Agents;

internal static class TestHeroAgent
{
    public static RecipeHeroAgent Create(RecipeDbContext db, IRecipeStore store, IConfiguration configuration, HttpMessageHandler? handler = null) =>
        new(store, db,
            new AiBatchCoordinatorService(db, new SystemClock(), store, new DemoModeOptions(configuration), new AiBatchSignal(),
                NullLogger<AiBatchCoordinatorService>.Instance),
            new ImageService(store, NullLogger<ImageService>.Instance),
            configuration, NullLogger<RecipeHeroAgent>.Instance,
            handler is null ? null : new DemoAiBoundaryTests.ClientFactory(handler));
}
