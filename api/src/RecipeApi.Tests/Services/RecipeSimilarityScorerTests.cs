using System.Reflection;
using RecipeApi.Dto;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public class RecipeSimilarityScorerTests
{
    [Fact]
    public void SimilarSearchAndScorerAreRetired()
    {
        var assembly = typeof(RecipeSearchService).Assembly;

        Assert.Null(assembly.GetType("RecipeApi.Services.RecipeSimilarityScorer"));
        Assert.Null(assembly.GetType("RecipeApi.Services.RecipeSimilarityWeights"));
        Assert.Null(assembly.GetType("RecipeApi.Services.RecipeSimilarityInput"));
        Assert.Null(typeof(RecipeSearchRequestDto).GetProperty("SimilarToRecipeId"));
        Assert.Null(typeof(RecipeSearchRanking).GetMethod("ToSimilarRankedRecipe", BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public));
        Assert.Null(typeof(RecipeSearchService).GetMethod("SimilarSearchAsync", BindingFlags.Instance | BindingFlags.NonPublic | BindingFlags.Public));
    }

    [Fact]
    public void ClassifySearchMode_OnlyReturnsDiscoveryOrExplicit()
    {
        var classifyMethod = typeof(RecipeSearchRanking).GetMethod(
            "ClassifySearchMode",
            BindingFlags.Static | BindingFlags.NonPublic | BindingFlags.Public);

        Assert.NotNull(classifyMethod);
        Assert.Equal(3, classifyMethod!.GetParameters().Length);

        var mode = classifyMethod.Invoke(null, [string.Empty, Array.Empty<string>(), false]) as string;
        Assert.Equal("discovery", mode);

        var explicitMode = classifyMethod.Invoke(null, ["pasta", Array.Empty<string>(), false]) as string;
        Assert.Equal("explicit", explicitMode);
    }
}
