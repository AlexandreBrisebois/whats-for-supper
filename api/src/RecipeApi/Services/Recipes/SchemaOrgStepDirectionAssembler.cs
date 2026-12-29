using System.Globalization;
using System.Numerics;
using System.Text.Json;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed record Pass2StepBindingResponse(IReadOnlyList<Pass2StepBindings> Steps);

public sealed record Pass2StepBindings(
    string StepId,
    string? PerformTime,
    IReadOnlyList<string>? ToolIds,
    IReadOnlyList<Pass2BindingCandidate>? Bindings);

public sealed record Pass2BindingCandidate(
    string SupplyRef,
    string BindingRole,
    string Quote,
    int? Occurrence,
    int? Numerator,
    int? Denominator,
    string? ProseUnit,
    int? ShareNumerator,
    int? ShareDenominator,
    int? Tier4pNumerator,
    int? Tier4pDenominator,
    string? ProseTemplate,
    int? SecondaryNumerator,
    int? SecondaryDenominator,
    string? SecondaryUnit,
    string? EquivalenceFormat,
    string? CollectiveGroup);

public sealed record Pass2AssemblyResult(
    SchemaOrgRecipeDocument Document,
    int AcceptedBindings,
    IReadOnlyList<string> RejectedReasons);

public static class SchemaOrgStepDirectionAssembler
{
    public static Pass2AssemblyResult AssembleDocument(
        SchemaOrgRecipe pass1,
        Pass2StepBindingResponse? pass2,
        Guid recipeId,
        string? fallbackSourceUrl = null)
    {
        var supplies = NormalizeSupplies(pass1);
        var supplyById = supplies.ToDictionary(x => x.Identifier, StringComparer.Ordinal);
        var tools = NormalizeTools(pass1.Tool);
        var toolById = tools.ToDictionary(x => x.Identifier, StringComparer.Ordinal);
        var pass2ByStep = (pass2?.Steps ?? [])
            .Where(s => !string.IsNullOrWhiteSpace(s.StepId))
            .GroupBy(s => s.StepId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First(), StringComparer.Ordinal);

        var rejectedReasons = new List<string>();
        var acceptedCount = 0;

        var rawSections = pass1.RecipeInstructions ?? [];
        var sections = new List<SchemaOrgHowToSection>(rawSections.Count);
        var stepRecords = new List<(string SectionId, int SecPos, string? SecName, string StepId, int StepPos, string Text, string? PerformTime, List<SchemaOrgHowToToolRef> Tools, List<SchemaOrgDirectionSupply> Supplies)>();

        for (var sIdx = 0; sIdx < rawSections.Count; sIdx++)
        {
            var rawSec = rawSections[sIdx];
            var secId = !string.IsNullOrWhiteSpace(rawSec.Identifier)
                ? rawSec.Identifier.Trim()
                : RecipeDeterministicIdentity.SectionIdentifier(sIdx + 1);
            var rawSteps = rawSec.ItemListElement ?? [];

            for (var stIdx = 0; stIdx < rawSteps.Count; stIdx++)
            {
                var rawStep = rawSteps[stIdx];
                var stepId = !string.IsNullOrWhiteSpace(rawStep.Identifier)
                    ? rawStep.Identifier.Trim()
                    : RecipeDeterministicIdentity.StepIdentifier(sIdx + 1, stIdx + 1);
                var stepText = rawStep.Text ?? string.Empty;

                pass2ByStep.TryGetValue(stepId, out var p2Step);
                var toolRefs = (p2Step?.ToolIds ?? [])
                    .Where(tid => !string.IsNullOrWhiteSpace(tid) && toolById.ContainsKey(tid))
                    .Distinct(StringComparer.Ordinal)
                    .Select(tid => new SchemaOrgHowToToolRef("HowToTool", tid, toolById[tid].Name))
                    .ToList();

                var dirSupplies = new List<SchemaOrgDirectionSupply>();
                var acceptedSpans = new List<(int Start, int End, string? CollectiveGroup)>();
                var candidates = p2Step?.Bindings ?? [];
                var bCounter = 0;
                foreach (var candidate in candidates)
                {
                    if (!supplyById.TryGetValue(candidate.SupplyRef, out var supply))
                    {
                        rejectedReasons.Add("unknown_supply_ref");
                        continue;
                    }
                    if (!TryResolveQuoteSpan(stepText, candidate.Quote, candidate.Occurrence ?? 1, out var start, out var end))
                    {
                        rejectedReasons.Add("utf16_span_mismatch");
                        continue;
                    }

                    var rejection = CookingStepBindingValidator.ValidateV3Candidate(
                        stepText, start, end, candidate, supply);
                    if (rejection is not null)
                    {
                        rejectedReasons.Add(rejection);
                        continue;
                    }

                    if (ConflictsWithAcceptedSpan(acceptedSpans, start, end, candidate.CollectiveGroup))
                    {
                        rejectedReasons.Add("overlapping_span");
                        continue;
                    }

                    acceptedSpans.Add((start, end, candidate.CollectiveGroup));
                    bCounter++;
                    acceptedCount++;
                    var bindId = RecipeDeterministicIdentity.BindingIdentifier(sIdx + 1, stIdx + 1, bCounter);
                    dirSupplies.Add(BuildDirectionSupply(bindId, supply.Name, candidate));
                }

                stepRecords.Add((secId, sIdx + 1, rawSec.Name, stepId, stIdx + 1, stepText, p2Step?.PerformTime, toolRefs, dirSupplies));
            }
        }

        var remainingShares = new Dictionary<string, BigInteger>(StringComparer.Ordinal);
        foreach (var rec in stepRecords)
        {
            for (var i = rec.Supplies.Count - 1; i >= 0; i--)
            {
                var ds = rec.Supplies[i];
                var role = ReadAdditionalString(ds.RequiredQuantity?.AdditionalProperty, "bindingRole");
                if (role is not ("omitted_amount" or "fraction" or "remainder")) continue;
                var supplyRef = ReadAdditionalString(ds.RequiredQuantity?.AdditionalProperty, "supplyRef");
                var sn = ReadAdditionalInt(ds.RequiredQuantity?.AdditionalProperty, "shareNumerator") ?? 1;
                var sd = ReadAdditionalInt(ds.RequiredQuantity?.AdditionalProperty, "shareDenominator") ?? 1;
                if (supplyRef is null || sd <= 0 || sn <= 0) continue;

                const long scale = 1_000_000_000L;
                var shareScaled = new BigInteger(sn) * scale / sd;
                var prior = remainingShares.GetValueOrDefault(supplyRef);
                if (prior + shareScaled > scale)
                {
                    rec.Supplies.RemoveAt(i);
                    acceptedCount--;
                    rejectedReasons.Add("share_conservation_exceeded");
                }
                else
                {
                    remainingShares[supplyRef] = prior + shareScaled;
                }
            }
        }

        foreach (var secGroup in stepRecords.GroupBy(r => (r.SectionId, r.SecPos, r.SecName)))
        {
            var steps = secGroup.Select(r => new SchemaOrgHowToStep(
                "HowToStep",
                r.StepId,
                r.StepPos,
                r.Text,
                [
                    new SchemaOrgHowToDirection(
                        "HowToDirection",
                        RecipeDeterministicIdentity.DirectionIdentifier(r.SecPos, r.StepPos),
                        1,
                        r.Text,
                        string.IsNullOrWhiteSpace(r.PerformTime) ? null : r.PerformTime.Trim(),
                        r.Tools,
                        r.Supplies)
                ])).ToArray();
            sections.Add(new SchemaOrgHowToSection("HowToSection", secGroup.Key.SectionId, secGroup.Key.SecPos, secGroup.Key.SecName, steps));
        }

        var inLang = string.IsNullOrWhiteSpace(pass1.InLanguage) ? "en" : pass1.InLanguage.Trim().ToLowerInvariant();
        var ingredients = pass1.RecipeIngredient ?? supplies.Select(s => s.Name).ToList();
        var document = new SchemaOrgRecipeDocument(
            "https://schema.org/",
            "Recipe",
            inLang,
            pass1.Name ?? "Untitled Recipe",
            string.IsNullOrWhiteSpace(pass1.Description) ? null : pass1.Description,
            pass1.Publisher,
            string.IsNullOrWhiteSpace(pass1.IsBasedOn) ? fallbackSourceUrl : pass1.IsBasedOn,
            pass1.RecipeYield,
            pass1.PrepTime,
            pass1.CookTime,
            pass1.TotalTime,
            pass1.RecipeCuisine,
            pass1.RecipeCategory,
            pass1.SuitableForDiet is { Count: > 0 } ? pass1.SuitableForDiet : null,
            ingredients,
            supplies,
            tools,
            sections,
            pass1.Comment is { Count: > 0 } ? pass1.Comment : null,
            pass1.Nutrition);

        return new Pass2AssemblyResult(document, acceptedCount, rejectedReasons);
    }

