using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Integration;

public class DiscoveryStatusIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _client.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task GetDiscoveryStatus_ReturnsPersistedDiscoveryAndCooldownCountsForReadyUndeletedRecipes()
    {
        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new Recipe { Id = Guid.NewGuid(), IsReady = true, IsDiscoverable = true, CookedSuppressed = false, Name = "Discoverable A" },
                new Recipe { Id = Guid.NewGuid(), IsReady = true, IsDiscoverable = true, CookedSuppressed = false, Name = "Discoverable B" },
                new Recipe { Id = Guid.NewGuid(), IsReady = true, IsDiscoverable = false, CookedSuppressed = true, Name = "Cooldown A" },
                new Recipe { Id = Guid.NewGuid(), IsReady = true, IsDiscoverable = false, CookedSuppressed = false, Name = "Library Only" },
                new Recipe { Id = Guid.NewGuid(), IsReady = false, IsDiscoverable = true, CookedSuppressed = true, Name = "Unready Recipe" },
                new Recipe
                {
                    Id = Guid.NewGuid(),
                    IsReady = true,
                    IsDiscoverable = true,
                    CookedSuppressed = true,
                    DeletedAt = DateTimeOffset.UtcNow,
                    Name = "Deleted Recipe"
                }
            );
            await db.SaveChangesAsync();
        }

        var response = await _client.GetAsync("/api/management/discovery-status");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(2, doc.RootElement.GetProperty("inDiscoveryCount").GetInt32());
        Assert.Equal(1, doc.RootElement.GetProperty("inCooldownCount").GetInt32());
    }

    [Fact]
    public async Task GetDiscoveryStatus_DoesNotMutateCookedSuppressedOrIsDiscoverableOnRead()
    {
        var cooldownRecipeId = Guid.NewGuid();
        var discoverableRecipeId = Guid.NewGuid();

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            db.Recipes.AddRange(
                new Recipe
                {
                    Id = cooldownRecipeId,
                    IsReady = true,
                    IsDiscoverable = false,
                    CookedSuppressed = true,
                    Name = "Cooldown No Recent Cook"
                },
                new Recipe
                {
                    Id = discoverableRecipeId,
                    IsReady = true,
                    IsDiscoverable = true,
                    CookedSuppressed = false,
                    Name = "Discoverable Steady"
                }
            );
            await db.SaveChangesAsync();
        }

        var response = await _client.GetAsync("/api/management/discovery-status");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        Assert.Equal(1, doc.RootElement.GetProperty("inDiscoveryCount").GetInt32());
        Assert.Equal(1, doc.RootElement.GetProperty("inCooldownCount").GetInt32());

        using (var scope = _factory.Services.CreateScope())
        {
            var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            var cooldownRecipe = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == cooldownRecipeId);
            var discoverableRecipe = await db.Recipes.AsNoTracking().SingleAsync(r => r.Id == discoverableRecipeId);

            Assert.True(cooldownRecipe.CookedSuppressed);
            Assert.False(cooldownRecipe.IsDiscoverable);
            Assert.False(discoverableRecipe.CookedSuppressed);
            Assert.True(discoverableRecipe.IsDiscoverable);
        }
    }
}
