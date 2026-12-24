using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services;
using Xunit;

namespace RecipeApi.Tests.Services.Cooking;

public sealed class CookingStepV3ProjectorTests
{
    private static readonly Guid RecipeId = Guid.Parse("33333333-4444-4555-8666-777777777777");
    private static readonly Guid StepId = Guid.Parse("44444444-5555-4666-8777-888888888888");
    private static readonly Guid SectionId = Guid.Parse("55555555-6666-4777-8888-999999999999");

    private static JsonElement V3Binding(
        Guid ingredientLineId,
        string role,
        int start,
        int end,
        string quote,
        object payload,
        Guid? stepId = null) =>
        JsonSerializer.SerializeToElement(new
        {
            id = Guid.NewGuid(),
            ingredientLineId,
            stepId = stepId ?? StepId,
            validatedContentRevision = "content",
            validatedTextRevision = "text",
            span = new { start, end, expectedText = quote },
            role,
            payload,
            status = "validated"
        });

    private static RecipeIngredientLineDto Line(Guid id, string name, string? amount, string? unit, string scaling = "proportional") =>
        new()
        {
            Id = id,
            Description = name,
            Amount = amount is null ? null : QuantityMath.Parse(amount),
            AmountText = amount,
            Unit = unit is null ? null : new(unit, null),
            Scaling = scaling,
            Package = null,
            Shopping = new(name, null, null),
            Provenance = new("source", "source.rev", [])
        };

    [Fact]
    public void DualTier_CollapsesParentheticalAndScalesWithoutDoubleScaling()
    {
        var waterId = Guid.NewGuid();
        var vinegarId = Guid.NewGuid();
        const string text = "Add 1/4 cup (1/2 cup) pasta water and half of the vinegar (use all for 4 ppl).";
        const string qWater = "1/4 cup (1/2 cup) pasta water";
        const string qVinegar = "half of the vinegar (use all for 4 ppl)";

        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [
                Line(waterId, "Water", null, null),
                Line(vinegarId, "Vinegar", "1", "tbsp")
            ],
            [
                new(SectionId, "Cook",
                [
                    new(StepId, text, "text",
                    [
                        V3Binding(waterId, "dual_tier", text.IndexOf(qWater, StringComparison.Ordinal), text.IndexOf(qWater, StringComparison.Ordinal) + qWater.Length, qWater,
                            new { numerator = 1, denominator = 4, proseUnit = "cup", tier4pNumerator = 1, tier4pDenominator = 2, proseTemplate = "{qty} pasta water" }),
                        V3Binding(vinegarId, "dual_tier", text.IndexOf(qVinegar, StringComparison.Ordinal), text.IndexOf(qVinegar, StringComparison.Ordinal) + qVinegar.Length, qVinegar,
                            new { shareNumerator = 1, shareDenominator = 2, tier4pNumerator = 1, tier4pDenominator = 1, proseTemplate = "{qty} vinegar" })
                    ])
                ])
            ]);

        var projOrig = CookingStepProjection.Read(content, null);
        Assert.Equal(text, projOrig.Sections[0].Steps[0].Text);

        var proj2 = CookingStepProjection.Read(content, 2);
        Assert.Equal("Add 1/4 cup pasta water and 1/2 tbsp vinegar.", proj2.Sections[0].Steps[0].Text);

        var proj4 = CookingStepProjection.Read(content, 4);
        Assert.Equal("Add 1/2 cup pasta water and 1 tbsp vinegar.", proj4.Sections[0].Steps[0].Text);
        Assert.Equal(2, proj4.ValidatedUses);

