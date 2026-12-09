using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services;

public sealed class CookingStepProjectionEdgeTests
{
    private static readonly Guid RowId = Guid.Parse("20000000-0000-4000-8000-000000000001");
    private static readonly Guid StepId = Guid.Parse("20000000-0000-4000-8000-000000000002");

    private static RecipeIngredientLineDto Row(string amount, string unit = "g", string scaling = "proportional") =>
        new()
        {
            Id = RowId,
            Description = "flour",
            Amount = QuantityMath.Parse(amount),
            AmountText = amount,
            Unit = new(unit, null),
            Scaling = scaling,
            Package = null,
            Shopping = new("flour", null, null),
            Provenance = new("human", null, [])
        };

    [Fact]
    public void RevalidateDoesNotCarryProofAcrossSourceRevisionOrTextRevisionChange()
    {
        var binding = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "before",
            validatedTextRevision = "text-1",
            span = new { start = 4, end = 9, expectedText = "100 g" },
            role = "whole",
            payload = new { },
            status = "validated"
        });
        var before = new StructuredRecipeContent(2, "before", "source-1", 4, [Row("100")],
            [new(Guid.NewGuid(), "Prep", [new(StepId, "Add 100 g flour.", "text-1", [binding])])]);

        var sourceChanged = CookingStepProjection.Revalidate(before, before with
        {
            ContentRevision = "after",
            SourceRevision = "source-2",
            IngredientLines = [Row("200")]
        });
        Assert.Equal("before", sourceChanged.InstructionSections[0].Steps[0].Bindings[0].GetProperty("validatedContentRevision").GetString());

        var textRevisionChanged = CookingStepProjection.Revalidate(before, before with
        {
            ContentRevision = "after",
            IngredientLines = [Row("200")],
            InstructionSections = [before.InstructionSections[0] with
            {
                Steps = [before.InstructionSections[0].Steps[0] with { TextRevision = "text-2" }]
            }]
        });
        Assert.Equal("before", textRevisionChanged.InstructionSections[0].Steps[0].Bindings[0].GetProperty("validatedContentRevision").GetString());
    }

    [Fact]
    public void NonTerminatingFractionAnnotationFallsBackWithoutRounding()
    {
        var fraction = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start = 4, end = 8, expectedText = "half" },
            role = "fraction",
            payload = new
            {
                fraction = new { n = "1", d = "2" },
                annotationSpan = new { start = 20, end = 25, expectedText = "100 g" }
            },
            status = "validated"
        });
        var content = new StructuredRecipeContent(2, "content", "source", 3, [Row("200")],
            [new(Guid.NewGuid(), "Prep", [new(StepId, "Use half the flour (100 g).", "text", [fraction])])]);

        var projected = CookingStepProjection.Read(content, 2);
        Assert.Equal(1, projected.ValidatedUses);
        Assert.Equal(0, projected.UncertainUses);
        Assert.NotEqual("Use half the flour (100 g).", projected.Sections[0].Steps[0].Text);
    }
}
