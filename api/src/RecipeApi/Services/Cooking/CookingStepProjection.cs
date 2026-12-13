using System.Text.Json;
using System.Text.Json.Nodes;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

/// <summary>Substitutes only confirmed revision-bound spans. It never discovers uses or contributes grocery demand.</summary>
public static class CookingStepProjection
{
    public static InstructionProjectionDto Read(StructuredRecipeContent content, int? target)
    {
        var valid = 0;
        var uncertain = 0;
        var sections = content.InstructionSections.Select(section =>
        {
            var projectedSteps = section.Steps.Select(step =>
            {
                var (projectedStep, stepValid, stepUncertain) = CookingStepTextProjector.ProjectStep(content, step, target);
                valid += stepValid;
                uncertain += stepUncertain;
                return projectedStep;
            }).ToArray();
            return new InstructionProjectionSectionDto(section.Id, section.Name, projectedSteps);
        }).ToArray();

        return new(sections, valid, uncertain);
    }

    // Only a previously proved use may cross an ingredient-total edit. Changing its
    // identity, unit, policy, package, source or wording leaves the old proof stale.
    public static StructuredRecipeContent Revalidate(StructuredRecipeContent before, StructuredRecipeContent after) => after with
    {
        InstructionSections = after.InstructionSections.Select(section => section with
        {
            Steps = section.Steps.Select(step =>
            {
                var prior = before.InstructionSections.SelectMany(x => x.Steps).SingleOrDefault(x => x.Id == step.Id);
                if (prior is null || prior.Text != step.Text || prior.TextRevision != step.TextRevision ||
                    before.SourceRevision != after.SourceRevision)
                    return step;

                var priorBindings = prior.Bindings.Select(ReadBinding).ToArray();
                return step with
                {
                    Bindings = step.Bindings.Select(raw => RevalidateBinding(before, after, prior, priorBindings, raw)).ToArray()
                };
            }).ToArray()
        }).ToArray()
    };

    private static JsonElement RevalidateBinding(StructuredRecipeContent before, StructuredRecipeContent after,
        RecipeInstructionStepDto prior, Binding?[] priorBindings, JsonElement raw)
    {
        var binding = ReadBinding(raw);
        if (!CookingStepBindingValidator.Eligible(before, prior, binding, priorBindings) ||
            !CookingStepAllocationGroupResolver.GroupValid(before, binding!))
            return raw;

        var oldRow = before.IngredientLines.Single(x => x.Id == binding!.IngredientLineId);
        var newRow = after.IngredientLines.SingleOrDefault(x => x.Id == oldRow.Id);
        if (newRow is null || !SameRowDependencies(oldRow, newRow) ||
            !CookingStepBindingValidator.CountCanCarry(before, after, binding!))
            return raw;

        var node = JsonNode.Parse(raw.GetRawText())!;
        node["validatedContentRevision"] = after.ContentRevision;
        return JsonSerializer.SerializeToElement(node, Json);
    }
}
