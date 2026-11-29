using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public class IngredientOverlapScorerTests
{
    [Fact]
    public void ExtractQueryTerms_TokenizesMultiTermQuery_AndDeduplicatesRepeatedTerms()
    {
        var terms = IngredientOverlapScorer.ExtractQueryTerms("spinach, feta, eggs, SPINACH");

        Assert.Equal(["spinach", "feta", "eggs"], terms);
    }

    [Fact]
    public void ExtractQueryTerms_StripsEnglishAndFrenchConnectors_AndFoldsAccents()
    {
        var english = IngredientOverlapScorer.ExtractQueryTerms("spinach and feta with eggs or garlic for dinner in pan on stove of the a an without");
        var french = IngredientOverlapScorer.ExtractQueryTerms("epinards et fromage avec de ail sans oignon du beurre des herbes la creme le sel les epices au four aux fines en croute pour souper ou diner");

        Assert.Equal(["spinach", "feta", "eggs", "garlic", "dinner", "pan", "stove"], english);
        Assert.Equal(["epinards", "fromage", "ail", "oignon", "beurre", "herbes", "creme", "sel", "epices", "four", "fines", "croute", "souper", "diner"], french);
    }

    [Fact]
    public void Score_MatchesAccentFoldedIngredients()
    {
        var score = IngredientOverlapScorer.Score(
            "epinards et fromage",
            "Tarte verte",
            "[\"200g épinards frais\", \"fromage feta\", \"pâte rôtie\"]");

        Assert.True(score.IsActive);
        Assert.Equal(2, score.MatchedTerms);
        Assert.Equal(2, score.TotalTerms);
        Assert.Equal(1.0d, score.OverlapRatio, 6);

        var roasted = IngredientOverlapScorer.Score(
            "poulet rotie",
            "Diner",
            "[\"poulet\", \"tomate rôtie\"]");

        Assert.True(roasted.IsActive);
        Assert.Equal(2, roasted.MatchedTerms);
    }

    [Fact]
    public void Score_ToleratesLightSingularAndPluralInflections_WithoutFalsePositives()
    {
        var pluralsToSingular = IngredientOverlapScorer.Score(
            "eggs, tomatoes, berries",
            "Breakfast Skillet",
            "[\"1 large egg\", \"2 diced tomato\", \"fresh berry\"]");

        Assert.True(pluralsToSingular.IsActive);
        Assert.Equal(3, pluralsToSingular.MatchedTerms);
        Assert.Equal(3, pluralsToSingular.TotalTerms);

        var frenchPlural = IngredientOverlapScorer.Score(
            "epinards, tomates",
            "Salade",
            "[\"epinard\", \"tomate\"]");

        Assert.True(frenchPlural.IsActive);
        Assert.Equal(2, frenchPlural.MatchedTerms);

        var eggplantOnly = IngredientOverlapScorer.Score(
            "egg, cheese",
            "Roasted Dish",
            "[\"1 medium eggplant\", \"cheddar cheese\"]");

        Assert.True(eggplantOnly.IsActive);
        Assert.Equal(1, eggplantOnly.MatchedTerms);
    }

    [Fact]
    public void Score_ProducesMonotonicOverlapCountsAndBoosts()
    {
        const string query = "spinach, feta, eggs";

        var threeOfThree = IngredientOverlapScorer.Score(query, "Weeknight Frittata", "[\"spinach\", \"feta\", \"eggs\"]");
        var twoOfThree = IngredientOverlapScorer.Score(query, "Greek Salad", "[\"spinach\", \"feta\", \"cucumber\"]");
        var oneOfThree = IngredientOverlapScorer.Score(query, "Green Smoothie", "[\"spinach\", \"banana\"]");
        var zeroOfThree = IngredientOverlapScorer.Score(query, "Beef Stew", "[\"beef\", \"carrots\"]");

        Assert.Equal(3, threeOfThree.MatchedTerms);
        Assert.Equal(2, twoOfThree.MatchedTerms);
        Assert.Equal(1, oneOfThree.MatchedTerms);
        Assert.Equal(0, zeroOfThree.MatchedTerms);

        Assert.True(threeOfThree.Boost > twoOfThree.Boost);
        Assert.True(twoOfThree.Boost > oneOfThree.Boost);
        Assert.True(oneOfThree.Boost > zeroOfThree.Boost);
        Assert.Equal(0d, zeroOfThree.Boost);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("spinach")]
    [InlineData("spinach and")]
    [InlineData("et de la")]
    public void Score_DoesNotActivate_ForBlankOrSingleMeaningfulTermQueries(string? query)
    {
        var score = IngredientOverlapScorer.Score(query, "Spinach Frittata", "[\"spinach\", \"feta\", \"eggs\"]");

        Assert.False(score.IsActive);
        Assert.Equal(0, score.MatchedTerms);
        Assert.Equal(0d, score.Boost);
    }

    [Fact]
    public void Score_DetectsStrongRecipeNameMatch_AndBoostsNamedDishAboveIncidentalIngredientMatch()
    {
        var namedDish = IngredientOverlapScorer.Score(
            "chicken soup",
            "Chicken Soup",
            "[\"chicken broth\", \"carrots\", \"noodles\"]");

        var incidentalIngredients = IngredientOverlapScorer.Score(
            "chicken soup",
            "Weeknight Bake",
            "[\"chicken breast\", \"cream of mushroom soup\"]");

        var partialNameSpinach = IngredientOverlapScorer.Score(
            "spinach, feta, eggs",
            "Spinach Salad",
            "[\"spinach\", \"strawberries\"]");

        Assert.True(namedDish.IsActive);
        Assert.True(namedDish.IsStrongNameMatch);
        Assert.False(incidentalIngredients.IsStrongNameMatch);
        Assert.True(namedDish.Boost > incidentalIngredients.Boost);
        Assert.False(partialNameSpinach.IsStrongNameMatch);
    }

    [Fact]
    public void Score_SupportsLegacyObjectNameIngredients()
    {
        var score = IngredientOverlapScorer.Score(
            "spinach, feta",
            "Spanakopita",
            "[{\"name\":\"fresh spinach\"},{\"name\":\"crumbled feta\"}]");

        Assert.True(score.IsActive);
        Assert.Equal(2, score.MatchedTerms);
    }
}