    internal static IReadOnlyList<JsonElement> HydrateStepBindings(
        SchemaOrgHowToStep step,
        Guid recipeId,
        Guid stepGuid,
        string contentRevision,
        string stepTextRevision,
        IReadOnlyDictionary<string, Guid> supplyIdsByRef,
        string inLanguage = "en")
    {
        var result = new List<JsonElement>();
        var acceptedSpans = new List<(int Start, int End, string? CollectiveGroup)>();

        foreach (var direction in step.ItemListElement)
        {
            foreach (var supply in direction.Supply ?? [])
            {
                var props = supply.RequiredQuantity?.AdditionalProperty;
                if (props is null) continue;
                var supplyRef = ReadAdditionalString(props, "supplyRef");
                var role = ReadAdditionalString(props, "bindingRole");
                var quote = ReadAdditionalString(props, "quote");
                if (string.IsNullOrWhiteSpace(supplyRef) || string.IsNullOrWhiteSpace(role) || string.IsNullOrEmpty(quote))
                    continue;
                if (!supplyIdsByRef.TryGetValue(supplyRef, out var ingredientLineId))
                    continue;

                var occurrence = ReadAdditionalInt(props, "occurrence") ?? 1;
                if (!TryResolveQuoteSpan(step.Text, quote, occurrence, out var start, out var end))
                    continue;

                var collectiveGroup = ReadAdditionalString(props, "collectiveGroup");
                if (ConflictsWithAcceptedSpan(acceptedSpans, start, end, collectiveGroup))
                    continue;

                acceptedSpans.Add((start, end, collectiveGroup));
                var bindingGuid = RecipeDeterministicIdentity.DeriveId(recipeId, supply.Identifier);
                var payload = new Dictionary<string, object?>();
                CopyIntProp(props, payload, "numerator");
                CopyIntProp(props, payload, "denominator");
                CopyStringProp(props, payload, "proseUnit");
                CopyIntProp(props, payload, "shareNumerator");
                CopyIntProp(props, payload, "shareDenominator");
                CopyIntProp(props, payload, "tier4pNumerator");
                CopyIntProp(props, payload, "tier4pDenominator");
                CopyStringProp(props, payload, "proseTemplate");
                CopyIntProp(props, payload, "secondaryNumerator");
                CopyIntProp(props, payload, "secondaryDenominator");
                CopyStringProp(props, payload, "secondaryUnit");
                CopyStringProp(props, payload, "equivalenceFormat");
                CopyStringProp(props, payload, "collectiveGroup");
                payload["supplyRef"] = supplyRef;
                payload["occurrence"] = occurrence;
                payload["inLanguage"] = inLanguage;

                var bindingObj = new
                {
                    id = bindingGuid,
                    ingredientLineId,
                    stepId = stepGuid,
                    validatedContentRevision = contentRevision,
                    validatedTextRevision = stepTextRevision,
                    span = new { start, end, expectedText = quote },
                    role,
                    payload,
                    status = "validated"
                };
                result.Add(JsonSerializer.SerializeToElement(bindingObj, StructuredRecipeFormatting.Json));
            }
        }
        return result;
    }

