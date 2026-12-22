using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Unit;

public class DuplicateRecipeDetectorTests
{
    [Theory]
    [InlineData("https://Example.com/recipes/pasta/?utm_source=ig&fbclid=abc&b=2&a=1", "https://example.com/recipes/pasta?a=1&b=2")]
    [InlineData("https://example.com/recipes/pasta/", "https://example.com/recipes/pasta")]
    [InlineData("  https://example.com/recipes/pasta?gclid=xyz  ", "https://example.com/recipes/pasta")]
    [InlineData("", null)]
    [InlineData("   ", null)]
    public void NormalizeUrl_StripsTrackingParamsAndNormalizesFormat(string raw, string? expected)
    {
        Assert.Equal(expected, DuplicateRecipeDetector.NormalizeUrl(raw));
    }

    [Fact]
    public void EvaluateCandidate_MatchesNormalizedUrlWithScore1()
    {
        var candidateId = Guid.NewGuid();
        var target = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Different Name",
            SourceUrl = "https://example.com/pasta?utm_medium=social"
        };
        var candidate = new Recipe
        {
            Id = candidateId,
            Name = "My Pasta",
            SourceUrl = "https://EXAMPLE.com/pasta/"
        };

        var match = DuplicateRecipeDetector.EvaluatePair(target, candidate);

        Assert.NotNull(match);
        Assert.Equal(candidateId, match.RecipeId);
        Assert.Equal("url", match.MatchKind);
        Assert.Equal(1.0, match.Score);
    }

    [Fact]
    public void EvaluateCandidate_MatchesExactNormalizedTitleWithScore095()
    {
        var candidateId = Guid.NewGuid();
        var target = new Recipe { Id = Guid.NewGuid(), Name = "  Grandma's  Apple   Pie " };
        var candidate = new Recipe { Id = candidateId, Name = "grandma's apple pie" };

        var match = DuplicateRecipeDetector.EvaluatePair(target, candidate);

        Assert.NotNull(match);
        Assert.Equal(candidateId, match.RecipeId);
        Assert.Equal("exact_title", match.MatchKind);
        Assert.Equal(0.95, match.Score);
    }

    [Fact]
    public void EvaluateCandidate_MatchesFuzzyTitleWhenIngredientOverlapMeetsThreshold()
    {
        var candidateId = Guid.NewGuid();
        var match = DuplicateRecipeDetector.EvaluateCandidate(
            candidateId,
            null,
            "Creamy Garlic Chicken Pasta",
            ["chicken breast", "garlic", "heavy cream", "penne pasta"],
            targetUrl: null,
            targetTitle: "creamy garlic chicken",
            targetTitleTokens: ["creamy", "garlic", "chicken"],
            targetIngredients: ["chicken breast", "garlic", "heavy cream"]);

        Assert.NotNull(match);
        Assert.Equal("title_ingredients", match.MatchKind);
        Assert.True(match.Score >= 0.65);
    }

    [Fact]
    public void EvaluateCandidate_RejectsFuzzyTitleWhenIngredientOverlapIsTooLow()
    {
        var match = DuplicateRecipeDetector.EvaluateCandidate(
            Guid.NewGuid(),
            null,
            "Creamy Garlic Chicken Pasta",
            ["tofu", "soy sauce", "rice noodles", "lime"],
            targetUrl: null,
            targetTitle: "creamy garlic chicken",
            targetTitleTokens: ["creamy", "garlic", "chicken"],
            targetIngredients: ["chicken breast", "garlic", "heavy cream"]);

        Assert.Null(match);
    }
}
