using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using ManagementSeedService = global::RecipeApi.Services.Management.ManagementSeedService;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services.Management;

public class ManagementSeedServiceTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;
    private IServiceScope _scope = null!;
    private RecipeDbContext _db = null!;
    private IRecipeStore _recipeStore = null!;
    private ManagementSeedService _seedService = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync();
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _recipeStore = _scope.ServiceProvider.GetRequiredService<IRecipeStore>();
        _seedService = _scope.ServiceProvider.GetRequiredService<ManagementSeedService>();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    [Fact]
    public async Task LoadRecipesFromStoreAsync_LoadsInfoAndJson_DerivesStructuredContentAndFlagsMissingMembers()
    {
        var recipeId = Guid.NewGuid();
        var missingMemberId = Guid.NewGuid();

        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Roast Chicken",
            AddedBy = missingMemberId,
            Rating = RecipeRating.Love,
            RotationVersion = 1,
            RotationSource = "AI",
            SupperSuitable = true,
            IsDiscoverable = true,
        });

        var schemaJson = JsonSerializer.Serialize(new Dictionary<string, object?>
        {
            ["@context"] = "https://schema.org/",
            ["@type"] = "Recipe",
            ["inLanguage"] = "en",
            ["name"] = "Roast Chicken",
            ["recipeYield"] = "4 portions",
            ["recipeIngredient"] = new[] { "1 whole chicken", "2 tbsp olive oil" },
            ["supply"] = new object[]
            {
                new Dictionary<string, object?> { ["@type"] = "HowToSupply", ["identifier"] = "supply-01-chicken", ["name"] = "whole chicken", ["requiredQuantity"] = new Dictionary<string, object?> { ["@type"] = "QuantitativeValue", ["value"] = 1 } },
                new Dictionary<string, object?> { ["@type"] = "HowToSupply", ["identifier"] = "supply-02-oil", ["name"] = "olive oil", ["requiredQuantity"] = new Dictionary<string, object?> { ["@type"] = "QuantitativeValue", ["value"] = 2, ["unitText"] = "tbsp" } },
            },
            ["tool"] = Array.Empty<object>(),
            ["recipeInstructions"] = Array.Empty<object>(),
        });
        await _recipeStore.WriteRecipeJsonAsync(recipeId, schemaJson);

        var result = new SeedResult();
        var batch = await _seedService.LoadRecipesFromStoreAsync(null, result, CancellationToken.None);

        Assert.Equal(0, result.Errors);
        Assert.Single(batch.RecipesToRestore);
        Assert.Contains(missingMemberId, batch.MissingMemberIds);

        var loaded = batch.RecipesToRestore[0];
        Assert.Equal(recipeId, loaded.Id);
        Assert.Equal("Roast Chicken", loaded.Name);
        Assert.Equal(4, loaded.Servings);
        Assert.True(loaded.IsReady);
        Assert.Equal("AI", loaded.RotationSource);
        Assert.NotNull(loaded.StructuredContent);
        Assert.Contains("1 whole chicken", RecipeApi.Services.Recipes.RecipeMapper.GetUnscaledIngredientLines(loaded));
    }

    [Fact]
    public async Task LoadRecipesFromStoreAsync_InconsistentRotationMetadata_CountsErrorAndSkipsRecipe()
    {
        var recipeId = Guid.NewGuid();
        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Invalid Rotation",
            RotationVersion = 1,
            RotationHumanOff = true,
            RotationSource = "AI",
        });

        var result = new SeedResult();
        var batch = await _seedService.LoadRecipesFromStoreAsync(null, result, CancellationToken.None);

        Assert.Equal(1, result.Errors);
        Assert.Empty(batch.RecipesToRestore);
    }

    [Fact]
    public async Task LoadRecipesFromStoreAsync_PendingPdfWithoutName_SetsIsReadyFalseAndTracksPendingPdf()
    {
        var recipeId = Guid.NewGuid();
        await _recipeStore.SaveSourcePdfAsync(recipeId, new MemoryStream([1, 2, 3, 4]));
        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = null,
            IsReady = null,
        });

        var result = new SeedResult();
        var batch = await _seedService.LoadRecipesFromStoreAsync(null, result, CancellationToken.None);

        Assert.Equal(0, result.Errors);
        Assert.Contains(recipeId, batch.PendingPdfIds);
        var loaded = Assert.Single(batch.RecipesToRestore);
        Assert.False(loaded.IsReady);
    }

    [Fact]
    public async Task SaveRestoredRecipesAsync_PreservesExistingClassificationWhenUnbackedEmpty()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Existing Pasta",
            CuisineType = "Italian",
            MealTypes = ["dinner"],
            IsVegetarian = true,
            IsDiscoverable = true,
            RotationSource = "AI",
        });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await _recipeStore.WriteInfoAsync(new RecipeInfo
        {
            Id = recipeId,
            Name = "Existing Pasta Updated",
            RotationVersion = 0,
            IsDiscoverable = false,
        });

        var result = new SeedResult();
        var batch = await _seedService.LoadRecipesFromStoreAsync(null, result, CancellationToken.None);
        Assert.Contains(recipeId, batch.UnbackedEmptyClassificationIds);

        await _seedService.SaveRestoredRecipesAsync(batch, result, CancellationToken.None);

        Assert.Equal(0, result.Errors);
        Assert.Equal(1, result.RecipesUpdated);

        _db.ChangeTracker.Clear();
        var saved = await _db.Recipes.SingleAsync(r => r.Id == recipeId);
        Assert.Equal("Existing Pasta Updated", saved.Name);
        Assert.Equal("Italian", saved.CuisineType);
        Assert.True(saved.IsDiscoverable);
        Assert.Equal("AI", saved.RotationSource);
        Assert.True(saved.IsVegetarian);
    }

    [Fact]
    public async Task SaveRestoredRecipesAsync_AddsNewAndUpdatesExistingRecipes()
    {
        var existingId = Guid.NewGuid();
        var newId = Guid.NewGuid();

        _db.Recipes.Add(new Recipe { Id = existingId, Name = "Old Name" });
        await _db.SaveChangesAsync();
        _db.ChangeTracker.Clear();

        await _recipeStore.WriteInfoAsync(new RecipeInfo { Id = existingId, Name = "New Name", Notes = "Updated" });
        await _recipeStore.WriteInfoAsync(new RecipeInfo { Id = newId, Name = "Brand New" });

        var result = new SeedResult();
        var batch = await _seedService.LoadRecipesFromStoreAsync(null, result, CancellationToken.None);
        await _seedService.SaveRestoredRecipesAsync(batch, result, CancellationToken.None);

        Assert.Equal(0, result.Errors);
        Assert.Equal(1, result.RecipesAdded);
        Assert.Equal(1, result.RecipesUpdated);
        Assert.Equal(2, await _db.Recipes.CountAsync());
    }
}