    private static bool ConflictsWithAcceptedSpan(
        List<(int Start, int End, string? CollectiveGroup)> acceptedSpans,
        int start,
        int end,
        string? collectiveGroup) =>
        acceptedSpans.Any(x => start < x.End && end > x.Start
            && !(x.Start == start && x.End == end
                && !string.IsNullOrWhiteSpace(collectiveGroup)
                && string.Equals(x.CollectiveGroup, collectiveGroup, StringComparison.Ordinal)));

    internal static bool TryResolveQuoteSpan(string stepText, string quote, int occurrence, out int start, out int end)
    {
        start = -1;
        end = -1;
        if (string.IsNullOrEmpty(stepText) || string.IsNullOrEmpty(quote) || occurrence < 1)
            return false;

        var searchIndex = 0;
        for (var i = 0; i < occurrence; i++)
        {
            var found = stepText.IndexOf(quote, searchIndex, StringComparison.Ordinal);
            if (found < 0)
                return false;
            start = found;
            end = found + quote.Length;
            searchIndex = found + quote.Length;
        }
        return CookingStepProjectionModels.Boundary(stepText, start)
            && CookingStepProjectionModels.Boundary(stepText, end);
    }

    private static List<SchemaOrgHowToSupply> NormalizeSupplies(SchemaOrgRecipe pass1)
    {
        var rawSupplies = pass1.Supply ?? [];
        var ingredientTexts = pass1.RecipeIngredient ?? [];
        var total = Math.Max(rawSupplies.Count, ingredientTexts.Count);
        var usedIds = new HashSet<string>(StringComparer.Ordinal);
        var result = new List<SchemaOrgHowToSupply>(total);
        for (var i = 0; i < total; i++)
        {
            if (i < rawSupplies.Count)
            {
                var s = rawSupplies[i];
                var cleanName = string.IsNullOrWhiteSpace(s.Name) ? $"Ingredient {i + 1}" : s.Name.Trim();
                var id = !string.IsNullOrWhiteSpace(s.Identifier) ? s.Identifier.Trim() : RecipeDeterministicIdentity.DeriveSupplySlug(i + 1, cleanName);
                while (!usedIds.Add(id))
                    id = $"{id}-{i + 1}";

                SchemaOrgQuantitativeValue? qv = null;
                if (s.RequiredQuantity is { } rq)
                {
                    var props = rq.AdditionalProperty is { Count: > 0 }
                        ? rq.AdditionalProperty
                        : BuildSupplyQuantityProps(rq.Value);
                    qv = new SchemaOrgQuantitativeValue("QuantitativeValue", rq.Value, rq.UnitText, props);
                }

                result.Add(new SchemaOrgHowToSupply("HowToSupply", id, cleanName, s.Description, qv));
                continue;
            }

            var rawLine = ingredientTexts[i];
            if (string.IsNullOrWhiteSpace(rawLine))
                continue;

            var parsed = SchemaOrgRecipeMapper.ParseTolerantIngredientLine(rawLine, null, "source", [], null, Guid.NewGuid);
            var fallbackName = string.IsNullOrWhiteSpace(parsed.Shopping.Name) ? $"Ingredient {i + 1}" : parsed.Shopping.Name.Trim();
            var fallbackId = RecipeDeterministicIdentity.DeriveSupplySlug(i + 1, fallbackName);
            while (!usedIds.Add(fallbackId))
                fallbackId = $"{fallbackId}-{i + 1}";

            SchemaOrgQuantitativeValue? fallbackQv = null;
            if (parsed.Amount is { Kind: "scalar", Value: { } r } && int.TryParse(r.N, out var n) && int.TryParse(r.D, out var d) && d > 0)
            {
                fallbackQv = new SchemaOrgQuantitativeValue(
                    "QuantitativeValue",
                    Math.Round((double)n / d, 4),
                    parsed.Unit?.Text,
                    [Prop("numerator", n), Prop("denominator", d), Prop("scalingMode", parsed.Scaling)]);
            }
            else if (parsed.Unit is not null)
            {
                fallbackQv = new SchemaOrgQuantitativeValue(
                    "QuantitativeValue",
                    null,
                    parsed.Unit.Text,
                    [Prop("scalingMode", parsed.Scaling)]);
            }

            result.Add(new SchemaOrgHowToSupply("HowToSupply", fallbackId, fallbackName, null, fallbackQv));
        }
        return result;
    }

