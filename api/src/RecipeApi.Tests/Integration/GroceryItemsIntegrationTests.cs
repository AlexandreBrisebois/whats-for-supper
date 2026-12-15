using System.Net;
using System.Text.Json;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class GroceryItemsIntegrationTests : IAsyncLifetime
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


    private static readonly JsonSerializerOptions CanonicalJson = new(JsonSerializerDefaults.Web);

    private static string BuildStructuredContentFromSupplyJson(string supplyJson)
    {
        using var document = JsonDocument.Parse(supplyJson);
        var lines = new List<RecipeIngredientLineDto>();
        if (document.RootElement.TryGetProperty("supply", out var supplyArray) && supplyArray.ValueKind == JsonValueKind.Array)
        {
            foreach (var element in supplyArray.EnumerateArray())
            {
                var itemName = element.GetProperty("name").GetString()!;
                var amountText = element.TryGetProperty("quantity", out var qty) && qty.ValueKind == JsonValueKind.Number
                    ? qty.GetRawText()
                    : null;
                var unitText = element.TryGetProperty("unitText", out var unit) && unit.ValueKind == JsonValueKind.String
                    ? unit.GetString()
                    : null;
                lines.Add(new RecipeIngredientLineDto
                {
                    Id = Guid.NewGuid(),
                    Description = itemName,
                    Amount = amountText is null ? null : QuantityMath.Parse(amountText),
                    AmountText = amountText,
                    Unit = string.IsNullOrWhiteSpace(unitText) ? null : new(unitText, null),
                    Scaling = "proportional",
                    Package = null,
                    Shopping = new(itemName, null, null),
                    Provenance = new("human", "source", [])
                });
            }
        }
        return JsonSerializer.Serialize(new StructuredRecipeContent(
            2, Guid.NewGuid().ToString("N"), "source", null, lines, []), CanonicalJson);
    }

    private async Task<Guid> CreateRecipeWithSupplyAsync(
        string name,
        string supplyJson)
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = name,
            ImageCount = 1,
            RawMetadata = supplyJson,
            StructuredContent = BuildStructuredContentFromSupplyJson(supplyJson),
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow,
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();
        return recipe.Id;
    }

    private async Task<JsonElement> GetScheduleAsync(int weekOffset = 0)
    {
        var response = await _client.GetAsync($"/api/schedule?weekOffset={weekOffset}");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        var body = await response.Content.ReadFromJsonAsync<JsonElement>();
        return body.GetProperty("data");
    }

    private static string GetMondayDateString(int weekOffset = 0)
    {
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday + weekOffset * 7);
        return monday.ToString("yyyy-MM-dd");
    }

    [Fact]
    public async Task MoveRecipe_ToNextWeek_PopulatesTargetWeekGroceryItems()
    {
        var supplyJson = """
            {
              "supply": [
                { "name": "rice", "quantity": 2, "unitText": "cups" },
                { "name": "lime", "quantity": 1, "unitText": "piece" }
              ]
            }
            """;
        var recipeId = await CreateRecipeWithSupplyAsync("Rice Bowl", supplyJson);

        var assignResponse = await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId,
        });
        Assert.Equal(HttpStatusCode.OK, assignResponse.StatusCode);

        var moveResponse = await _client.PostAsJsonAsync("/api/schedule/move", new
        {
            weekOffset = 0,
            fromIndex = 0,
            recipeId,
            targetWeekOffset = 1,
            intent = "defer",
        });
        Assert.Equal(HttpStatusCode.OK, moveResponse.StatusCode);

        var nextWeekSchedule = await GetScheduleAsync(1);
        var nextWeekGroceryItems = nextWeekSchedule.GetProperty("groceryItems");
        Assert.Equal(JsonValueKind.Array, nextWeekGroceryItems.ValueKind);
        Assert.True(nextWeekGroceryItems.GetArrayLength() > 0,
            "groceryItems must be non-empty for the target week after moving a recipe there");

        var nextWeekNames = nextWeekGroceryItems.EnumerateArray()
            .Select(item => item.GetProperty("displayName").GetString())
            .ToList();

        Assert.Contains("rice", nextWeekNames);
        Assert.Contains("lime", nextWeekNames);

        var currentWeekSchedule = await GetScheduleAsync(0);
        var currentWeekGroceryItems = currentWeekSchedule.GetProperty("groceryItems");
        if (currentWeekGroceryItems.ValueKind == JsonValueKind.Array)
        {
            var currentWeekNames = currentWeekGroceryItems.EnumerateArray()
                .Select(item => item.GetProperty("displayName").GetString())
                .ToList();

            Assert.DoesNotContain("rice", currentWeekNames);
            Assert.DoesNotContain("lime", currentWeekNames);
        }
        else
        {
            Assert.Equal(JsonValueKind.Null, currentWeekGroceryItems.ValueKind);
        }
    }


    [Fact]
    public async Task AssignRecipe_ThenGetSchedule_ReturnsNonEmptyGroceryItems()
    {
        var supplyJson = """
            {
              "supply": [
                { "name": "chicken breast", "quantity": 2, "unitText": "pieces" },
                { "name": "tomato", "quantity": 3, "unitText": "pieces" }
              ]
            }
            """;
        var recipeId = await CreateRecipeWithSupplyAsync("Chicken Tomato", supplyJson);

        var assignResponse = await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipeId,
        });
        Assert.Equal(HttpStatusCode.OK, assignResponse.StatusCode);

        var schedule = await GetScheduleAsync(0);

        Assert.True(schedule.TryGetProperty("groceryItems", out var groceryItems),
            "ScheduleDays response must contain a 'groceryItems' property");
        Assert.Equal(JsonValueKind.Array, groceryItems.ValueKind);
        Assert.True(groceryItems.GetArrayLength() > 0,
            "groceryItems must be non-empty after assigning a recipe with supply[]");
    }

    [Fact]
    public async Task AssignRecipe_ThenGetSchedule_GroceryItemsContainExpectedIngredients()
    {
        var supplyJson = """
            {
              "supply": [
                { "name": "chicken breast", "quantity": 2, "unitText": "pieces" },
                { "name": "tomato", "quantity": 3, "unitText": "pieces" }
              ]
            }
            """;
        var recipeId = await CreateRecipeWithSupplyAsync("Chicken Tomato Dish", supplyJson);

        await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipeId,
        });
        var schedule = await GetScheduleAsync(0);

        var groceryItems = schedule.GetProperty("groceryItems");
        var displayNames = groceryItems.EnumerateArray()
            .Select(item => item.GetProperty("displayName").GetString())
            .ToList();

        Assert.Contains("chicken breast", displayNames);
        Assert.Contains("tomato", displayNames);
    }

    [Fact]
    public async Task AssignRecipe_ThenGetSchedule_GroceryItemsHaveRequiredFields()
    {
        var supplyJson = """
            {
              "supply": [
                { "name": "salmon fillet", "quantity": 1, "unitText": "piece" }
              ]
            }
            """;
        var recipeId = await CreateRecipeWithSupplyAsync("Salmon Dish", supplyJson);

        await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipeId,
        });
        var schedule = await GetScheduleAsync(0);

        var groceryItems = schedule.GetProperty("groceryItems");
        Assert.True(groceryItems.GetArrayLength() > 0);

        var item = groceryItems.EnumerateArray().First();
        Assert.True(item.TryGetProperty("displayName", out _), "item must have displayName");
        Assert.True(item.TryGetProperty("normalizedKey", out _), "item must have normalizedKey");
        Assert.True(item.TryGetProperty("section", out _), "item must have section");
        Assert.True(item.TryGetProperty("recipeIds", out var recipeIds), "item must have recipeIds");
        Assert.Equal(JsonValueKind.Array, recipeIds.ValueKind);
        Assert.Contains(recipeId.ToString(), recipeIds.EnumerateArray().Select(r => r.GetString()));
    }

    [Fact]
    public async Task AssignRecipe_WithNoSupply_ThenGetSchedule_ReturnsEmptyGroceryItems()
    {
        var recipe = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "No Supply Recipe",
            ImageCount = 1,
            RawMetadata = null,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow,
        };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipe.Id,
        });
        var schedule = await GetScheduleAsync(0);

        Assert.True(schedule.TryGetProperty("groceryItems", out var groceryItems));
        if (groceryItems.ValueKind == JsonValueKind.Array)
        {
            Assert.Equal(0, groceryItems.GetArrayLength());
        }
        else
        {
            Assert.Equal(JsonValueKind.Null, groceryItems.ValueKind);
        }
    }


    [Fact]
    public async Task AssignThenRemoveRecipe_GroceryItemsBecomesEmpty()
    {
        var supplyJson = """
            {
              "supply": [
                { "name": "beef", "quantity": 500, "unitText": "g" },
                { "name": "onion", "quantity": 2, "unitText": "pieces" }
              ]
            }
            """;
        var recipeId = await CreateRecipeWithSupplyAsync("Beef Stew", supplyJson);

        var assignResponse = await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipeId,
        });
        Assert.Equal(HttpStatusCode.OK, assignResponse.StatusCode);

        var scheduleAfterAssign = await GetScheduleAsync(0);
        var groceryItemsAfterAssign = scheduleAfterAssign.GetProperty("groceryItems");
        Assert.Equal(JsonValueKind.Array, groceryItemsAfterAssign.ValueKind);
        Assert.True(groceryItemsAfterAssign.GetArrayLength() > 0,
            "groceryItems must be non-empty after assigning a recipe with supply[]");

        var mondayDate = GetMondayDateString(0);
        var removeResponse = await _client.DeleteAsync($"/api/schedule/day/{mondayDate}/remove");
        Assert.Equal(HttpStatusCode.NoContent, removeResponse.StatusCode);

        var scheduleAfterRemove = await GetScheduleAsync(0);
        var groceryItemsAfterRemove = scheduleAfterRemove.GetProperty("groceryItems");

        if (groceryItemsAfterRemove.ValueKind == JsonValueKind.Array)
        {
            Assert.Equal(0, groceryItemsAfterRemove.GetArrayLength());
        }
        else
        {
            Assert.Equal(JsonValueKind.Null, groceryItemsAfterRemove.ValueKind);
        }
    }

    [Fact]
    public async Task AssignTwoRecipes_RemoveOne_GroceryItemsRetainsRemainingRecipeItems()
    {
        var supplyJson1 = """
            {
              "supply": [
                { "name": "pasta", "quantity": 200, "unitText": "g" }
              ]
            }
            """;
        var supplyJson2 = """
            {
              "supply": [
                { "name": "salmon fillet", "quantity": 2, "unitText": "pieces" }
              ]
            }
            """;
        var recipeId1 = await CreateRecipeWithSupplyAsync("Pasta Dish", supplyJson1);
        var recipeId2 = await CreateRecipeWithSupplyAsync("Salmon Dish", supplyJson2);

        await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 0,
            recipeId = recipeId1,
        });
        await _client.PostAsJsonAsync("/api/schedule/assign", new
        {
            weekOffset = 0,
            dayIndex = 1,
            recipeId = recipeId2,
        });

        var scheduleAfterBoth = await GetScheduleAsync(0);
        var itemsAfterBoth = scheduleAfterBoth.GetProperty("groceryItems");
        Assert.Equal(JsonValueKind.Array, itemsAfterBoth.ValueKind);
        Assert.Equal(2, itemsAfterBoth.GetArrayLength());

        var mondayDate = GetMondayDateString(0);
        var removeResponse = await _client.DeleteAsync($"/api/schedule/day/{mondayDate}/remove");
        Assert.Equal(HttpStatusCode.NoContent, removeResponse.StatusCode);

        var scheduleAfterRemove = await GetScheduleAsync(0);
        var itemsAfterRemove = scheduleAfterRemove.GetProperty("groceryItems");
        Assert.Equal(JsonValueKind.Array, itemsAfterRemove.ValueKind);
        Assert.Equal(1, itemsAfterRemove.GetArrayLength());

        var remainingItem = itemsAfterRemove.EnumerateArray().First();
        Assert.Equal("salmon fillet", remainingItem.GetProperty("displayName").GetString());
    }
}
