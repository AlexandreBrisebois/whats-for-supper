using System.Text.Json;
using System.Text.Json.Nodes;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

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

    public static IReadOnlyDictionary<Guid, int[]> CorrelateIngredientSteps(StructuredRecipeContent content)
    {
        var consuming = new Dictionary<Guid, SortedSet<int>>();
        var mentions = new Dictionary<Guid, SortedSet<int>>();
        var stepNumber = 0;

        foreach (var section in content.InstructionSections)
        {
            foreach (var step in section.Steps)
            {
                if (string.IsNullOrWhiteSpace(step.Text)) continue;
                stepNumber++;
                var bindings = step.Bindings.Select(ReadBinding).ToArray();
                foreach (var binding in bindings)
                {
                    if (!CookingStepBindingValidator.Eligible(content, step, binding, bindings))
                        continue;
                    var targetMap = binding!.Role == "mention" ? mentions : consuming;
                    if (!targetMap.TryGetValue(binding.IngredientLineId, out var set))
                    {
                        set = [];
                        targetMap[binding.IngredientLineId] = set;
                    }
                    set.Add(stepNumber);
                }
            }
        }

        var result = new Dictionary<Guid, int[]>(content.IngredientLines.Count);
        foreach (var line in content.IngredientLines)
        {
            if (consuming.TryGetValue(line.Id, out var steps) && steps.Count > 0)
                result[line.Id] = [.. steps];
            else if (mentions.TryGetValue(line.Id, out var mentionSteps) && mentionSteps.Count > 0)
                result[line.Id] = [.. mentionSteps];
            else
                result[line.Id] = [];
        }
        return result;
    }

    public static StructuredRecipeContent Revalidate(StructuredRecipeContent before, StructuredRecipeContent after)
    {
        var revalidated = after with
        {
            InstructionSections = after.InstructionSections.Select(section => section with
            {
                Steps = section.Steps.Select(step =>
                {
                    var prior = before.InstructionSections.SelectMany(x => x.Steps).SingleOrDefault(x => x.Id == step.Id);
                    if (prior is null || prior.Text != step.Text || prior.TextRevision != step.TextRevision ||
                        (after.ContentSchemaVersion < 3 && before.SourceRevision != after.SourceRevision))
                    {
                        return after.ContentSchemaVersion >= 3 ? step with { Bindings = [] } : step;
                    }

                    var priorBindings = prior.Bindings.Select(ReadBinding).ToArray();
                    var stepRevalidated = step.Bindings
                        .Select(raw => RevalidateBinding(before, after, prior, priorBindings, raw))
                        .Where(raw =>
                        {
                            if (after.ContentSchemaVersion < 3) return true;
                            var b = ReadBinding(raw);
                            return b is not null && b.ValidatedContentRevision == after.ContentRevision;
                        })
                        .ToArray();
                    return step with { Bindings = stepRevalidated };
                }).ToArray()
            }).ToArray()
        };

        if (revalidated.ContentSchemaVersion < 3)
            return revalidated;

        return revalidated with
        {
            InstructionSections = revalidated.InstructionSections.Select(section => section with
            {
                Steps = section.Steps.Select(step =>
                {
                    var stepBindings = step.Bindings.Select(ReadBinding).ToArray();
                    var eligible = step.Bindings
                        .Where(raw =>
                        {
                            var b = ReadBinding(raw);
                            return CookingStepBindingValidator.Eligible(revalidated, step, b, stepBindings)
                                && CookingStepAllocationGroupResolver.GroupValid(revalidated, b!);
                        })
                        .ToArray();
                    return step with { Bindings = eligible };
                }).ToArray()
            }).ToArray()
        };
    }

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
