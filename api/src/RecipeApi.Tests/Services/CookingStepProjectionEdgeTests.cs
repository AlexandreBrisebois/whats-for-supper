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
    public void RevalidateDoesNotCarryProofAcrossTextRevisionChange()
    {
        var binding = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "before",
            validatedTextRevision = "text-1",
            span = new { start = 4, end = 9, expectedText = "100 g" },
            role = "inline_quantity",
            payload = new { numerator = 100, denominator = 1, proseUnit = "g" },
            status = "validated"
        });
        var before = new StructuredRecipeContent(3, "before", "source-1", 4, [Row("100")],
            [new(Guid.NewGuid(), "Prep", [new(StepId, "Add 100 g flour.", "text-1", [binding])])]);

        var textRevisionChanged = CookingStepProjection.Revalidate(before, before with
        {
            ContentRevision = "after",
            IngredientLines = [Row("200")],
            InstructionSections = [before.InstructionSections[0] with
            {
                Steps = [before.InstructionSections[0].Steps[0] with { TextRevision = "text-2" }]
            }]
        });
        Assert.Empty(textRevisionChanged.InstructionSections[0].Steps[0].Bindings);
    }

    [Theory]
    [InlineData("whole")]
    [InlineData("absolute")]
    [InlineData("perItem")]
    public void ValidateContentRejectsRetiredV2StepBindingRoles(string role)
    {
        var binding = JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId = RowId,
            stepId = StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start = 4, end = 9, expectedText = "100 g" },
            role,
            payload = new { },
            status = "validated"
        });
        var content = new StructuredRecipeContent(3, "content", "source", 4, [Row("100")],
            [new(Guid.NewGuid(), "Prep", [new(StepId, "Add 100 g flour.", "text", [binding])])]);

        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.ValidateContent(content));
    }

    [Fact]
    public void ValidateContentRejectsVersion2Content()
    {
        var content = new StructuredRecipeContent(2, "content", "source", 4, [Row("100")], []);
        Assert.Throws<InvalidDataException>(() => SchemaOrgRecipeMapper.ValidateContent(content));
    }
}
