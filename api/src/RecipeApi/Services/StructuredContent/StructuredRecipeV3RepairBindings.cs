using System.Text.Json;
using System.Text.Json.Nodes;
using RecipeApi.Dto;
using RecipeApi.Utils;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static class StructuredRecipeV3RepairBindings
{
    internal static StructuredRecipeContent ApplyV3StepRepair(
        RecipePublicationFields captured,
        StructuredRecipeContent current,
        StructuredRecipeContent targetBase,
        string raw,
        StructuredRecipeContent? recorded)
    {
        var v3Generated = StructuredRecipeContentStore.PrepareFreshSource(captured.Id, raw, captured.SourceUrl).Content;
        var lineIdMap = MapGeneratedToTargetIngredientIds(v3Generated.IngredientLines, targetBase.IngredientLines);

        var sections = recorded is not null
            ? BuildRecordedSections(v3Generated, targetBase.ContentRevision, recorded, lineIdMap)
            : BuildPreservingSections(current, v3Generated, targetBase.ContentRevision, lineIdMap);

        var candidate = targetBase with
        {
            ContentSchemaVersion = Math.Max(targetBase.ContentSchemaVersion, v3Generated.ContentSchemaVersion),
            InstructionSections = sections
        };

        return candidate with
        {
            InstructionSections = candidate.InstructionSections.Select(section => section with
            {
                Steps = section.Steps.Select(step =>
                {
                    var stepBindings = step.Bindings.Select(ReadBinding).ToArray();
                    var eligible = step.Bindings
                        .Where(rawBinding =>
                        {
                            var b = ReadBinding(rawBinding);
                            return CookingStepBindingValidator.Eligible(candidate, step, b, stepBindings)
                                && CookingStepAllocationGroupResolver.GroupValid(candidate, b!);
                        })
                        .ToArray();
                    return step with { Bindings = eligible };
                }).ToArray()
            }).ToArray()
        };
    }

    private static RecipeInstructionSectionDto[] BuildRecordedSections(
        StructuredRecipeContent v3Generated,
        string targetContentRevision,
        StructuredRecipeContent recorded,
        IReadOnlyDictionary<Guid, Guid> lineIdMap)
    {
        var sectionIds = new Queue<Guid>(recorded.InstructionSections.Select(x => x.Id));
        var stepIds = new Queue<Guid>(recorded.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id));
        var revisions = new Queue<string>(recorded.InstructionSections.SelectMany(x => x.Steps).Select(x => x.TextRevision));

        var result = v3Generated.InstructionSections.Select(section =>
        {
            if (sectionIds.Count == 0)
                throw new InvalidDataException("Recorded instruction identities differ from selected source steps.");
            var secId = sectionIds.Dequeue();
            var steps = section.Steps.Select(step =>
            {
                if (stepIds.Count == 0 || revisions.Count == 0)
                    throw new InvalidDataException("Recorded instruction identities differ from selected source steps.");
                var nextStepId = stepIds.Dequeue();
                var nextRev = revisions.Dequeue();
                var rewritten = RewriteBindings(step.Bindings, lineIdMap, nextStepId, nextRev, targetContentRevision);
                return step with { Id = nextStepId, TextRevision = nextRev, Bindings = rewritten };
            }).ToArray();
            return section with { Id = secId, Steps = steps };
        }).ToArray();

        if (sectionIds.Count != 0 || stepIds.Count != 0 || revisions.Count != 0)
            throw new InvalidDataException("Recorded instruction identities differ from selected source steps.");

        return result;
    }

    private static RecipeInstructionSectionDto[] BuildPreservingSections(
        StructuredRecipeContent current,
        StructuredRecipeContent v3Generated,
        string targetContentRevision,
        IReadOnlyDictionary<Guid, Guid> lineIdMap)
    {
        var oldSteps = current.InstructionSections.SelectMany(x => x.Steps).ToArray();
        var newSteps = v3Generated.InstructionSections.SelectMany(x => x.Steps).ToArray();

        return v3Generated.InstructionSections.Select(section =>
        {
            var matching = current.InstructionSections.Where(x => x.Name == section.Name).ToArray();
            var reuseSection = matching.Length == 1 && v3Generated.InstructionSections.Count(x => x.Name == section.Name) == 1;
            var secId = reuseSection ? matching[0].Id : section.Id;

            var steps = section.Steps.Select(step =>
            {
                var same = oldSteps.Where(x => x.Text == step.Text).ToArray();
                var reuseStep = same.Length == 1 && newSteps.Count(x => x.Text == step.Text) == 1;
                var nextStepId = reuseStep ? same[0].Id : step.Id;
                var nextRev = reuseStep ? same[0].TextRevision : step.TextRevision;
                var rewritten = RewriteBindings(step.Bindings, lineIdMap, nextStepId, nextRev, targetContentRevision);
                return step with { Id = nextStepId, TextRevision = nextRev, Bindings = rewritten };
            }).ToArray();

            return section with { Id = secId, Steps = steps };
        }).ToArray();
    }

    private static JsonElement[] RewriteBindings(
        IReadOnlyList<JsonElement> bindings,
        IReadOnlyDictionary<Guid, Guid> lineIdMap,
        Guid stepId,
        string stepTextRevision,
        string contentRevision)
    {
        var result = new List<JsonElement>(bindings.Count);
        foreach (var raw in bindings)
        {
            var parsed = ReadBinding(raw);
            if (parsed is null || !lineIdMap.TryGetValue(parsed.IngredientLineId, out var targetLineId))
                continue;

            var node = JsonNode.Parse(raw.GetRawText()) as JsonObject;
            if (node is null) continue;
            node["ingredientLineId"] = targetLineId;
            node["stepId"] = stepId;
            node["validatedTextRevision"] = stepTextRevision;
            node["validatedContentRevision"] = contentRevision;
            result.Add(JsonSerializer.SerializeToElement(node, Json));
        }
        return [.. result];
    }

    private static Dictionary<Guid, Guid> MapGeneratedToTargetIngredientIds(
        IReadOnlyList<RecipeIngredientLineDto> generated,
        IReadOnlyList<RecipeIngredientLineDto> targets)
    {
        var map = new Dictionary<Guid, Guid>();
        var claimedTargets = new HashSet<Guid>();
        var claimedGen = new HashSet<Guid>();

        foreach (var gen in generated)
        {
            var exact = targets.FirstOrDefault(t => t.Id == gen.Id && claimedTargets.Add(t.Id));
            if (exact is not null)
            {
                map[gen.Id] = exact.Id;
                claimedGen.Add(gen.Id);
            }
        }

        MatchUniqueByKey(generated, targets, claimedGen, claimedTargets, map, l => l.Shopping.Name.Trim(), StringComparer.OrdinalIgnoreCase);
        MatchUniqueByKey(generated, targets, claimedGen, claimedTargets, map, l => IngredientNormalizer.Normalize(l.Shopping.Name), StringComparer.OrdinalIgnoreCase);
        MatchUniqueByKey(generated, targets, claimedGen, claimedTargets, map, l => l.Description.Trim(), StringComparer.OrdinalIgnoreCase);

        return map;
    }

    private static void MatchUniqueByKey(
        IReadOnlyList<RecipeIngredientLineDto> generated,
        IReadOnlyList<RecipeIngredientLineDto> targets,
        HashSet<Guid> claimedGen,
        HashSet<Guid> claimedTargets,
        Dictionary<Guid, Guid> map,
        Func<RecipeIngredientLineDto, string> keySelector,
        StringComparer comparer)
    {
        var remainingTargets = targets
            .Where(t => !claimedTargets.Contains(t.Id))
            .Select(t => (Line: t, Key: keySelector(t)))
            .Where(x => !string.IsNullOrWhiteSpace(x.Key))
            .GroupBy(x => x.Key, comparer)
            .Where(g => g.Count() == 1)
            .ToDictionary(g => g.Key, g => g.Single().Line, comparer);

        var remainingGen = generated
            .Where(g => !claimedGen.Contains(g.Id))
            .Select(g => (Line: g, Key: keySelector(g)))
            .Where(x => !string.IsNullOrWhiteSpace(x.Key))
            .GroupBy(x => x.Key, comparer)
            .Where(g => g.Count() == 1)
            .ToArray();

        foreach (var group in remainingGen)
        {
            if (remainingTargets.TryGetValue(group.Key, out var target) && claimedTargets.Add(target.Id))
            {
                var gen = group.Single().Line;
                map[gen.Id] = target.Id;
                claimedGen.Add(gen.Id);
            }
        }
    }
}
