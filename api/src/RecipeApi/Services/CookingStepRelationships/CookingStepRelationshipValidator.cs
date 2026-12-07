using System.Text.Json;
using System.Text.Json.Nodes;
using static RecipeApi.Services.CookingStepRelationshipModels;

namespace RecipeApi.Services;

internal static class CookingStepRelationshipValidator
{
    // Called at the fresh-publication fence. Independently derive every expected
    // relationship from captured facts; supplied IDs/status/evidence are not proof.
    internal static void ValidateFresh(StructuredRecipeContent content)
    {
        var stripped = content with
        {
            InstructionSections = content.InstructionSections.Select(section => section with
            { Steps = section.Steps.Select(step => step with { Bindings = [] }).ToArray() }).ToArray()
        };
        var expected = CookingStepRelationshipProducer.Discover(stripped).InstructionSections.SelectMany(x => x.Steps).ToArray();
        var actual = content.InstructionSections.SelectMany(x => x.Steps).ToArray();
        var ids = new Dictionary<Guid, Guid>();
        var groups = new Dictionary<Guid, Guid>();
        var groupSources = new Dictionary<Guid, Guid>();
        for (var index = 0; index < actual.Length; index++)
        {
            // Missing independent proof remains a readable fallback. A supplied
            // allocation graph must include every referenced member below.
            if (actual[index].Bindings.Count > expected[index].Bindings.Count)
                throw new InvalidDataException("Fresh relationship evidence differs from saved original facts.");
            for (var use = 0; use < actual[index].Bindings.Count; use++)
            {
                var binding = Read(actual[index].Bindings[use]);
                var proof = Read(expected[index].Bindings[use])!;
                if (binding is null || binding.Id == Guid.Empty || !ids.TryAdd(binding.Id, proof.Id))
                    throw new InvalidDataException("Fresh relationship identity is invalid.");
                if (binding.Payload?.AllocationGroup is { } suppliedGroup && proof.Payload.AllocationGroup is { } expectedGroup)
                {
                    if (suppliedGroup.Id == Guid.Empty || groups.TryGetValue(suppliedGroup.Id, out var mapped) && mapped != expectedGroup.Id ||
                        groupSources.TryGetValue(expectedGroup.Id, out var source) && source != suppliedGroup.Id)
                        throw new InvalidDataException("Fresh relationship allocation identity is inconsistent.");
                    groups[suppliedGroup.Id] = expectedGroup.Id;
                    groupSources[expectedGroup.Id] = suppliedGroup.Id;
                }
            }
        }
        for (var index = 0; index < actual.Length; index++)
        {
            for (var use = 0; use < actual[index].Bindings.Count; use++)
            {
                var proof = Read(expected[index].Bindings[use])!;
                var binding = Read(actual[index].Bindings[use])!;
                if (binding.Payload?.AllocationGroup is { } groupProof &&
                    (groupProof.BindingIds is null || groupProof.BindingIds.Any(member => !ids.ContainsKey(member))) ||
                    binding.Payload?.Predecessors is { } predecessors && predecessors.Any(member => !ids.ContainsKey(member)) ||
                    binding.Payload?.AllocationGroupId is { } allocationId && !groups.ContainsKey(allocationId) ||
                    binding.Payload?.CountBindingId is { } countId && !ids.ContainsKey(countId))
                    throw new InvalidDataException("Fresh relationship allocation references are missing.");
                var supplied = JsonNode.Parse(actual[index].Bindings[use].GetRawText()) as JsonObject;
                if (supplied is null) throw new InvalidDataException("Fresh relationship evidence is invalid.");
                RewriteId(supplied, "id", ids);
                if (supplied["payload"] is JsonObject payload)
                {
                    RewriteId(payload, "allocationGroupId", groups);
                    RewriteId(payload, "countBindingId", ids);
                    RewriteIds(payload["predecessors"], ids);
                    if (payload["allocationGroup"] is JsonObject group)
                    {
                        RewriteId(group, "id", groups);
                        RewriteIds(group["bindingIds"], ids);
                    }
                }
                if (!JsonElement.DeepEquals(JsonSerializer.SerializeToElement(supplied, Json), Write(proof)))
                    throw new InvalidDataException("Fresh relationship evidence is not independently validated.");
            }
        }
    }

