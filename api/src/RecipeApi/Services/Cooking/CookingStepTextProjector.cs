using System.Globalization;
using System.Numerics;
using System.Text;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static class CookingStepTextProjector
{
    private sealed record ValidBindingOutcome(
        int OrigStart,
        int OrigEnd,
        string? ReplacementText,
        string Kind,
        int HighlightOffset,
        int HighlightLength);

    internal static (InstructionProjectionStepDto Step, int Valid, int Uncertain) ProjectStep(
        StructuredRecipeContent content, RecipeInstructionStepDto step, int? target)
    {
        var valid = 0;
        var uncertain = 0;
        var bindings = step.Bindings.Select(ReadBinding).ToArray();
        var outcomes = new List<ValidBindingOutcome>();

        foreach (var binding in bindings)
        {
            var (isValid, outcome) = EvaluateBinding(content, step, binding, bindings, target);
            if (!isValid || outcome is null)
            {
                uncertain++;
                continue;
            }
            valid++;
            outcomes.Add(outcome);
        }

        outcomes.Sort((a, b) => a.OrigStart.CompareTo(b.OrigStart));

        var builder = new StringBuilder();
        var projectedSpans = new List<InstructionProjectionSpanDto>(outcomes.Count);
        var originalSpans = new List<InstructionProjectionOriginalSpanDto>(outcomes.Count);
        var cursor = 0;
        var delta = 0;

        foreach (var outcome in outcomes)
        {
            if (outcome.OrigStart > cursor)
                builder.Append(step.Text, cursor, outcome.OrigStart - cursor);

            var shiftedStart = outcome.OrigStart + delta;
            if (outcome.ReplacementText is { } replacement)
            {
                builder.Append(replacement);
                var origLen = outcome.OrigEnd - outcome.OrigStart;
                delta += replacement.Length - origLen;
                cursor = outcome.OrigEnd;
                projectedSpans.Add(new InstructionProjectionSpanDto(
                    shiftedStart + outcome.HighlightOffset,
                    shiftedStart + outcome.HighlightOffset + outcome.HighlightLength,
                    outcome.Kind));
            }
            else
            {
                var origLen = outcome.OrigEnd - outcome.OrigStart;
                builder.Append(step.Text, outcome.OrigStart, origLen);
                cursor = outcome.OrigEnd;
                projectedSpans.Add(new InstructionProjectionSpanDto(
                    shiftedStart,
                    shiftedStart + origLen,
                    outcome.Kind));
            }

            originalSpans.Add(new InstructionProjectionOriginalSpanDto(outcome.OrigStart, outcome.OrigEnd));
        }

        if (cursor < step.Text.Length)
            builder.Append(step.Text, cursor, step.Text.Length - cursor);

        var text = builder.ToString();
        return (
            new InstructionProjectionStepDto(step.Id, step.TextRevision, step.Text, text, projectedSpans, originalSpans),
            valid,
            uncertain);
    }

    private static (bool IsValid, ValidBindingOutcome? Outcome) EvaluateBinding(
        StructuredRecipeContent content, RecipeInstructionStepDto step, Binding? binding, Binding?[] bindings, int? target)
    {
        if (!CookingStepBindingValidator.Eligible(content, step, binding, bindings) ||
            !CookingStepAllocationGroupResolver.GroupValid(content, binding!))
            return (false, null);

        var row = content.IngredientLines.Single(x => x.Id == binding!.IngredientLineId);
        if (binding!.Role == "perItem")
        {
            var count = CookingStepBindingValidator.CountProof(content, binding)!.Value.Row.Amount;
            var canScale = target is null || (content.Servings is > 0 &&
                QuantityMath.Scale(count, target.Value, content.Servings.Value) is not null);
            return canScale
                ? (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start))
                : (false, null);
        }

        if (binding.Role == "fixed")
            return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start));

        var amount = binding.Role == "remainder"
            ? CookingStepAllocationGroupResolver.ResolveGroup(content, binding)![binding.Id]
            : CookingStepBindingValidator.OriginalUse(row, binding);
        var scaled = target is null || row.Scaling == "fixed" ? amount
            : content.Servings is > 0 ? QuantityMath.Scale(amount, target.Value, content.Servings.Value) : null;
        if (scaled is null) return (false, null);

        var isScaled = target is not null && target != content.Servings && row.Scaling != "fixed";
        var kind = isScaled ? "scaled" : "unscaled";

        if (binding.Role == "fraction")
        {
            if (ReadAnnotation(binding) is not { } annotation)
                return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start));
            var annotated = StructuredRecipeContentStore.Render(
                row with { Amount = scaled, AmountText = AnnotationAmount(scaled), Description = "" }).TrimEnd();
            return (true, new ValidBindingOutcome(annotation.Start, annotation.End, annotated, kind, 0, annotated.Length));
        }

        var rendered = StructuredRecipeContentStore.Render(
            row with { Amount = scaled, AmountText = null, Description = "" }).TrimEnd();
        if (binding.Role == "remainder")
        {
            var replacementText = $"{binding.Span.ExpectedText} ({rendered})";
            return (true, new ValidBindingOutcome(
                binding.Span.Start,
                binding.Span.End,
                replacementText,
                kind,
                binding.Span.ExpectedText.Length + 1,
                rendered.Length + 2));
        }

        return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, rendered, kind, 0, rendered.Length));
    }

    private static string? AnnotationAmount(GroceryQuantity quantity)
    {
        if (quantity is not { Kind: "scalar", Value: { } value }) return null;
        var denominator = BigInteger.Parse(value.D);
        var integer = BigInteger.DivRem(BigInteger.Parse(value.N), denominator, out var remainder);
        if (remainder.IsZero) return integer.ToString(CultureInfo.InvariantCulture);

        var digits = new StringBuilder();
        while (!remainder.IsZero && digits.Length < 256)
        {
            var digit = BigInteger.DivRem(remainder * 10, denominator, out remainder);
            digits.Append((char)('0' + (int)digit));
        }

        return remainder.IsZero
            ? integer.ToString(CultureInfo.InvariantCulture) + "." + digits
            : null;
    }
}
