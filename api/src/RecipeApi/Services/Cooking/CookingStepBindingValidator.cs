using System.Numerics;
using System.Text.Json;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;
using static RecipeApi.Services.CookingStepProjectionModels;

namespace RecipeApi.Services;

internal static partial class CookingStepBindingValidator
{
    private static readonly HashSet<string> V3Roles = new(StringComparer.Ordinal)
    {
        "inline_quantity",
        "dual_tier",
        "equivalence",
        "omitted_amount",
        "pantry_dose",
        "fraction",
        "remainder",
        "fixed",
        "mention"
    };

    [GeneratedRegex(@"(?:°\s*[CF]|degrees?\s+(?:C|F|Celsius|Fahrenheit)|degrés?\s+(?:C|F|Celsius|Fahrenheit))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex TemperatureRegex();

    [GeneratedRegex(@"\b\d+(?:\s*(?:à|to|-|–)\s*\d+)?\s*(?:min(?:utes?)?|sec(?:ondes?|onds?)?|h(?:eures?|ours?)?)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DurationRegex();

    [GeneratedRegex(@"\b(?:cm|mm|po|pouces?|inch(?:es)?|pintes?)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex DimensionUnitRegex();

    [GeneratedRegex(@"(?:use same for \d+\s*ppl|même quantité pour|pour chaque\b|\bchacune?\b|\bat a time\b|\bà la fois\b|\bper batch\b|\bpar fournée\b|\bfor each\b)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex FixedClauseRegex();

    [GeneratedRegex(@"^\s*\((?:doubler|use all|use same|\d+|½|¼|¾|\d+\s*/\s*\d+)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex UncapturedTrailingTierRegex();

    [GeneratedRegex(@"(?:bulbes\s+(?:blancs|d'oignons\s+verts)|tiges\s+(?:vertes|d'oignons\s+verts)|green\s+onion\s+(?:whites|greens))", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex AnatomyPartRegex();

    [GeneratedRegex(@"\b(?:oignons?\s+verts?|green\s+onions?|scallions?)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex GreenOnionRegex();

    [GeneratedRegex(@"\b(?:oignons?\s+(?:jaunes?|rouges?)|(?:yellow|red)\s+onions?)\b", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex BulbOnionRegex();

    [GeneratedRegex(@"(?:reserved\s+(?:pasta|cooking)\s+water|eau\s+de\s+cuisson\s+réservée)", RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex ReservedCookingWaterRegex();

    internal static string? ValidateV3Candidate(
        string stepText,
        int start,
        int end,
        Pass2BindingCandidate candidate,
        SchemaOrgHowToSupply supply)
    {
        if (!V3Roles.Contains(candidate.BindingRole))
            return "unknown_binding_role";

        var quote = candidate.Quote;
        if ((GreenOnionRegex().IsMatch(quote) && BulbOnionRegex().IsMatch(supply.Name))
            || (BulbOnionRegex().IsMatch(quote) && GreenOnionRegex().IsMatch(supply.Name)))
            return "cross_wired_head_noun";

        if (candidate.BindingRole is "fixed" or "mention")
            return null;

        if (TemperatureRegex().IsMatch(quote))
            return "unsafe_temperature";
        if (DurationRegex().IsMatch(quote))
            return "unsafe_duration";
        if (DimensionUnitRegex().IsMatch(quote)
            || (!string.IsNullOrWhiteSpace(candidate.ProseUnit) && DimensionUnitRegex().IsMatch(candidate.ProseUnit))
            || (!string.IsNullOrWhiteSpace(candidate.SecondaryUnit) && DimensionUnitRegex().IsMatch(candidate.SecondaryUnit)))
            return "unsafe_dimension";

        var clause = ExtractSurroundingClause(stepText, start, end);
        if (FixedClauseRegex().IsMatch(clause))
            return "unsafe_fixed_clause";

        if (candidate.BindingRole is "inline_quantity" or "dual_tier")
        {
            var trailing = stepText[end..];
            if (UncapturedTrailingTierRegex().IsMatch(trailing))
                return "uncaptured_trailing_tier";
        }

        if (AnatomyPartRegex().IsMatch(quote))
            return "unsafe_anatomy_split";

        if (candidate.BindingRole is "omitted_amount" or "fraction" or "remainder" && ReservedCookingWaterRegex().IsMatch(quote))
            return "unsafe_reserved_cooking_water";

        if (candidate.BindingRole == "pantry_dose"
            && (candidate.Numerator is not > 0 || candidate.Denominator is not > 0 || string.IsNullOrWhiteSpace(candidate.ProseUnit)))
            return "unmeasured_pantry_dose";

        if (candidate.BindingRole == "omitted_amount" && supply.RequiredQuantity is null)
            return "omitted_amount_unquantified";

        return null;
    }

    private static string ExtractSurroundingClause(string text, int start, int end)
    {
        var left = text.LastIndexOfAny(['.', '\n', '•'], Math.Max(0, start - 1));
        var right = text.IndexOfAny(['.', '\n', '•'], Math.Min(text.Length, end));
        var s = left < 0 ? 0 : left + 1;
        var e = right < 0 ? text.Length : right;
        return text[s..e];
    }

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
        if (IsV3OrSharePayload(content, binding))
        {
            return ValidV3StoredBinding(content, step, row, binding);
        }

        return binding.Role switch
        {
            "whole" => row.Amount is not null && QuantityMath.IsNormalized(row.Amount),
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

    private static bool IsV3OrSharePayload(StructuredRecipeContent content, Binding binding) =>
        (V3Roles.Contains(binding.Role) && binding.Role is not ("fraction" or "remainder" or "fixed"))
        || (binding.Role is "fraction" or "remainder"
            && binding.Payload.TryGetProperty("shareNumerator", out _))
        || (binding.Role == "fixed"
            && (content.ContentSchemaVersion >= 3 || binding.Payload.TryGetProperty("supplyRef", out _)));

    private static bool ValidV3StoredBinding(
        StructuredRecipeContent content,
        RecipeInstructionStepDto step,
        RecipeIngredientLineDto row,
        Binding binding)
    {
        var candidate = new Pass2BindingCandidate(
            string.Empty,
            binding.Role,
            binding.Span.ExpectedText,
            null,
            ReadInt(binding.Payload, "numerator"),
            ReadInt(binding.Payload, "denominator"),
            ReadString(binding.Payload, "proseUnit"),
            ReadInt(binding.Payload, "shareNumerator"),
            ReadInt(binding.Payload, "shareDenominator"),
            ReadInt(binding.Payload, "tier4pNumerator"),
            ReadInt(binding.Payload, "tier4pDenominator"),
            ReadString(binding.Payload, "proseTemplate"),
            ReadInt(binding.Payload, "secondaryNumerator"),
            ReadInt(binding.Payload, "secondaryDenominator"),
            ReadString(binding.Payload, "secondaryUnit"),
            ReadString(binding.Payload, "equivalenceFormat"),
            ReadString(binding.Payload, "collectiveGroup"));

        var dummySupply = new SchemaOrgHowToSupply(
            "HowToSupply",
            "supply",
            row.Shopping.Name,
            null,
            row.Amount is null ? null : new SchemaOrgQuantitativeValue("QuantitativeValue", 1, row.Unit?.Text, null));

        if (ValidateV3Candidate(step.Text, binding.Span.Start, binding.Span.End, candidate, dummySupply) is not null)
            return false;

        return binding.Role switch
        {
            "mention" or "fixed" => true,
            "inline_quantity" or "pantry_dose" => candidate.Numerator is > 0 && candidate.Denominator is > 0,
            "dual_tier" => (candidate.Numerator is > 0 && candidate.Denominator is > 0)
                || (candidate.ShareNumerator is > 0 && candidate.ShareDenominator is > 0 && row.Amount is not null),
            "equivalence" => candidate.Numerator is > 0 && candidate.Denominator is > 0
                && candidate.SecondaryNumerator is > 0 && candidate.SecondaryDenominator is > 0,
            "omitted_amount" or "fraction" or "remainder" => row.Amount is not null
                && QuantityMath.IsNormalized(row.Amount)
                && ConservesShares(content, row.Id),
            _ => false
        };
    }

    private static bool ConservesShares(StructuredRecipeContent content, Guid ingredientLineId)
    {
        const long scale = 1_000_000_000L;
        var sum = BigInteger.Zero;
        foreach (var step in content.InstructionSections.SelectMany(s => s.Steps))
        {
            foreach (var raw in step.Bindings)
            {
                var b = ReadBinding(raw);
                if (b is null || b.IngredientLineId != ingredientLineId) continue;
                if (b.Role is not ("omitted_amount" or "fraction" or "remainder")) continue;
                var sn = ReadInt(b.Payload, "shareNumerator") ?? (b.Role == "omitted_amount" ? 1 : 0);
                var sd = ReadInt(b.Payload, "shareDenominator") ?? 1;
                if (sn <= 0 || sd <= 0) return false;
                sum += new BigInteger(sn) * scale / sd;
            }
        }
        return sum <= scale;
    }

    internal static int? ReadInt(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty(name, out var prop)
        && prop.ValueKind == JsonValueKind.Number
        && prop.TryGetInt32(out var val)
            ? val
            : null;

    internal static string? ReadString(JsonElement payload, string name) =>
        payload.ValueKind == JsonValueKind.Object
        && payload.TryGetProperty(name, out var prop)
        && prop.ValueKind == JsonValueKind.String
            ? prop.GetString()
            : null;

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
                !QuantityMath.IsNormalized(new("scalar", fraction)) ||
                BigInteger.Parse(fraction.N) > BigInteger.Parse(fraction.D))
                return null;
            return QuantityMath.Multiply(row.Amount, fraction);
        }
        catch (JsonException) { return null; }
    }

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
            row.Amount is { Kind: "scalar" } && QuantityMath.IsNormalized(row.Amount) &&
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
                QuantityMath.IsNormalized(amount.Deserialize<GroceryQuantity>(Json)) &&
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
                QuantityMath.IsNormalized(amount) && dose.TryGetProperty("unit", out var unit) &&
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
