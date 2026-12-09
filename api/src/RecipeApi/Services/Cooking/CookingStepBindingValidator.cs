using System.Numerics;
using System.Text.Json;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static class CookingStepBindingValidator
{
    internal static bool Eligible(StructuredRecipeContent content, RecipeInstructionStepDto step, Binding? binding, Binding?[] bindings) =>
        Valid(content, step, binding) && bindings.Count(x => x?.Id == binding!.Id) == 1 &&
        !bindings.Any(x => x?.Id != binding!.Id && Overlap(binding!, x));

    internal static bool Valid(StructuredRecipeContent content, RecipeInstructionStepDto step, Binding? binding)
    {
        if (binding is not { Span: { } span, Status: "validated" } || binding.Id == Guid.Empty ||
            binding.Payload.ValueKind != JsonValueKind.Object || binding.StepId != step.Id ||
            binding.ValidatedContentRevision != content.ContentRevision ||
            binding.ValidatedTextRevision != step.TextRevision || span.End <= span.Start ||
            !Boundary(step.Text, span.Start) || !Boundary(step.Text, span.End) ||
            step.Text[span.Start..span.End] != span.ExpectedText ||
            content.IngredientLines.Count(x => x.Id == binding.IngredientLineId) != 1)
            return false;

        var row = content.IngredientLines.Single(x => x.Id == binding.IngredientLineId);
        return binding.Role switch
        {
            "whole" => row.Amount is not null && QuantityMath.IsCanonical(row.Amount),
            "fraction" => FractionAmount(row, binding) is not null && AnnotationValid(step, binding),
            "remainder" => true,
            "perItem" => HasUniqueBindingId(content, binding.Id) && DoseValid(row, binding) && CountProof(content, binding) is not null,
            "fixed" => !binding.Payload.TryGetProperty("allocationGroup", out _) &&
                !binding.Payload.TryGetProperty("allocationGroupId", out _) &&
                HasUniqueBindingId(content, binding.Id) && ValidAmountAndUnit(row, binding),
            "absolute" => ValidAmountAndUnit(row, binding),
            _ => false
        };
    }

    internal static GroceryQuantity? OriginalUse(RecipeIngredientLineDto row, Binding binding) => binding.Role switch
    {
        "whole" => row.Amount,
        "fraction" => FractionAmount(row, binding),
        _ => binding.Payload.GetProperty("amount").Deserialize<GroceryQuantity>(Json)
    };

    internal static GroceryQuantity? FractionAmount(RecipeIngredientLineDto row, Binding binding)
    {
        try
        {
            if (!binding.Payload.TryGetProperty("fraction", out var raw) ||
                raw.Deserialize<GroceryRational>(Json) is not { } fraction ||
                !QuantityMath.IsCanonical(new("scalar", fraction)) ||
                BigInteger.Parse(fraction.N) > BigInteger.Parse(fraction.D))
                return null;
            return QuantityMath.Multiply(row.Amount, fraction);
        }
        catch (JsonException) { return null; }
    }

    // The explicit link proves item-count meaning. Do not infer it from a number,
    // unit label or nearby prose. Restrict this edge to a whole count: no cycles.
    internal static (RecipeInstructionStepDto Step, Binding Use, RecipeIngredientLineDto Row)? CountProof(
        StructuredRecipeContent content, Binding dose)
    {
        if (!dose.Payload.TryGetProperty("countBindingId", out var raw) || raw.ValueKind != JsonValueKind.String ||
            !raw.TryGetGuid(out var id) || id == Guid.Empty)
            return null;
        var matches = content.InstructionSections.SelectMany(x => x.Steps).SelectMany(step =>
            step.Bindings.Select(ReadBinding).Where(use => use?.Id == id).Select(use => (Step: step, Use: use!))).ToArray();
        if (matches.Length != 1) return null;
        var (step, use) = matches[0];
        if (use.Role != "whole" || use.IngredientLineId == dose.IngredientLineId ||
            !Eligible(content, step, use, step.Bindings.Select(ReadBinding).ToArray()) ||
            use.Payload.TryGetProperty("allocationGroup", out _))
            return null;
        var row = content.IngredientLines.Single(x => x.Id == use.IngredientLineId);
        return row is { Amount.Kind: "scalar", Scaling: "proportional" } ? (step, use, row) : null;
    }

    internal static bool CountCanCarry(StructuredRecipeContent before, StructuredRecipeContent after, Binding binding)
    {
        if (binding.Role != "perItem") return true;
        if (CountProof(before, binding) is not { } proof) return false;
        var step = after.InstructionSections.SelectMany(x => x.Steps).SingleOrDefault(x => x.Id == proof.Step.Id);
        var row = after.IngredientLines.SingleOrDefault(x => x.Id == proof.Row.Id);
        return step is not null && row is not null && step.Text == proof.Step.Text &&
            step.TextRevision == proof.Step.TextRevision && SameRowDependencies(proof.Row, row) &&
            row.Amount is { Kind: "scalar" } && QuantityMath.IsCanonical(row.Amount) &&
            step.Bindings.Count(raw => ReadBinding(raw)?.Id == proof.Use.Id &&
                proof.Step.Bindings.Any(old => JsonElement.DeepEquals(old, raw))) == 1;
    }

    private static bool HasUniqueBindingId(StructuredRecipeContent content, Guid id) =>
        content.InstructionSections.SelectMany(x => x.Steps).SelectMany(x => x.Bindings)
            .Select(ReadBinding).Count(x => x?.Id == id) == 1;

    private static bool ValidAmountAndUnit(RecipeIngredientLineDto row, Binding binding)
    {
        try
        {
            return binding.Payload.TryGetProperty("amount", out var amount) &&
                QuantityMath.IsCanonical(amount.Deserialize<GroceryQuantity>(Json)) &&
                binding.Payload.TryGetProperty("unit", out var unit) &&
                unit.Deserialize<RecipeUnitDto>(Json) == row.Unit;
        }
        catch (JsonException) { return false; }
    }

    private static bool DoseValid(RecipeIngredientLineDto row, Binding binding)
    {
        try
        {
            return binding.Payload.TryGetProperty("dose", out var dose) && dose.ValueKind == JsonValueKind.Object &&
                dose.TryGetProperty("amount", out var raw) &&
                raw.Deserialize<GroceryQuantity>(Json) is { Kind: "scalar" } amount &&
                QuantityMath.IsCanonical(amount) && dose.TryGetProperty("unit", out var unit) &&
                unit.Deserialize<RecipeUnitDto>(Json) is { } doseUnit && doseUnit == row.Unit;
        }
        catch (JsonException) { return false; }
    }

    private static bool AnnotationValid(RecipeInstructionStepDto step, Binding binding)
    {
        if (!binding.Payload.TryGetProperty("annotationSpan", out _)) return true;
        return ReadAnnotation(binding) is { } span && span.End > span.Start &&
            Boundary(step.Text, span.Start) && Boundary(step.Text, span.End) &&
            step.Text[span.Start..span.End] == span.ExpectedText && !SpanOverlap(binding.Span, span);
    }
}
