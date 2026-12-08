using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

/// <summary>
/// Synchronizes recipe categorization and rotation metadata to disk recipe.info files.
/// </summary>
public sealed class RecipeInfoSyncService
{
    private readonly IRecipeStore _recipeStore;
    private readonly ILogger _logger;

    public RecipeInfoSyncService(IRecipeStore recipeStore, ILogger<RecipeInfoSyncService> logger)
        : this(recipeStore, (ILogger)logger)
    {
    }

    internal RecipeInfoSyncService(IRecipeStore recipeStore, ILogger logger)
    {
        _recipeStore = recipeStore;
        _logger = logger;
    }

    public async Task SyncAsync(Recipe recipe, CancellationToken ct)
    {
        if (_recipeStore is null) return;

        try
        {
            var info = await _recipeStore.ReadInfoAsync(recipe.Id, ct);
            if (info is null)
            {
                _logger.LogWarning("CategorizeRecipe: recipe.info missing for {RecipeId}; skipping disk metadata sync", recipe.Id);
                return;
            }

            info.LegacyCategory = null;
            info.CuisineType = recipe.CuisineType;
            info.MealTypes = recipe.MealTypes;
            info.IsVegetarian = recipe.IsVegetarian;
            info.IsDiscoverable = recipe.IsDiscoverable;
            info.RotationVersion = 1;
            info.RotationHumanOff = recipe.RotationHumanOff;
            info.RotationSource = recipe.RotationSource;
            info.CookedSuppressed = recipe.CookedSuppressed;
            info.SupperSuitable = recipe.SupperSuitable;
            await _recipeStore.WriteInfoAsync(info, ct);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logger.LogWarning(ex, "CategorizeRecipe: failed to sync recipe.info for {RecipeId}", recipe.Id);
        }
    }
}
