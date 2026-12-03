using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class PdfRecipeReadyTests
{
    [Fact]
    public async Task Ordinary_ready_processor_records_retained_PDF_completion_and_idempotent_retry()
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(
            configurationOverrides: new() { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<RecipeRepository>();
        var storage = scope.ServiceProvider.GetRequiredService<IStorageProvider>();
        var id = Guid.NewGuid();
        db.Recipes.Add(new Recipe { Id = id, AddedBy = factory.DefaultFamilyMemberId, Name = "Lemon chicken", ImageCount = 1 });
        await db.SaveChangesAsync();
        await storage.SaveAsync("recipes", $"{id}/original/source.pdf", "%PDF"u8.ToArray());
        await store.SaveInfoAsync(new RecipeInfo { Id = id, Name = "Lemon chicken", ImageCount = 1 }, default);
        var processor = new RecipeReadyProcessor(db, NullLogger<RecipeReadyProcessor>.Instance, scope.ServiceProvider.GetRequiredService<IScheduleEventPublisher>(), scope.ServiceProvider.GetRequiredService<IClock>(), scope.ServiceProvider.GetRequiredService<IRecipeStore>());
        var task = new WorkflowTask { TaskId = Guid.NewGuid(), Payload = JsonSerializer.Serialize(new { recipeId = id }) };
        await processor.ExecuteAsync(task, CancellationToken.None);
        var info = await store.GetInfoAsync(id, default);
        // Assert via serialized metadata so this test precedes the internal schema addition.
        using var metadata = JsonDocument.Parse(JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        Assert.True(metadata.RootElement.GetProperty("isReady").GetBoolean());
        await processor.ExecuteAsync(task, CancellationToken.None);
        Assert.True((await db.Recipes.SingleAsync(r => r.Id == id)).IsReady);
        Assert.NotNull(await storage.LoadAsync("recipes", $"{id}/original/source.pdf"));
    }

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Categorize_and_ready_persist_classification_and_rotation_to_recipe_info_while_keeping_isReady_pdf_only(bool isPdfCapture)
    {
        await using var factory = await TestWebApplicationFactory.CreateAsync(
            configurationOverrides: new() { ["Tests:LocalRecipeStore"] = "true" });
        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var store = scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        var storage = scope.ServiceProvider.GetRequiredService<IStorageProvider>();
        var clock = scope.ServiceProvider.GetRequiredService<IClock>();
        var publisher = scope.ServiceProvider.GetRequiredService<IScheduleEventPublisher>();

        var id = Guid.NewGuid();
        db.Recipes.Add(new Recipe
        {
            Id = id,
            AddedBy = factory.DefaultFamilyMemberId,
            Name = "Tuscan Bean Soup",
            Description = "Hearty supper soup.",
            Ingredients = """["cannellini beans","kale","garlic"]""",
            ImageCount = 1,
            IsReady = false,
            IsDiscoverable = false,
        });
        await db.SaveChangesAsync();

        if (isPdfCapture)
        {
            await storage.SaveAsync("recipes", $"{id}/original/source.pdf", "%PDF"u8.ToArray());
        }
        await store.WriteInfoAsync(new RecipeInfo { Id = id, Name = "Tuscan Bean Soup", ImageCount = 1 }, CancellationToken.None);

        var chatClient = new Mock<IChatClient>();
        chatClient
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "cuisineType": "Italian",
                  "mealTypes": ["Dinner", "Lunch"],
                  "primaryMealType": "Dinner",
                  "isVegetarian": true
                }
                """)));

        var categorize = ActivatorUtilities.CreateInstance<CategorizeRecipeProcessor>(scope.ServiceProvider, chatClient.Object);
        var ready = new RecipeReadyProcessor(
            db,
            NullLogger<RecipeReadyProcessor>.Instance,
            publisher,
            clock,
            store);

        var payload = JsonSerializer.Serialize(new { recipeId = id });
        await categorize.ExecuteAsync(new WorkflowTask { TaskId = Guid.NewGuid(), Payload = payload }, CancellationToken.None);
        await ready.ExecuteAsync(new WorkflowTask { TaskId = Guid.NewGuid(), Payload = payload }, CancellationToken.None);

        var info = await store.ReadInfoAsync(id, CancellationToken.None);
        Assert.NotNull(info);
        Assert.Equal("Italian", info!.CuisineType);
        Assert.NotNull(info.MealTypes);
        Assert.Equal(["Supper", "Lunch"], info.MealTypes!);
        Assert.True(info.IsVegetarian);
        Assert.True(info.IsDiscoverable);
        Assert.Equal(1, info.RotationVersion);
        Assert.Equal("AI", info.RotationSource);

        using var metadata = JsonDocument.Parse(JsonSerializer.Serialize(info, JsonDefaults.CamelCase));
        Assert.False(metadata.RootElement.TryGetProperty("category", out _));
        if (isPdfCapture)
        {
            Assert.True(metadata.RootElement.TryGetProperty("isReady", out var readyProp) && readyProp.GetBoolean());
        }
        else
        {
            Assert.False(metadata.RootElement.TryGetProperty("isReady", out _));
        }
    }
}