    // Opaque newly created IDs are recorded facts, not semantic proof. Historical
    // V2 derivation supplies them at the exact same allocation sites while every
    // relationship field and graph edge is still independently reconstructed.
    internal static StructuredRecipeContent DiscoverRecorded(StructuredRecipeContent content, StructuredRecipeContent previous,
        StructuredRecipeContent recorded)
    {
        var priorBindings = previous.InstructionSections.SelectMany(x => x.Steps).SelectMany(x => x.Bindings)
            .Where(Owned).Select(Read).Where(x => x is not null).Select(x => x!).ToArray();
        var reserved = previous.IngredientLines.Select(x => x.Id)
            .Concat(previous.InstructionSections.Select(x => x.Id))
            .Concat(previous.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id))
            .Concat(recorded.IngredientLines.Select(x => x.Id))
            .Concat(recorded.InstructionSections.Select(x => x.Id))
            .Concat(recorded.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id))
            .Concat(previous.InstructionSections.SelectMany(x => x.Steps).SelectMany(x => x.Bindings)
                .Where(raw => raw.ValueKind == JsonValueKind.Object && raw.TryGetProperty("id", out var id) && id.TryGetGuid(out _))
                .Select(raw => raw.GetProperty("id").GetGuid()))
            .Concat(priorBindings.Where(x => x.Payload?.AllocationGroup is not null).Select(x => x.Payload.AllocationGroup!.Id))
            .ToHashSet();
        var recordedBindings = recorded.InstructionSections.SelectMany(x => x.Steps).SelectMany(x => x.Bindings)
            .Where(Owned).Select(raw => Read(raw) ?? throw new InvalidDataException("Recorded relationship identity is malformed.")).ToArray();
        if (recordedBindings.Any(x => x.Id == Guid.Empty || x.Span is null)
            || recordedBindings.Select(x => x.Id).Distinct().Count() != recordedBindings.Length)
            throw new InvalidDataException("Recorded relationship identities are not unique.");
        var bindings = recordedBindings.ToDictionary(x => new CreationKey(x.StepId, x.IngredientLineId, x.Role, x.Span.Start, x.Span.End));
        var allocations = new Dictionary<CreationKey, Guid>();
        var owners = new Dictionary<Guid, CreationKey>();
        Guid Allocate(CreationKey key)
        {
            if (allocations.TryGetValue(key, out var retained)) return retained;
            var lookup = key.Kind == "allocationGroup" ? key with { Kind = "absolute" } : key;
            if (!bindings.TryGetValue(lookup, out var binding))
                throw new InvalidDataException("Recorded relationship allocation is absent.");
            var id = key.Kind == "allocationGroup" ? binding.Payload?.AllocationGroup?.Id ?? Guid.Empty : binding.Id;
            if (id == Guid.Empty || reserved.Contains(id) || !owners.TryAdd(id, key))
                throw new InvalidDataException("Recorded new relationship identity reuses another identity.");
            allocations.Add(key, id);
            return id;
        }
        return CookingStepRelationshipProducer.DiscoverWithIdentities(content, previous, Allocate);
    }

    private static void RewriteId(JsonObject node, string property, Dictionary<Guid, Guid> identities)
    {
        if (node[property] is JsonValue value && value.TryGetValue<Guid>(out var id) && identities.TryGetValue(id, out var replacement))
            node[property] = replacement;
    }

    private static void RewriteIds(JsonNode? node, Dictionary<Guid, Guid> identities)
    {
        if (node is not JsonArray array) return;
        for (var index = 0; index < array.Count; index++)
            if (array[index] is JsonValue value && value.TryGetValue<Guid>(out var id) && identities.TryGetValue(id, out var replacement))
                array[index] = replacement;
    }
}