        var proj6 = CookingStepProjection.Read(content, 6);
        Assert.Equal("Add 3/4 cup pasta water and 1 1/2 tbsp vinegar.", proj6.Sections[0].Steps[0].Text);
    }

    [Fact]
    public void Equivalence_ScalesBothMetricAndImperialProportionally()
    {
        var milkId = Guid.NewGuid();
        const string text = "Ajouter 125 ml (1/2 tasse) de lait.";
        const string quote = "125 ml (1/2 tasse) de lait";
        var start = text.IndexOf(quote, StringComparison.Ordinal);

        var content = new StructuredRecipeContent(
            3, "content", "source", 4,
            [Line(milkId, "Lait", "375", "ml")],
            [
                new(SectionId, "Préparation",
                [
                    new(StepId, text, "text",
                    [
                        V3Binding(milkId, "equivalence", start, start + quote.Length, quote,
                            new
                            {
                                numerator = 125,
                                denominator = 1,
                                proseUnit = "ml",
                                secondaryNumerator = 1,
                                secondaryDenominator = 2,
                                secondaryUnit = "tasse",
                                equivalenceFormat = "paren",
                                proseTemplate = "{qty} de lait"
                            })
                    ])
                ])
            ]);

        var projOrig = CookingStepProjection.Read(content, null);
        Assert.Equal(text, projOrig.Sections[0].Steps[0].Text);

        var proj6 = CookingStepProjection.Read(content, 6);
        Assert.Equal("Ajouter 187,5 ml (3/4 tasse) de lait.", proj6.Sections[0].Steps[0].Text);
    }

    [Theory]
    [InlineData("Préchauffer le four à 450°F.", "450°F", "inline_quantity", "°F")]
    [InlineData("Cuire 4 à 6 min à feu moyen.", "4 à 6 min", "inline_quantity", "min")]
    [InlineData("Chauffer une poêle de 18 cm (7 po).", "18 cm", "inline_quantity", "cm")]
    [InlineData("Add 10 cups water to a large pot (use same for 4 ppl).", "10 cups", "inline_quantity", "cups")]
    [InlineData("Pour chaque crêpe, verser environ 60 ml (1/4 tasse) de pâte.", "60 ml", "inline_quantity", "ml")]
    [InlineData("Ajouter un filet d'huile dans la poêle.", "un filet d'huile", "pantry_dose", "")]
    [InlineData("Séparer les bulbes d'oignons verts des tiges.", "bulbes d'oignons verts", "omitted_amount", "")]
    [InlineData("Stir in half the reserved pasta water.", "half the reserved pasta water", "fraction", "")]
    public void SafetyGuards_RejectUnsafeScalableBindings(string text, string quote, string role, string unit)
    {
        var rowId = Guid.NewGuid();
        var start = text.IndexOf(quote, StringComparison.Ordinal);
        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [Line(rowId, "Ingredient", null, null)],
            [
                new(SectionId, "Cook",
                [
                    new(StepId, text, "text",
                    [
                        V3Binding(rowId, role, start, start + quote.Length, quote,
                            new { numerator = 1, denominator = 1, proseUnit = unit, proseTemplate = "{qty}" })
                    ])
                ])
            ]);

        var proj4 = CookingStepProjection.Read(content, 4);
        Assert.Equal(text, proj4.Sections[0].Steps[0].Text);
        Assert.Equal(0, proj4.ValidatedUses);
        Assert.Equal(1, proj4.UncertainUses);
    }

    [Fact]
    public void SafetyGuard_RejectsHeadNounOnionCrossWire()
    {
        var yellowOnionId = Guid.NewGuid();
        const string text = "Parsemer d'oignons verts.";
        const string quote = "oignons verts";
        var start = text.IndexOf(quote, StringComparison.Ordinal);

        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [Line(yellowOnionId, "Oignon jaune", "1", null)],
            [
                new(SectionId, "Garnish",
                [
                    new(StepId, text, "text",
                    [
                        V3Binding(yellowOnionId, "mention", start, start + quote.Length, quote, new { })
                    ])
                ])
            ]);

        var proj = CookingStepProjection.Read(content, 4);
        Assert.Equal(0, proj.ValidatedUses);
        Assert.Equal(1, proj.UncertainUses);
    }

    [Fact]
    public void RationalConservation_RejectsOverAllocatedSharesAcrossSteps()
    {
        var spiceId = Guid.NewGuid();
        var step2Id = Guid.NewGuid();
        const string s1 = "Add the spices.";
        const string s2 = "Add remaining spices.";

        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [Line(spiceId, "Épices", "10", "g")],
            [
                new(SectionId, "Cook",
                [
                    new(StepId, s1, "text",
                    [
                        V3Binding(spiceId, "fraction", 4, 14, "the spices",
                            new { shareNumerator = 2, shareDenominator = 3 })
                    ]),
                    new(step2Id, s2, "text",
                    [
                        JsonSerializer.SerializeToElement(new
                        {
                            id = Guid.NewGuid(),
                            ingredientLineId = spiceId,
                            stepId = step2Id,
                            validatedContentRevision = "content",
                            validatedTextRevision = "text",
                            span = new { start = 4, end = 20, expectedText = "remaining spices" },
                            role = "remainder",
                            payload = new { shareNumerator = 1, shareDenominator = 2 },
                            status = "validated"
                        })
                    ])
                ])
            ]);

        var proj = CookingStepProjection.Read(content, 4);
        Assert.Equal(s1, proj.Sections[0].Steps[0].Text);
        Assert.Equal(s2, proj.Sections[0].Steps[1].Text);
        Assert.Equal(0, proj.ValidatedUses);
    }

    [Fact]
    public void Gate3AdaptiveMarginalia_PromotesWhenDenseOrBeforeParenthetical_AndCorrelatesStepNumbers()
    {
        var a = Guid.NewGuid();
        var b = Guid.NewGuid();
        var c = Guid.NewGuid();
        var d = Guid.NewGuid();
        var e = Guid.NewGuid();
        const string denseText = "Ajouter le vinaigre, les épices, l'ail (omettre pour plus doux), le chou et la sauce.";

        JsonElement Omit(Guid rowId, string quote)
        {
            var start = denseText.IndexOf(quote, StringComparison.Ordinal);
            return V3Binding(rowId, "omitted_amount", start, start + quote.Length, quote,
                new { shareNumerator = 1, shareDenominator = 1 });
        }

        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [
                Line(a, "Vinaigre", "30", "ml"),
                Line(b, "Épices", "12", "g"),
                Line(c, "Ail", "1", null),
                Line(d, "Chou", "150", "g"),
                Line(e, "Sel", null, null)
            ],
            [
                new(SectionId, "Prep",
                [
                    new(StepId, denseText, "text",
                    [
                        Omit(a, "le vinaigre"),
                        Omit(b, "les épices"),
                        Omit(c, "l'ail"),
                        Omit(d, "le chou")
                    ])
                ])
            ]);

        var proj = CookingStepProjection.Read(content, 4);
        var step = proj.Sections[0].Steps[0];
        Assert.Equal(denseText, step.Text);
        Assert.NotNull(step.Marginalia);
        Assert.StartsWith("↳ ", step.Marginalia, StringComparison.Ordinal);
        Assert.Contains("vinaigre: 60 ml", step.Marginalia, StringComparison.Ordinal);
        Assert.Contains("chou: 300 g", step.Marginalia, StringComparison.Ordinal);

        var lines = SupperIngredientProjection.Read(
            new Recipe
            {
                Id = RecipeId,
                Servings = 2,
                StructuredContent = JsonSerializer.Serialize(content, StructuredRecipeFormatting.Json)
            },
            4);
        Assert.Equal([1], lines[0].StepNumbers);
        Assert.Empty(lines[4].StepNumbers);
    }

    [Fact]
    public void CorrelateIngredientSteps_IncludesEarlierMentionPrepStepWithLaterConsumingStep()
    {
        var garlicId = Guid.NewGuid();
        var parsleyId = Guid.NewGuid();
        var saltId = Guid.NewGuid();
        var step1Id = Guid.NewGuid();
        var step2Id = Guid.NewGuid();
        const string step1Text = "Chop the garlic and garnish with parsley.";
        const string step2Text = "Add the garlic to the pan.";

        var content = new StructuredRecipeContent(
            3, "content", "source", 2,
            [
                Line(garlicId, "Garlic", "2", "cloves"),
                Line(parsleyId, "Parsley", null, null),
                Line(saltId, "Salt", null, null)
            ],
            [
                new(SectionId, "Cook",
                [
                    new(step1Id, step1Text, "text",
                    [
                        V3Binding(garlicId, "mention",
                            step1Text.IndexOf("the garlic", StringComparison.Ordinal),
                            step1Text.IndexOf("the garlic", StringComparison.Ordinal) + "the garlic".Length,
                            "the garlic",
                            new { },
                            step1Id),
                        V3Binding(parsleyId, "mention",
                            step1Text.IndexOf("parsley", StringComparison.Ordinal),
                            step1Text.IndexOf("parsley", StringComparison.Ordinal) + "parsley".Length,
                            "parsley",
                            new { },
                            step1Id)
                    ]),
                    new(step2Id, step2Text, "text",
                    [
                        V3Binding(garlicId, "omitted_amount",
                            step2Text.IndexOf("the garlic", StringComparison.Ordinal),
                            step2Text.IndexOf("the garlic", StringComparison.Ordinal) + "the garlic".Length,
                            "the garlic",
                            new { shareNumerator = 1, shareDenominator = 1 },
                            step2Id)
                    ])
                ])
            ]);

        var correlation = CookingStepProjection.CorrelateIngredientSteps(content);

        Assert.Equal([1, 2], correlation[garlicId]);
        Assert.Equal([1], correlation[parsleyId]);
        Assert.Empty(correlation[saltId]);
    }
}
