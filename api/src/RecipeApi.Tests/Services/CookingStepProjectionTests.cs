using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class CookingStepProjectionTests
{
    private static readonly Guid RowId = Guid.Parse("10000000-0000-4000-8000-000000000001");
    private static readonly Guid StepId = Guid.Parse("10000000-0000-4000-8000-000000000002");
    private static JsonElement Use(int start, int end, string expected, string revision = "content", object? payload = null) =>
        JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = revision,
            validatedTextRevision = "text",
            span = new { start, end, expectedText = expected },
            role = "whole",
            payload,
            status = "validated"
        });
    private static StructuredRecipeContent Content(string text, params JsonElement[] uses) => new(2, "content", "source", 4,
        [new RecipeIngredientLineDto { Id = RowId, Description = "pasta", Amount = QuantityMath.Parse("200"),
            AmountText = "200", Unit = new("g", null), Scaling = "proportional", Package = null,
            Shopping = new("pasta", null, null), Provenance = new("human", null, []) }],
        [new(Guid.NewGuid(), "Pasta", [new(StepId, text, "text", uses)])]);

    [Theory]
    [InlineData("Add 200 g, then 200 g.", 4, 9, "200 g", "stale")]
    [InlineData("Add 200 g, then 200 g.", 5, 10, "200 g", "content")]
    [InlineData("😀200 g", 1, 7, "\ude00200 g", "content")]
    [InlineData("Add 200 g.", -1, 9, "200 g", "content")]
    public void InvalidProofLeavesExactSourceReadable(string source, int start, int end, string expected, string revision)
    {
        var projection = CookingStepProjection.Read(Content(source, Use(start, end, expected, revision, new { })), 8);
        Assert.Equal(source, projection.Sections[0].Steps[0].Text);
        Assert.Equal(1, projection.UncertainUses);
    }

    [Fact]
    public void OverlappingUsesRemainOriginalButIndependentUseProjects()
    {
        const string text = "200 g and 200 g then 200 g";
        var content = Content(text, Use(0, 5, "200 g", payload: new { }), Use(0, 5, "200 g", payload: new { }), Use(21, 26, "200 g", payload: new { }));
        var result = CookingStepProjection.Read(content, 8);
        Assert.Equal("200 g and 200 g then 400 g", result.Sections[0].Steps[0].Text);
        Assert.Equal(1, result.ValidatedUses);
        Assert.Equal(2, result.UncertainUses);
    }

    [Fact]
    public void NullRoleEvidenceCannotAuthorizeReplacement()
    {
        var result = CookingStepProjection.Read(Content("Add 200 g.", Use(4, 9, "200 g")), 8);
        Assert.Equal("Add 200 g.", result.Sections[0].Steps[0].Text);
        Assert.Equal(1, result.UncertainUses);
    }

    [Theory]
    [InlineData("valid", "Use half the pasta (150 g).", 1)]
    [InlineData("stale", "Use half the pasta (100 g).", 0)]
    [InlineData("overlap", "Use half the pasta (100 g).", 0)]
    [InlineData("outside", "Use half the pasta (100 g).", 0)]
    [InlineData("otherUse", "Use half the pasta (100 g).", 0)]
    public void FractionAnnotationProjectsOnlyExactDisjointCurrentSourceSpan(string fault, string expected, int validated)
    {
        const string text = "Use half the pasta (100 g).";
        var annotation = fault switch
        {
            "stale" => new { start = 20, end = 25, expectedText = "200 g" },
            "overlap" => new { start = 4, end = 8, expectedText = "half" },
            "outside" => new { start = 20, end = 99, expectedText = "100 g" },
            _ => new { start = 20, end = 25, expectedText = "100 g" }
        };
        var fraction = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start = 4, end = 8, expectedText = "half" },
            role = "fraction",
            payload = new { fraction = new { n = "1", d = "2" }, annotationSpan = annotation },
            status = "validated"
        });
        var content = Content(text, fraction);
        if (fault == "otherUse") content = Content(text, fraction, Use(20, 25, "100 g", payload: new { }));
        var projected = CookingStepProjection.Read(content, 6);
        Assert.Equal(expected, projected.Sections[0].Steps[0].Text);
        Assert.Equal(validated, projected.ValidatedUses);
    }

    [Theory]
    [InlineData("null")]
    [InlineData("[]")]
    public void InvalidNeighboringFractionPayloadCannotBreakIndependentProjection(string payload)
    {
        const string text = "Use half the pasta (100 g).";
        var invalid = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start = 4, end = 8, expectedText = "half" },
            role = "fraction",
            payload = JsonSerializer.Deserialize<JsonElement>(payload),
            status = "validated"
        });
        var result = CookingStepProjection.Read(Content(text, invalid, Use(20, 25, "100 g", payload: new { })), 6);
        Assert.Equal("Use half the pasta (300 g).", result.Sections[0].Steps[0].Text);
        Assert.Equal(1, result.ValidatedUses);
        Assert.Equal(1, result.UncertainUses);
    }

    [Fact]
    public void UnknownBasisRetainsOriginalAndDoesNotBlockOtherCookingContent()
    {
        var content = Content("Add 200 g.", Use(4, 9, "200 g", payload: new { })) with { Servings = null };
        Assert.Equal("Add 200 g.", CookingStepProjection.Read(content, 8).Sections[0].Steps[0].Text);
    }

    [Theory]
    [InlineData(4, 6, "Add 1 1/2 cup flour.")]
    [InlineData(2, 4, "Add 2 cup flour.")]
    public void ProjectedStepQuantitiesReduceWholeAndMixedFractions(int basis, int target, string expected)
    {
        var content = new StructuredRecipeContent(2, "content", "source", basis,
            [new RecipeIngredientLineDto { Id = RowId, Description = "flour", Amount = QuantityMath.Parse("1"),
                AmountText = "1", Unit = new("cup", null), Scaling = "proportional", Package = null,
                Shopping = new("flour", null, null), Provenance = new("human", null, []) }],
            [new(Guid.NewGuid(), "Batter", [new(StepId, "Add 1 cup flour.", "text", [Use(4, 9, "1 cup", payload: new { })])])]);
        var projected = CookingStepProjection.Read(content, target);
        Assert.Equal(expected, projected.Sections[0].Steps[0].Text);
        Assert.Equal(1, projected.ValidatedUses);
    }

    [Theory]
    [InlineData(2, 3, "125", "ml", "milk", "Add 125 ml milk.", 4, 10, "125 ml", "Add 187.5 ml milk.")]
    [InlineData(3, 2, "250", "g", "flour", "Add 250 g flour.", 4, 9, "250 g", "Add 166.67 g flour.")]
    [InlineData(2, 3, "1", "cup", "broth", "Add 1 cup broth.", 4, 9, "1 cup", "Add 1 1/2 cup broth.")]
    public void ProjectedStepQuantitiesFormatMetricAsDecimalAndImperialAsMixedFraction(
        int basis, int target, string amount, string unit, string name,
        string stepText, int start, int end, string expectedSpan, string expectedText)
    {
        var content = new StructuredRecipeContent(2, "content", "source", basis,
            [new RecipeIngredientLineDto { Id = RowId, Description = name, Amount = QuantityMath.Parse(amount),
                AmountText = amount, Unit = new(unit, null), Scaling = "proportional", Package = null,
                Shopping = new(name, null, null), Provenance = new("human", null, []) }],
            [new(Guid.NewGuid(), "Prep", [new(StepId, stepText, "text", [Use(start, end, expectedSpan, payload: new { })])])]);
        var projected = CookingStepProjection.Read(content, target);
        Assert.Equal(expectedText, projected.Sections[0].Steps[0].Text);
        Assert.Equal(1, projected.ValidatedUses);
    }

    [Fact]
    public void FixedMetricStepBindingRemainsUntouchedVerbatim()
    {
        var fixedBinding = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start = 4, end = 10, expectedText = "125 ml" },
            role = "fixed",
            payload = new { amount = QuantityMath.Parse("125"), unit = new RecipeUnitDto("ml", null) },
            status = "validated"
        });
        var content = new StructuredRecipeContent(2, "content", "source", 2,
            [new RecipeIngredientLineDto { Id = RowId, Description = "milk", Amount = QuantityMath.Parse("125"),
                AmountText = "125", Unit = new("ml", null), Scaling = "proportional", Package = null,
                Shopping = new("milk", null, null), Provenance = new("human", null, []) }],
            [new(Guid.NewGuid(), "Prep", [new(StepId, "Add 125 ml milk.", "text", [fixedBinding])])]);
        var projected = CookingStepProjection.Read(content, 3);
        Assert.Equal("Add 125 ml milk.", projected.Sections[0].Steps[0].Text);
        Assert.Equal(1, projected.ValidatedUses);
    }
}
