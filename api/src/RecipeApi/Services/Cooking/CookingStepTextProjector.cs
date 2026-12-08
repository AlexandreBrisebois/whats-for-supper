using System.Globalization;
using System.Numerics;
using System.Text;
using RecipeApi.Dto;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static class CookingStepTextProjector
{
    internal static (InstructionProjectionStepDto Step, int Valid, int Uncertain) ProjectStep(
        StructuredRecipeContent content, RecipeInstructionStepDto step, int? target)
    {
        var valid = 0;
        var uncertain = 0;
        var bindings = step.Bindings.Select(ReadBinding).ToArray();
        var replacements = new List<(int Start, int End, string Text)>();

        foreach (var binding in bindings)
        {
            var (isValid, replacement) = EvaluateBinding(content, step, binding, bindings, target);
            if (!isValid)
            {
                uncertain++;
                continue;
            }
            valid++;
            if (replacement is { } item) replacements.Add(item);
        }

        var text = step.Text;
        foreach (var replacement in replacements.OrderByDescending(x => x.Start))
            text = text[..replacement.Start] + replacement.Text + text[replacement.End..];

        return (new InstructionProjectionStepDto(step.Id, step.TextRevision, step.Text, text), valid, uncertain);
    }

    private static (bool IsValid, (int Start, int End, string Text)? Replacement) EvaluateBinding(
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
            return (canScale, null); // Fixed dose and per-item prose remain byte-for-byte original.
        }

        // A fixed use owns its original amount and wording independently of the
        // ingredient row policy and serving basis. It never adds demand.
        if (binding.Role == "fixed") return (true, null);

        var amount = binding.Role == "remainder"
            ? CookingStepAllocationGroupResolver.ResolveGroup(content, binding)![binding.Id]
            : CookingStepBindingValidator.OriginalUse(row, binding);
        var scaled = target is null || row.Scaling == "fixed" ? amount
            : content.Servings is > 0 ? QuantityMath.Scale(amount, target.Value, content.Servings.Value) : null;
        if (scaled is null) return (false, null);

        // Relative wording is already the correct instruction at every target.
        // Replace an existing proved numeric annotation only; never invent one.
        if (binding.Role == "fraction")
        {
            if (ReadAnnotation(binding) is not { } annotation) return (true, null);
            var annotated = StructuredRecipeContentStore.Render(
                row with { Amount = scaled, AmountText = AnnotationAmount(scaled), Description = "" }).TrimEnd();
            return (true, (annotation.Start, annotation.End, annotated));
        }

        var rendered = StructuredRecipeContentStore.Render(
            row with { Amount = scaled, AmountText = null, Description = "" }).TrimEnd();
        var replacementText = binding.Role == "remainder" ? $"{binding.Span.ExpectedText} ({rendered})" : rendered;
        return (true, (binding.Span.Start, binding.Span.End, replacementText));
    }

    // Annotated halves preserve exact arithmetic. Prefer a finite decimal only
    // when division terminates within the supported source-token bound; otherwise
    // retain the existing rational rendering without rounding.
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
