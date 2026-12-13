using System.Net;
using System.Text.Json;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Microsoft.Extensions.Configuration;
using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Processors;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class GotoSynthesisIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client = _factory.CreateClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        _client.Dispose();
        await _factory.DisposeAsync();
    }


    [Fact]
    public async Task Describe_TriggersGotoSynthesisWorkflow()
    {
        using var request = new HttpRequestMessage(HttpMethod.Post, "/api/recipes/describe")
        {
            Content = JsonContent.Create(new { name = "Our family spaghetti", description = "Homemade tomato sauce with meatballs" })
        };
        request.Headers.Add("X-Family-Member-Id", _factory.DefaultFamilyMemberId.ToString());
        var response = await _client.SendAsync(request);

        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        var id = body.GetProperty("data").GetProperty("id").GetString();
        Assert.True(Guid.TryParse(id, out _));

        var recipeId = Guid.Parse(id!);
        var recipe = await _db.Recipes.FindAsync(recipeId);
        Assert.NotNull(recipe);
        Assert.Equal(0, recipe.ImageCount);
        Assert.Equal("Our family spaghetti", recipe.Name);
    }


    [Fact]
    public async Task RecipeReady_PhotoUploadRecipe_DoesNotChangeImageCount()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti",
            ImageCount = 3,
            IsDiscoverable = false,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, new Mock<IScheduleEventPublisher>().Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        var recipe = await _db.Recipes.FindAsync(recipeId);
        Assert.Equal(3, recipe!.ImageCount);
    }

    [Fact]
    public async Task RecipeReady_DoesNotBumpImageCount_ForSynthesizedRecipe()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Test Synthesized",
            ImageCount = 0,
            IsSynthesized = true,
            IsDiscoverable = false,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, new Mock<IScheduleEventPublisher>().Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        var recipe = await _db.Recipes.FindAsync(recipeId);
        Assert.Equal(0, recipe!.ImageCount);
        Assert.True(recipe.IsSynthesized);

        var statusResponse = await _client.GetAsync($"/api/recipes/{recipeId}/status");
        Assert.Equal(System.Net.HttpStatusCode.OK, statusResponse.StatusCode);
        var statusBody = await statusResponse.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("ready", statusBody.GetProperty("data").GetProperty("status").GetString());
    }

    [Fact]
    public async Task RecipeReady_DoesNotTouchFamilySettings()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti",
            ImageCount = 0,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });

        var settingValue = JsonDocument.Parse(
            $$$"""{"description":"Spaghetti","recipeId":"{{{recipeId}}}","status":"pending"}"""
        ).RootElement;
        _db.FamilySettings.Add(new FamilySetting
        {
            Key = "family_goto",
            Value = settingValue,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        await _db.SaveChangesAsync();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, new Mock<IScheduleEventPublisher>().Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        var setting = _db.FamilySettings.First(s => s.Key == "family_goto");
        Assert.Equal("pending", setting.Value.GetProperty("status").GetString());
    }

    [Fact]
    public async Task RecipeReady_AlreadyComplete_IsNoOp()
    {
        var recipeId = Guid.NewGuid();
        var originalUpdatedAt = DatabaseSeeds.Now().AddMinutes(-5);
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Complete Recipe",
            ImageCount = 5,
            IsDiscoverable = true,
            IsReady = true,
            CreatedAt = originalUpdatedAt,
            UpdatedAt = originalUpdatedAt
        });
        await _db.SaveChangesAsync();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, new Mock<IScheduleEventPublisher>().Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        var recipe = await _db.Recipes.FindAsync(recipeId);
        Assert.Equal(5, recipe!.ImageCount);
        Assert.Equal(originalUpdatedAt, recipe.UpdatedAt);
    }

    [Theory]
    [InlineData("Garlic Bread Side", "Perfect accompaniment for pasta", "Appetizer", true)]
    [InlineData("Homemade Pesto", "Fresh basil condiment", null, true)]
    [InlineData("Pestology research notes", "This is not a main course", "Dinner", false)]
    [InlineData("Chicken with Pesto", "Grilled chicken breast with pesto sauce", "Dinner", false)]
    [InlineData("Salmon and Salsa", "Fresh salmon filet served with mango salsa", "Dinner", false)]
    [InlineData("Pork with apple gravy", "Juicy pork chop with apple gravy", "Dinner", false)]
    [InlineData("Beef steak dip", "Steak with cheese dip", "Dinner", false)]
    public async Task CategorizeRecipe_SidesHeuristic_WorksAsExpected(string name, string description, string? llmPrimaryMealType, bool expectedSides)
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = name,
            Description = description,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        var chatClientMock = new Mock<IChatClient>();
        var mealTypesJson = llmPrimaryMealType is null ? "[]" : $"[\"{llmPrimaryMealType}\"]";
        var primaryJson = llmPrimaryMealType is null ? "null" : $"\"{llmPrimaryMealType}\"";
        var chatResponseText = $$"""
        {
          "cuisineType": "Canadian",
          "mealTypes": {{mealTypesJson}},
          "primaryMealType": {{primaryJson}}
        }
        """;
        chatClientMock
            .Setup(c => c.GetResponseAsync(
                It.IsAny<IEnumerable<ChatMessage>>(),
                It.IsAny<ChatOptions?>(),
                It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, chatResponseText)));

        var processor = new CategorizeRecipeProcessor(
            new RecipeApi.Services.SystemClock(), _db,
            chatClientMock.Object,
            NullLogger<CategorizeRecipeProcessor>.Instance,
            new VegetarianClassificationPolicy(Microsoft.Extensions.Options.Options.Create(new VegetarianClassificationOptions())),
            new DemoModeOptions(new ConfigurationBuilder().Build()),
            Mock.Of<IRecipeStore>(),
            Mock.Of<IScheduleEventPublisher>()
        );

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            Payload = JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
        };

        await processor.ExecuteAsync(task, CancellationToken.None);

        var updatedRecipe = await _db.Recipes.FindAsync(recipeId);
        Assert.NotNull(updatedRecipe);

        if (expectedSides)
        {
            Assert.NotNull(updatedRecipe.MealTypes);
            Assert.Contains("Sides", updatedRecipe.MealTypes);
        }
        else
        {
            Assert.NotNull(updatedRecipe.MealTypes);
            Assert.Contains("Supper", updatedRecipe.MealTypes);
            Assert.DoesNotContain("Sides", updatedRecipe.MealTypes);
        }
    }
}
