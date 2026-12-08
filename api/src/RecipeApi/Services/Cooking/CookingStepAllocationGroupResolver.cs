using System.Text.Json;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static class CookingStepAllocationGroupResolver
{
    internal static bool GroupValid(StructuredRecipeContent content, Binding binding) =>
        binding.Payload.TryGetProperty("allocationGroup", out _)
            ? binding.Role != "perItem" && ResolveGroup(content, binding) is not null
            : binding.Role != "remainder";

    // Membership is explicit and closed. A terminal remainder is total minus its
    // exact ordered predecessors, never a sum inferred from ingredient mentions.
    internal static Dictionary<Guid, GroceryQuantity>? ResolveGroup(StructuredRecipeContent content, Binding binding)
    {
        var group = ReadGroup(binding);
        if (group is not { Id: var id, Exhaustive: true, BindingIds: { Length: > 0 } ids } ||
            id == Guid.Empty || ids.Distinct().Count() != ids.Length || !ids.Contains(binding.Id))
            return null;

        var all = content.InstructionSections.SelectMany(section => section.Steps)
            .SelectMany(step => step.Bindings.Select(ReadBinding).Select(use => (Step: step, Use: use))).ToArray();
        if (!all.Where(x => ReadGroup(x.Use)?.Id == id).Select(x => x.Use!.Id).SequenceEqual(ids))
            return null;

        var row = content.IngredientLines.Single(x => x.Id == binding.IngredientLineId);
        if (!QuantityMath.IsCanonical(row.Amount)) return null;

        var amounts = new Dictionary<Guid, GroceryQuantity>();
        var sum = QuantityMath.Parse("0");
        var fractions = QuantityMath.Parse("0");
        var absolutes = QuantityMath.Parse("0");

        for (var index = 0; index < ids.Length; index++)
        {
            var matches = all.Where(x => x.Use?.Id == ids[index]).ToArray();
            if (matches.Length != 1) return null;
            var (step, use) = matches[0];
            if (!IsValidGroupMember(content, step, use, id, ids, row.Id)) return null;

            if (use!.Role == "remainder")
            {
                var remainder = ResolveRemainder(id, ids, index, row, use, fractions, absolutes);
                if (remainder is null) return null;
                amounts[use.Id] = remainder;
                return amounts;
            }

            var amount = CookingStepBindingValidator.OriginalUse(row, use);
            if (!QuantityMath.IsCanonical(amount)) return null;
            amounts[use.Id] = amount!;

            if (use.Role == "fraction")
            {
                var fraction = use.Payload.GetProperty("fraction").Deserialize<GroceryRational>(Json)!;
                fractions = QuantityMath.Add(fractions, new("scalar", fraction));
                if (fractions is null) return null;
            }
            else
            {
                if (amount!.Kind != "scalar") return null;
                absolutes = QuantityMath.Add(absolutes, amount);
                if (absolutes is null) return null;
            }

            sum = QuantityMath.Add(sum, amount);
            if (sum is null) return null;
        }

        return row.Amount is { Kind: "scalar" } && sum == row.Amount ? amounts : null;
    }

    private static bool IsValidGroupMember(StructuredRecipeContent content, RecipeInstructionStepDto step, Binding? use,
        Guid groupId, Guid[] ids, Guid rowId)
    {
        var proof = ReadGroup(use);
        return use is not null && use.Role is not ("perItem" or "fixed") && proof is not null &&
            proof.Id == groupId && proof.Exhaustive && proof.BindingIds is not null &&
            proof.BindingIds.SequenceEqual(ids) && use.IngredientLineId == rowId &&
            CookingStepBindingValidator.Eligible(content, step, use, step.Bindings.Select(ReadBinding).ToArray()) &&
            (use.Role != "whole" || ids.Length == 1);
    }

    private static GroceryQuantity? ResolveRemainder(Guid groupId, Guid[] ids, int index,
        RecipeIngredientLineDto row, Binding use, GroceryQuantity? fractions, GroceryQuantity? absolutes)
    {
        try
        {
            if (index == 0 || index != ids.Length - 1 ||
                !use.Payload.TryGetProperty("allocationGroupId", out var rawGroupId) || rawGroupId.GetGuid() != groupId ||
                !use.Payload.TryGetProperty("predecessors", out var predecessors) ||
                predecessors.Deserialize<Guid[]>(Json) is not { } prior || !prior.SequenceEqual(ids.Take(index)))
                return null;
        }
        catch (Exception error) when (error is JsonException or InvalidOperationException or FormatException)
        {
            return null;
        }

        // Fractions share the canonical total. Subtract that coefficient
        // first, then known scalar uses: no independent interval subtraction.
        var coefficient = QuantityMath.SubtractScalar(QuantityMath.Parse("1"), fractions);
        return coefficient is null
            ? null
            : QuantityMath.SubtractScalar(QuantityMath.Multiply(row.Amount, coefficient.Value!), absolutes);
    }
}
