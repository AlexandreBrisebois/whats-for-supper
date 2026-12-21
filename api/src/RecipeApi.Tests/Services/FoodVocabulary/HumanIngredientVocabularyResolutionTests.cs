using RecipeApi.Dto;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services.FoodVocabulary;

public sealed class HumanIngredientVocabularyResolutionTests
{
    private static FoodVocabularyAuthority CreateAuthority()
    {
        var bytes = File.ReadAllBytes(Path.Combine(
            Integration.DeploymentCalendarPostgresTests.RepositoryRoot(),
            "api/src/RecipeApi.Tests/Fixtures/food-vocabulary-three-anchor-v1.json"));
        var reference = new FoodVocabularyReference("fixture-three-anchor-v1", FoodVocabularyDefinitions.Sha256(bytes));
        return new FoodVocabularyAuthority(reference, [new(reference, 1, bytes)]);
    }

    [Fact]
    public void HumanIngredient_KnownVocabularyName_ResolvesToCanonicalFoodId()
    {
        var authority = CreateAuthority();
        var recipeId = Guid.NewGuid();
        var lineId = Guid.NewGuid();
        var line = new RecipeIngredientLineDto
        {
            Id = lineId,
            Description = "2 medium onions",
            Amount = QuantityMath.Parse("2"),
            AmountText = "2",
            Unit = new RecipeUnitDto("medium", null),
            Scaling = "proportional",
            Package = null,
            Shopping = new RecipeShoppingAssociationDto("onion", null, null),
            Provenance = new RecipeIngredientProvenanceDto("human", null, ["shopping"])
        };
        var content = new StructuredRecipeContent(3, "rev-1", "manual-v1", 4, [line], []);
        var export = new StructuredRecipeExport(recipeId, content, null);

        var prepared = FoodMappingQualification.Prepare(export, authority, Guid.NewGuid());

        var resultLine = Assert.Single(prepared.Export.Content.IngredientLines);
        Assert.Equal(Guid.Parse("ac9818ee-4c30-4f91-a4ea-0aa4fc7265ee"), resultLine.Shopping.FoodId);
        Assert.NotNull(resultLine.Shopping.MappingRevision);
        var decision = Assert.Single(prepared.Decisions);
        Assert.Equal("explicit_private", decision.Kind);
    }

    [Fact]
    public void HumanIngredient_UnmatchedCustomName_PreservesNameWithNullFoodId()
    {
        var authority = CreateAuthority();
        var recipeId = Guid.NewGuid();
        var line = new RecipeIngredientLineDto
        {
            Id = Guid.NewGuid(),
            Description = "1 tsp grandma secret spice",
            Amount = QuantityMath.Parse("1"),
            AmountText = "1",
            Unit = new RecipeUnitDto("tsp", null),
            Scaling = "proportional",
            Package = null,
            Shopping = new RecipeShoppingAssociationDto("grandma secret spice", null, null),
            Provenance = new RecipeIngredientProvenanceDto("human", null, ["shopping"])
        };
        var content = new StructuredRecipeContent(3, "rev-1", "manual-v1", 4, [line], []);
        var export = new StructuredRecipeExport(recipeId, content, null);

        var prepared = FoodMappingQualification.Prepare(export, authority, Guid.NewGuid());

        var resultLine = Assert.Single(prepared.Export.Content.IngredientLines);
        Assert.Equal("grandma secret spice", resultLine.Shopping.Name);
        Assert.Null(resultLine.Shopping.FoodId);
        Assert.Null(resultLine.Shopping.MappingRevision);
        Assert.Equal("explicit_private", Assert.Single(prepared.Decisions).Kind);
    }

    [Fact]
    public void HumanIngredient_ProtectedClear_DoesNotReResolveClearedFoodId()
    {
        var authority = CreateAuthority();
        var recipeId = Guid.NewGuid();
        var lineId = Guid.NewGuid();
        var initialLine = new RecipeIngredientLineDto
        {
            Id = lineId,
            Description = "1 onion",
            Amount = QuantityMath.Parse("1"),
            AmountText = "1",
            Unit = null,
            Scaling = "proportional",
            Package = null,
            Shopping = new RecipeShoppingAssociationDto("onion", null, null),
            Provenance = new RecipeIngredientProvenanceDto("human", null, ["shopping"])
        };
        var initial = FoodMappingQualification.Prepare(
            new StructuredRecipeExport(recipeId, new StructuredRecipeContent(3, "rev-1", "manual-v1", 4, [initialLine], []), null),
            authority,
            Guid.NewGuid());
        var mappedLine = Assert.Single(initial.Export.Content.IngredientLines);
        Assert.NotNull(mappedLine.Shopping.FoodId);

        var clearedContent = initial.Export.Content with
        {
            ContentRevision = "rev-2",
            IngredientLines = [mappedLine with { Shopping = new RecipeShoppingAssociationDto("onion", null, null) }]
        };

        var cleared = FoodMappingQualification.Prepare(
            new StructuredRecipeExport(recipeId, clearedContent, null),
            authority,
            Guid.NewGuid(),
            initial.Export.Content,
            initial.Evidence);

        var resultLine = Assert.Single(cleared.Export.Content.IngredientLines);
        Assert.Null(resultLine.Shopping.FoodId);
        Assert.Null(resultLine.Shopping.MappingRevision);
        Assert.Equal("protected_clear", Assert.Single(cleared.Decisions).Kind);
    }
}