    private static List<SchemaOrgHowToTool> NormalizeTools(List<HowToTool>? rawTools)
    {
        if (rawTools is null) return [];
        var usedIds = new HashSet<string>(StringComparer.Ordinal);
        var result = new List<SchemaOrgHowToTool>(rawTools.Count);
        for (var i = 0; i < rawTools.Count; i++)
        {
            var t = rawTools[i];
            if (string.IsNullOrWhiteSpace(t.Name)) continue;
            var name = t.Name.Trim();
            var id = !string.IsNullOrWhiteSpace(t.Identifier) ? t.Identifier.Trim() : RecipeDeterministicIdentity.DeriveToolSlug(i + 1, name);
            while (!usedIds.Add(id))
                id = $"{id}-{i + 1}";
            result.Add(new SchemaOrgHowToTool("HowToTool", id, name, t.Description));
        }
        return result;
    }

    private static IReadOnlyList<SchemaOrgPropertyValue> BuildSupplyQuantityProps(double? value)
    {
        var list = new List<SchemaOrgPropertyValue>();
        if (value is { } v && double.IsFinite(v) && v > 0)
        {
            var parsed = QuantityMath.Parse(v.ToString("G15", CultureInfo.InvariantCulture));
            if (parsed?.Value is { } r && int.TryParse(r.N, out var n) && int.TryParse(r.D, out var d))
            {
                list.Add(Prop("numerator", n));
                list.Add(Prop("denominator", d));
            }
        }
        list.Add(Prop("scalingMode", "proportional"));
        return list;
    }

