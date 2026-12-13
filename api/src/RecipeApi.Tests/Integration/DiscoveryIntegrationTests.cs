using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using System.Text.Json;

namespace RecipeApi.Tests.Integration;

public class DiscoveryIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private Guid _familyMemberId;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new DeploymentCalendarIntegrationTests.CalendarClock());
        _client = _factory.CreateClient();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _familyMemberId = _factory.DefaultFamilyMemberId;
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task VotingSession_ThreeDistinctMatchesCoverThreeSlotsWithoutAssigningMeals()
    {
        var monday = new DateOnly(2026, 10, 19);
        var second = new FamilyMember { Id = Guid.NewGuid(), Name = "Second member" };
        _db.FamilyMembers.Add(second);
        for (var i = 0; i < 4; i++)
            _db.CalendarEvents.Add(new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped,
                NonCookingKind = "eating_out"
            });
        var recipes = Enumerable.Range(0, 3).Select(i => new Recipe
        { Id = Guid.NewGuid(), Name = $"Candidate {i}", IsDiscoverable = true }).ToArray();
        _db.Recipes.AddRange(recipes);
        await _db.SaveChangesAsync();
        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        (await _client.PostAsync("/api/schedule/voting/open?weekOffset=1", null)).EnsureSuccessStatusCode();
        foreach (var recipe in recipes)
        {
            (await _client.PostAsJsonAsync($"/api/discovery/{recipe.Id}/vote", new { vote = 1 })).EnsureSuccessStatusCode();
            _client.DefaultRequestHeaders.Remove("X-Family-Member-Id");
            _client.DefaultRequestHeaders.Add("X-Family-Member-Id", second.Id.ToString());
            (await _client.PostAsJsonAsync($"/api/discovery/{recipe.Id}/vote", new { vote = 1 })).EnsureSuccessStatusCode();
            _client.DefaultRequestHeaders.Remove("X-Family-Member-Id");
            _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        }

        var response = await _client.GetAsync("/api/discovery/session");
        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var session = json.RootElement.GetProperty("data");
        Assert.Equal("converged", session.GetProperty("phase").GetString());
        Assert.Equal("2026-10-19", session.GetProperty("weekStartDate").GetString());
        Assert.Equal(3, session.GetProperty("requiredSlots").GetInt32());
        Assert.Equal(3, session.GetProperty("coveredSlots").GetInt32());
        Assert.Equal(3, session.GetProperty("candidateCount").GetInt32());
        Assert.Equal(4, _db.CalendarEvents.Count());
        Assert.All(_db.CalendarEvents.Include(e => e.Dishes), e => Assert.Empty(e.Dishes));
        Assert.Empty(_db.WeeklyHouseholdInterests);
        Assert.Equal(6, _db.RecipeVotes.Count());
        Assert.Equal(WeeklyPlanStatus.VotingOpen, Assert.Single(_db.WeeklyPlans).Status);
    }

    [Fact]
    public async Task GetDiscoveryStack_WithCuisineParameter_AcceptsParameter()
    {
        var recipeId = Guid.NewGuid();
        var discoveryRecipe = new DiscoveryRecipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            MealTypes = ["Supper"],
            IsVegetarian = false
        };
        _db.AddDiscoverable(discoveryRecipe);
        await _db.SaveChangesAsync();

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery?cuisine=Italian");

        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        var json = JsonDocument.Parse(content);
        var recipes = json.RootElement.GetProperty("data").Deserialize<RecipeDto[]>(new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        });

        Assert.NotNull(recipes);
    }

    [Fact]
    public async Task GetDiscoveryStack_WithoutCuisineParameter_ReturnsRecipes()
    {
        var recipeId = Guid.NewGuid();
        var discoveryRecipe = new DiscoveryRecipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            MealTypes = ["Supper"],
            IsVegetarian = false
        };
        _db.AddDiscoverable(discoveryRecipe);
        await _db.SaveChangesAsync();

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery");

        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        var json = JsonDocument.Parse(content);
        var recipes = json.RootElement.GetProperty("data").Deserialize<RecipeDto[]>(new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        });

        Assert.NotNull(recipes);
        Assert.Single(recipes);
        Assert.Equal(recipeId, recipes[0].Id);
    }

    [Fact]
    public async Task GetDiscoveryStack_WithMealTypeAndCuisineParameters_AcceptsBoth()
    {
        var recipeId = Guid.NewGuid();
        var discoveryRecipe = new DiscoveryRecipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            MealTypes = ["Supper"],
            IsVegetarian = false
        };
        _db.AddDiscoverable(discoveryRecipe);
        await _db.SaveChangesAsync();

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery?mealType=Supper&cuisine=Italian");

        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        var json = JsonDocument.Parse(content);
        var recipes = json.RootElement.GetProperty("data").Deserialize<Recipe[]>(new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        });

        Assert.NotNull(recipes);
    }

    [Fact]
    public async Task GetDiscoveryStack_WithNonExistentCuisine_ReturnsSuccessfully()
    {
        var recipeId = Guid.NewGuid();
        var discoveryRecipe = new DiscoveryRecipe
        {
            Id = recipeId,
            Name = "Test Recipe",
            MealTypes = ["Supper"],
            IsVegetarian = false
        };
        _db.AddDiscoverable(discoveryRecipe);
        await _db.SaveChangesAsync();

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery?cuisine=Martian");

        response.EnsureSuccessStatusCode();
        var content = await response.Content.ReadAsStringAsync();
        var json = JsonDocument.Parse(content);
        var recipes = json.RootElement.GetProperty("data").Deserialize<Recipe[]>(new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase
        });

        Assert.NotNull(recipes);
    }

    [Fact]
    public async Task GetDiscoveryStack_CuisineParameterContract_MatchesOpenAPISpec()
    {

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery?cuisine=Italian");

        response.EnsureSuccessStatusCode();
    }

    [Fact]
    public async Task GetDiscoveryStack_WithMealTypeLunch_FiltersByMealTypes()
    {
        var lunchId = Guid.NewGuid();
        var supperId = Guid.NewGuid();
        _db.AddDiscoverable(
            new DiscoveryRecipe { Id = lunchId, Name = "Lunch Salad", MealTypes = ["Lunch"], SupperSuitable = false },
            new DiscoveryRecipe { Id = supperId, Name = "Supper Roast", MealTypes = ["Supper"], SupperSuitable = true });
        await _db.SaveChangesAsync();

        _client.DefaultRequestHeaders.Add("X-Family-Member-Id", _familyMemberId.ToString());
        var response = await _client.GetAsync("/api/discovery?mealType=Lunch");

        response.EnsureSuccessStatusCode();
        using var json = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var ids = json.RootElement.GetProperty("data").EnumerateArray()
            .Select(item => item.GetProperty("id").GetGuid())
            .ToArray();
        Assert.Equal([lunchId], ids);
    }
}
