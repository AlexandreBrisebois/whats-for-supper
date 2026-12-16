using System.Globalization;
using System.Numerics;
using System.Text;
using System.Text.Json;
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
        int HighlightLength,
        int PrefixLength = 0);

    private sealed record V3NounAnnotation(
        Binding Binding,
        string SupplyName,
        string RenderedDose,
        string Kind,
        bool CollidesWithParenthetical);

    internal static (InstructionProjectionStepDto Step, int Valid, int Uncertain) ProjectStep(
        StructuredRecipeContent content, RecipeInstructionStepDto step, int? target)
    {
        var valid = 0;
        var uncertain = 0;
        var bindings = step.Bindings.Select(ReadBinding).ToArray();
        var outcomes = new List<ValidBindingOutcome>();
        var nounAnnotations = new List<V3NounAnnotation>();

        foreach (var binding in bindings)
        {
            if (IsV3NounAnnotation(binding))
            {
                if (!CookingStepBindingValidator.Eligible(content, step, binding, bindings))
                {
                    uncertain++;
                    continue;
                }
                var annotation = BuildV3NounAnnotation(content, step, binding!, target);
                if (annotation is null)
                {
                    uncertain++;
                    continue;
                }
                valid++;
                nounAnnotations.Add(annotation);
                continue;
            }

            var (isValid, outcome) = EvaluateBinding(content, step, binding, bindings, target);
            if (!isValid || outcome is null)
            {
                uncertain++;
                continue;
            }
            valid++;
            outcomes.Add(outcome);
        }

        string? marginalia = null;
        if (nounAnnotations.Count > 0)
        {
            if (target is null)
            {
                foreach (var a in nounAnnotations)
                {
                    var len = a.Binding.Span.End - a.Binding.Span.Start;
                    outcomes.Add(new ValidBindingOutcome(a.Binding.Span.Start, a.Binding.Span.End, null, "unscaled", 0, len));
                }
            }
            else if (nounAnnotations.Count >= 4 || nounAnnotations.Any(a => a.CollidesWithParenthetical))
            {
                marginalia = "↳ " + string.Join(" · ", nounAnnotations.Select(a => $"{a.SupplyName.ToLowerInvariant()}: {a.RenderedDose}"));
                foreach (var a in nounAnnotations)
                {
                    var len = a.Binding.Span.End - a.Binding.Span.Start;
                    outcomes.Add(new ValidBindingOutcome(a.Binding.Span.Start, a.Binding.Span.End, null, "unscaled", 0, len));
                }
            }
            else
            {
                foreach (var a in nounAnnotations)
                {
                    var b = a.Binding;
                    var replacementText = $"{b.Span.ExpectedText} ({a.RenderedDose})";
                    outcomes.Add(new ValidBindingOutcome(
                        b.Span.Start,
                        b.Span.End,
                        replacementText,
                        a.Kind,
                        b.Span.ExpectedText.Length + 1,
                        a.RenderedDose.Length + 2,
                        PrefixLength: b.Span.ExpectedText.Length));
                }
            }
        }

        outcomes.Sort((a, b) => a.OrigStart.CompareTo(b.OrigStart));

        var builder = new StringBuilder();
        var projectedSpans = new List<InstructionProjectionSpanDto>(outcomes.Count);
        var originalSpans = new List<InstructionProjectionOriginalSpanDto>(outcomes.Count);
        var cursor = 0;
        var delta = 0;

        foreach (var outcome in outcomes)
        {
            if (outcome.OrigStart < cursor)
            {
                projectedSpans.Add(new InstructionProjectionSpanDto(
                    outcome.OrigStart + delta,
                    outcome.OrigEnd + delta,
                    outcome.Kind));
                originalSpans.Add(new InstructionProjectionOriginalSpanDto(outcome.OrigStart, outcome.OrigEnd));
                continue;
            }

            if (outcome.OrigStart > cursor)
                builder.Append(step.Text, cursor, outcome.OrigStart - cursor);

            var shiftedStart = outcome.OrigStart + delta;
            if (outcome.ReplacementText is { } replacement)
            {
                builder.Append(replacement);
                var origLen = outcome.OrigEnd - outcome.OrigStart;
                delta += replacement.Length - origLen;
                cursor = outcome.OrigEnd;
                if (outcome.PrefixLength > 0)
                {
                    projectedSpans.Add(new InstructionProjectionSpanDto(
                        shiftedStart,
                        shiftedStart + outcome.PrefixLength,
                        "unscaled"));
                }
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
            new InstructionProjectionStepDto(step.Id, step.TextRevision, step.Text, text, projectedSpans, originalSpans, marginalia),
            valid,
            uncertain);
    }

    private static bool IsV3NounAnnotation(Binding? binding) =>
        binding is not null
        && (binding.Role == "omitted_amount"
            || (binding.Role is "fraction" or "remainder"
                && binding.Payload.ValueKind == JsonValueKind.Object
                && binding.Payload.TryGetProperty("shareNumerator", out _)));

    private static V3NounAnnotation? BuildV3NounAnnotation(
        StructuredRecipeContent content,
        RecipeInstructionStepDto step,
        Binding binding,
        int? target)
    {
        var row = content.IngredientLines.Single(x => x.Id == binding.IngredientLineId);
        var sn = CookingStepBindingValidator.ReadInt(binding.Payload, "shareNumerator") ?? 1;
        var sd = CookingStepBindingValidator.ReadInt(binding.Payload, "shareDenominator") ?? 1;
        var share = QuantityMath.Parse($"{sn}/{sd}");
        var baseAmount = share?.Value is { } sr ? QuantityMath.Multiply(row.Amount, sr) : null;
        var scaled = target is null || row.Scaling == "fixed"
            ? baseAmount
            : content.Servings is > 0 ? QuantityMath.Scale(baseAmount, target.Value, content.Servings.Value) : null;
        if (scaled is null) return null;

        var dose = StructuredRecipeContentStore.Format(scaled, row.Unit?.Text);
        if (dose is null) return null;
        if (IsFrenchBinding(binding, row.Unit?.Text, stepText: step.Text) && dose.Contains('.', StringComparison.Ordinal))
            dose = dose.Replace('.', ',');
        var renderedDose = string.IsNullOrWhiteSpace(row.Unit?.Text) ? dose : $"{dose} {row.Unit.Text}";
        var isScaled = target is not null && target != content.Servings && row.Scaling != "fixed";
        var collides = step.Text[binding.Span.End..].TrimStart().StartsWith('(');

        return new V3NounAnnotation(binding, row.Shopping.Name, renderedDose, isScaled ? "scaled" : "unscaled", collides);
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

        if (binding.Role is "fixed" or "mention")
            return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start));

        if (binding.Role is "inline_quantity" or "pantry_dose" or "dual_tier" or "equivalence")
            return EvaluateV3NumericBinding(content, step, row, binding, target);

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
                rendered.Length + 2,
                PrefixLength: binding.Span.ExpectedText.Length));
        }

        return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, rendered, kind, 0, rendered.Length));
    }

    private static (bool IsValid, ValidBindingOutcome? Outcome) EvaluateV3NumericBinding(
        StructuredRecipeContent content,
        RecipeInstructionStepDto step,
        RecipeIngredientLineDto row,
        Binding binding,
        int? target)
    {
        if (content.Servings is not > 0 && target is not null)
            return (false, null);

        var basis = content.Servings ?? 0;
        var proseUnit = CookingStepBindingValidator.ReadString(binding.Payload, "proseUnit");
        var template = CookingStepBindingValidator.ReadString(binding.Payload, "proseTemplate");
        var isScaled = target is not null && target != content.Servings && row.Scaling != "fixed";
        var kind = isScaled ? "scaled" : "unscaled";

        if (binding.Role == "equivalence")
        {
            var n1 = CookingStepBindingValidator.ReadInt(binding.Payload, "numerator")!.Value;
            var d1 = CookingStepBindingValidator.ReadInt(binding.Payload, "denominator")!.Value;
            var n2 = CookingStepBindingValidator.ReadInt(binding.Payload, "secondaryNumerator")!.Value;
            var d2 = CookingStepBindingValidator.ReadInt(binding.Payload, "secondaryDenominator")!.Value;
            var unit2 = CookingStepBindingValidator.ReadString(binding.Payload, "secondaryUnit");
            var fmt = CookingStepBindingValidator.ReadString(binding.Payload, "equivalenceFormat") ?? "paren";

            var q1 = ScaleQty(QuantityMath.Parse($"{n1}/{d1}"), target, basis, row.Scaling);
            var q2 = ScaleQty(QuantityMath.Parse($"{n2}/{d2}"), target, basis, row.Scaling);
            if (q1 is null || q2 is null) return (false, null);
            if (target is null)
                return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start));

            var isFrench = IsFrenchBinding(binding, proseUnit, unit2, template, step.Text);
            var f1 = FormatWithUnit(q1, proseUnit, isFrench);
            var f2 = FormatWithUnit(q2, unit2, isFrench);
            var combined = fmt == "slash" ? $"{f1} / {f2}" : $"{f1} ({f2})";
            var replacement = ApplyTemplate(template, combined);
            return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, replacement, kind, 0, replacement.Length));
        }

        GroceryQuantity? qty;
        if (binding.Role == "dual_tier")
        {
            var sn = CookingStepBindingValidator.ReadInt(binding.Payload, "shareNumerator");
            var sd = CookingStepBindingValidator.ReadInt(binding.Payload, "shareDenominator");
            var t4n = CookingStepBindingValidator.ReadInt(binding.Payload, "tier4pNumerator");
            var t4d = CookingStepBindingValidator.ReadInt(binding.Payload, "tier4pDenominator");

            if (sn is > 0 && sd is > 0 && row.Amount is not null)
            {
                var shareQty = QuantityMath.Parse($"{sn.Value}/{sd.Value}");
                var baseShare = shareQty?.Value is { } sr ? QuantityMath.Multiply(row.Amount, sr) : null;
                qty = ScaleQty(baseShare, target, basis, row.Scaling);
                proseUnit ??= row.Unit?.Text;
            }
            else if (t4n is > 0 && t4d is > 0 && target is not null && basis == 2)
            {
                var q4p = QuantityMath.Parse($"{t4n.Value}/{t4d.Value}");
                qty = target.Value == 2
                    ? QuantityMath.Parse($"{CookingStepBindingValidator.ReadInt(binding.Payload, "numerator")}/{CookingStepBindingValidator.ReadInt(binding.Payload, "denominator")}")
                    : row.Scaling == "fixed" ? q4p : QuantityMath.Scale(q4p, target.Value, 4);
            }
            else
            {
                var n = CookingStepBindingValidator.ReadInt(binding.Payload, "numerator")!.Value;
                var d = CookingStepBindingValidator.ReadInt(binding.Payload, "denominator")!.Value;
                qty = ScaleQty(QuantityMath.Parse($"{n}/{d}"), target, basis, row.Scaling);
            }
        }
        else
        {
            var n = CookingStepBindingValidator.ReadInt(binding.Payload, "numerator")!.Value;
            var d = CookingStepBindingValidator.ReadInt(binding.Payload, "denominator")!.Value;
            qty = ScaleQty(QuantityMath.Parse($"{n}/{d}"), target, basis, row.Scaling);
        }

        if (qty is null) return (false, null);
        if (target is null)
            return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, null, "unscaled", 0, binding.Span.End - binding.Span.Start));

        var isFr = IsFrenchBinding(binding, proseUnit, null, template, step.Text);
        var formatted = FormatWithUnit(qty, proseUnit, isFr);
        var finalReplacement = ApplyTemplate(template, formatted);
        return (true, new ValidBindingOutcome(binding.Span.Start, binding.Span.End, finalReplacement, kind, 0, finalReplacement.Length));
    }

    private static GroceryQuantity? ScaleQty(GroceryQuantity? original, int? target, int basis, string scaling) =>
        target is null || scaling == "fixed"
            ? original
            : basis > 0 ? QuantityMath.Scale(original, target.Value, basis) : null;

    private static string FormatWithUnit(GroceryQuantity qty, string? unit, bool isFrench = false)
    {
        var num = StructuredRecipeContentStore.Format(qty, unit) ?? string.Empty;
        if (isFrench && num.Contains('.', StringComparison.Ordinal))
            num = num.Replace('.', ',');
        return string.IsNullOrWhiteSpace(unit) ? num : $"{num} {unit.Trim()}";
    }

    private static bool IsFrenchBinding(
        Binding binding,
        string? unit1,
        string? unit2 = null,
        string? template = null,
        string? stepText = null)
    {
        var lang = CookingStepBindingValidator.ReadString(binding.Payload, "inLanguage");
        if (!string.IsNullOrWhiteSpace(lang))
            return lang.StartsWith("fr", StringComparison.OrdinalIgnoreCase);

        return ContainsFrenchMarker(unit1)
            || ContainsFrenchMarker(unit2)
            || ContainsFrenchMarker(template)
            || ContainsFrenchMarker(stepText);
    }

    private static bool ContainsFrenchMarker(string? text) =>
        !string.IsNullOrWhiteSpace(text)
        && (text.Contains("tasse", StringComparison.OrdinalIgnoreCase)
            || text.Contains("c. à", StringComparison.OrdinalIgnoreCase)
            || text.Contains("cuillère", StringComparison.OrdinalIgnoreCase)
            || text.Contains(" de ", StringComparison.OrdinalIgnoreCase)
            || text.Contains(" d'", StringComparison.OrdinalIgnoreCase)
            || text.Contains(" d’", StringComparison.OrdinalIgnoreCase)
            || text.Contains("Ajouter ", StringComparison.OrdinalIgnoreCase)
            || text.Contains("Cuire ", StringComparison.OrdinalIgnoreCase));

    private static string ApplyTemplate(string? template, string formattedQty)
    {
        if (string.IsNullOrWhiteSpace(template))
            return formattedQty;
        return template.Contains("{qty}", StringComparison.Ordinal)
            ? template.Replace("{qty}", formattedQty, StringComparison.Ordinal)
            : formattedQty;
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