    private static SchemaOrgDirectionSupply BuildDirectionSupply(string bindId, string supplyName, Pass2BindingCandidate c)
    {
        var props = new List<SchemaOrgPropertyValue>
        {
            Prop("supplyRef", c.SupplyRef),
            Prop("bindingRole", c.BindingRole),
            Prop("quote", c.Quote),
            Prop("occurrence", c.Occurrence ?? 1)
        };
        if (c.Numerator is { } num) props.Add(Prop("numerator", num));
        if (c.Denominator is { } den) props.Add(Prop("denominator", den));
        if (c.ProseUnit is not null) props.Add(Prop("proseUnit", c.ProseUnit));
        if (c.ShareNumerator is { } sn) props.Add(Prop("shareNumerator", sn));
        if (c.ShareDenominator is { } sd) props.Add(Prop("shareDenominator", sd));
        if (c.Tier4pNumerator is { } t4n) props.Add(Prop("tier4pNumerator", t4n));
        if (c.Tier4pDenominator is { } t4d) props.Add(Prop("tier4pDenominator", t4d));
        if (c.ProseTemplate is not null) props.Add(Prop("proseTemplate", c.ProseTemplate));
        if (c.SecondaryNumerator is { } secN) props.Add(Prop("secondaryNumerator", secN));
        if (c.SecondaryDenominator is { } secD) props.Add(Prop("secondaryDenominator", secD));
        if (c.SecondaryUnit is not null) props.Add(Prop("secondaryUnit", c.SecondaryUnit));
        if (c.EquivalenceFormat is not null) props.Add(Prop("equivalenceFormat", c.EquivalenceFormat));
        if (c.CollectiveGroup is not null) props.Add(Prop("collectiveGroup", c.CollectiveGroup));

        double? val = c.Numerator is { } nVal && c.Denominator is > 0 ? Math.Round((double)nVal / c.Denominator.Value, 4) : null;
        var qv = new SchemaOrgQuantitativeValue("QuantitativeValue", val, c.ProseUnit, props);
        return new SchemaOrgDirectionSupply("HowToSupply", bindId, supplyName, qv);
    }

    private static SchemaOrgPropertyValue Prop(string name, string value) =>
        new("PropertyValue", name, JsonSerializer.SerializeToElement(value));

    private static SchemaOrgPropertyValue Prop(string name, int value) =>
        new("PropertyValue", name, JsonSerializer.SerializeToElement(value));

    private static void CopyStringProp(IReadOnlyList<SchemaOrgPropertyValue> props, Dictionary<string, object?> target, string key)
    {
        if (ReadAdditionalString(props, key) is { } v) target[key] = v;
    }

    private static void CopyIntProp(IReadOnlyList<SchemaOrgPropertyValue> props, Dictionary<string, object?> target, string key)
    {
        if (ReadAdditionalInt(props, key) is { } v) target[key] = v;
    }

    internal static string? ReadAdditionalString(IReadOnlyList<SchemaOrgPropertyValue>? props, string name)
    {
        if (props is null) return null;
        foreach (var p in props)
        {
            if (string.Equals(p.Name, name, StringComparison.Ordinal) && p.Value.ValueKind == JsonValueKind.String)
                return p.Value.GetString();
        }
        return null;
    }

    internal static int? ReadAdditionalInt(IReadOnlyList<SchemaOrgPropertyValue>? props, string name)
    {
        if (props is null) return null;
        foreach (var p in props)
        {
            if (string.Equals(p.Name, name, StringComparison.Ordinal) && p.Value.ValueKind == JsonValueKind.Number && p.Value.TryGetInt32(out var v))
                return v;
        }
        return null;
    }
}
