using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public static partial class SchemaOrgRecipeDocumentReader
{
    private static readonly JsonSerializerOptions StrictDocOptions = new(JsonDefaults.CamelCase)
    {
        PropertyNameCaseInsensitive = false,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    private static readonly HashSet<string> ForbiddenRootKeys = new(StringComparer.OrdinalIgnoreCase)
    {
        "languageCode",
        "sourceName",
        "suggestedPairing",
        "notes",
        "format",
        "backupContentVersion",
        "rawHtml",
        "image",
        "headline",
        "aggregateRating",
        "author",
        "datePublished",
        "video",
        "review",
        "keywords"
    };

    [GeneratedRegex(@"^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$", RegexOptions.CultureInvariant)]
    private static partial Regex LowercaseBcp47Regex();

    public static SchemaOrgRecipeDocument ParseStrict(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
            throw new InvalidDataException("Recipe JSON cannot be empty.");

        try
        {
            using var rawDoc = JsonDocument.Parse(json);
            if (rawDoc.RootElement.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("Recipe JSON must be an object.");

            ValidateRawBoundary1Structure(rawDoc.RootElement);

            var doc = JsonSerializer.Deserialize<SchemaOrgRecipeDocument>(json, StrictDocOptions)
                ?? throw new InvalidDataException("Unable to deserialize SchemaOrgRecipeDocument.");

            ValidateDocumentInvariants(doc);
            return doc;
        }
        catch (JsonException ex)
        {
            throw new InvalidDataException("Invalid strict Schema.org Recipe v3 JSON.", ex);
        }
    }

    internal static bool IsV3Document(JsonElement root)
    {
        if (root.ValueKind != JsonValueKind.Object)
            return false;
        if (root.TryGetProperty("inLanguage", out var lang)
            && lang.ValueKind == JsonValueKind.String
            && !string.IsNullOrWhiteSpace(lang.GetString())
            && root.TryGetProperty("supply", out var sArr)
            && sArr.ValueKind == JsonValueKind.Array
            && root.TryGetProperty("tool", out var tArr)
            && tArr.ValueKind == JsonValueKind.Array
            && root.TryGetProperty("recipeInstructions", out var iArr)
            && iArr.ValueKind == JsonValueKind.Array)
            return true;
        if (root.TryGetProperty("supply", out var supply) && supply.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in supply.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object
                    && item.TryGetProperty("identifier", out var idProp)
                    && idProp.ValueKind == JsonValueKind.String
                    && !string.IsNullOrWhiteSpace(idProp.GetString()))
                    return true;
            }
        }
        if (root.TryGetProperty("recipeInstructions", out var instructions) && instructions.ValueKind == JsonValueKind.Array)
        {
            foreach (var sec in instructions.EnumerateArray())
            {
                if (sec.ValueKind == JsonValueKind.Object
                    && sec.TryGetProperty("itemListElement", out var steps)
                    && steps.ValueKind == JsonValueKind.Array)
                {
                    foreach (var step in steps.EnumerateArray())
                    {
                        if (step.ValueKind == JsonValueKind.Object
                            && step.TryGetProperty("itemListElement", out var dirs)
                            && dirs.ValueKind == JsonValueKind.Array)
                            return true;
                    }
                }
            }
        }
        return false;
    }

    internal static (StructuredRecipeContent Content, string? Evidence) ReadV3(
        Guid recipeId,
        string schemaOrgJson,
        string? sourceUrl,
        FoodVocabularyAuthority? authority,
        Guid? operationId,
        string origin,
        int? explicitServings,
        IReadOnlyList<string>? overrideIngredientTexts)
    {
        var doc = ParseStrict(schemaOrgJson);
        var source = new Recipe
        {
            Id = recipeId,
            SourceUrl = sourceUrl ?? doc.IsBasedOn,
            RawMetadata = schemaOrgJson
        };
        var sourceRevision = StructuredRecipeContentStore.InspectSourceRevision(source);
        var servings = explicitServings is > 0 ? explicitServings : RecipeServings.FromMetadata(schemaOrgJson);
        var protectedFields = origin == "source" ? Array.Empty<string>() : StructuredRecipeContentStore.ProtectedFacts;
        var sourceRef = origin == "source" ? sourceRevision : null;

        var lines = BuildIngredientLines(recipeId, doc, overrideIngredientTexts, sourceRef, origin, protectedFields);
        var supplyIdByRef = BuildSupplyIdLookup(doc, lines);

        var stepInputs = doc.RecipeInstructions
            .Select(section => (
                SectionId: RecipeDeterministicIdentity.DeriveId(recipeId, section.Identifier),
                section.Name,
                Steps: section.ItemListElement.Select(step => (
                    StepId: RecipeDeterministicIdentity.DeriveId(recipeId, step.Identifier),
                    step.Text,
                    TextRevision: RecipeDeterministicIdentity.DeriveStepTextRevision(recipeId, step.Identifier, step.Text),
                    SourceStep: step)).ToArray()))
            .ToArray();

        var authorityRevision = authority is null ? string.Empty : StructuredRecipeFormatting.Hash(authority.Captures);
        var seedPayload = new
        {
            sourceRevision,
            servings,
            lines,
            sections = stepInputs.Select(s => new { s.SectionId, s.Name, Steps = s.Steps.Select(st => new { st.StepId, st.Text, st.TextRevision }) }),
            authorityRevision
        };
        var contentRevision = RecipeDeterministicIdentity.DeriveSeedRevision(recipeId, StructuredRecipeFormatting.Hash(seedPayload));

        var sections = stepInputs.Select(section => new RecipeInstructionSectionDto(
            section.SectionId,
            section.Name,
            section.Steps.Select(step => new RecipeInstructionStepDto(
                step.StepId,
                step.Text,
                step.TextRevision,
                SchemaOrgStepDirectionAssembler.HydrateStepBindings(
                    step.SourceStep,
                    recipeId,
                    step.StepId,
                    contentRevision,
                    step.TextRevision,
                    supplyIdByRef,
                    doc.InLanguage))).ToArray())).ToArray();

        var content = new StructuredRecipeContent(3, contentRevision, sourceRevision, servings, lines, sections);

        string? evidence = null;
        if (authority is not null)
        {
            var deterministicOpId = operationId ?? RecipeDeterministicIdentity.DeriveId(recipeId, $"seed-op:{contentRevision}");
            var prepared = FoodMappingQualification.Prepare(
                new StructuredRecipeExport(recipeId, content, schemaOrgJson),
                authority,
                deterministicOpId);
            content = prepared.Export.Content;
            evidence = prepared.Evidence;
        }

        SchemaOrgRecipeMapper.ValidateContent(content);
        return (content, evidence);
    }

    private static RecipeIngredientLineDto[] BuildIngredientLines(
        Guid recipeId,
        SchemaOrgRecipeDocument doc,
        IReadOnlyList<string>? overrideIngredientTexts,
        string? sourceRef,
        string origin,
        string[] protectedFields)
    {
        var count = doc.Supply.Count;
        if (overrideIngredientTexts is { Count: > 0 } && count == 0)
        {
            return overrideIngredientTexts
                .Where(x => !string.IsNullOrWhiteSpace(x))
                .Select((raw, i) => SchemaOrgRecipeMapper.ParseTolerantIngredientLine(
                    raw,
                    sourceRef,
                    origin,
                    protectedFields,
                    null,
                    () => RecipeDeterministicIdentity.DeriveId(recipeId, $"supply-{i + 1:D2}")))
                .ToArray();
        }

        var lines = new List<RecipeIngredientLineDto>(count);
        for (var i = 0; i < count; i++)
        {
            var supply = doc.Supply[i];
            var lineId = RecipeDeterministicIdentity.DeriveId(recipeId, supply.Identifier);
            var rawIngredient = i < doc.RecipeIngredient.Count ? doc.RecipeIngredient[i] : null;
            var parsedFallback = !string.IsNullOrWhiteSpace(rawIngredient)
                ? SchemaOrgRecipeMapper.ParseTolerantIngredientLine(rawIngredient, sourceRef, origin, protectedFields, supply.Name, () => lineId)
                : null;

            var (amount, amountText, unit, scaling) = ExtractSupplyQuantity(supply, parsedFallback);
            var description = !string.IsNullOrWhiteSpace(parsedFallback?.Description)
                ? parsedFallback.Description
                : string.IsNullOrWhiteSpace(supply.Description)
                    ? supply.Name
                    : $"{supply.Name} ({supply.Description})";

            lines.Add(new RecipeIngredientLineDto
            {
                Id = lineId,
                Description = description,
                Amount = amount,
                AmountText = amountText,
                Unit = unit,
                Scaling = scaling,
                Package = null,
                Shopping = new RecipeShoppingAssociationDto(supply.Name.Trim(), null, null),
                Provenance = new RecipeIngredientProvenanceDto(origin, sourceRef, protectedFields)
            });
        }
        return [.. lines];
    }

    private static (GroceryQuantity? Amount, string? AmountText, RecipeUnitDto? Unit, string Scaling) ExtractSupplyQuantity(
        SchemaOrgHowToSupply supply,
        RecipeIngredientLineDto? fallback)
    {
        if (supply.RequiredQuantity is not { } qv)
            return (null, null, null, "proportional");

        var scalingMode = GetPropertyString(qv.AdditionalProperty, "scalingMode");
        var scaling = string.Equals(scalingMode, "fixed", StringComparison.OrdinalIgnoreCase) ? "fixed" : "proportional";
        var unitText = string.IsNullOrWhiteSpace(qv.UnitText) ? null : qv.UnitText.Trim();
        var unit = unitText is null ? null : SchemaOrgRecipeMapper.NormalizeTolerantUnit(unitText);

        var num = GetPropertyInt(qv.AdditionalProperty, "numerator");
        var den = GetPropertyInt(qv.AdditionalProperty, "denominator");
        GroceryQuantity? amount = null;
        string? amountText = null;

        if (num is > 0 && den is > 0)
        {
            amount = QuantityMath.Parse($"{num.Value}/{den.Value}");
            amountText = fallback?.Amount == amount ? fallback?.AmountText : null;
        }
        else if (qv.Value is { } val && double.IsFinite(val) && val > 0)
        {
            amount = QuantityMath.Parse(val.ToString("G15", CultureInfo.InvariantCulture));
            amountText = fallback?.Amount == amount ? fallback?.AmountText : null;
        }
        else if (fallback?.Amount is not null)
        {
            amount = fallback.Amount;
            amountText = fallback.AmountText;
        }

        return (amount, amountText, unit, scaling);
    }

    private static Dictionary<string, Guid> BuildSupplyIdLookup(SchemaOrgRecipeDocument doc, RecipeIngredientLineDto[] lines)
    {
        var map = new Dictionary<string, Guid>(StringComparer.Ordinal);
        for (var i = 0; i < doc.Supply.Count && i < lines.Length; i++)
            map[doc.Supply[i].Identifier] = lines[i].Id;
        return map;
    }

    private static string? GetPropertyString(IReadOnlyList<SchemaOrgPropertyValue>? props, string name)
    {
        if (props is null) return null;
        foreach (var p in props)
        {
            if (string.Equals(p.Name, name, StringComparison.Ordinal) && p.Value.ValueKind == JsonValueKind.String)
                return p.Value.GetString();
        }
        return null;
    }

    private static int? GetPropertyInt(IReadOnlyList<SchemaOrgPropertyValue>? props, string name)
    {
        if (props is null) return null;
        foreach (var p in props)
        {
            if (string.Equals(p.Name, name, StringComparison.Ordinal) && p.Value.ValueKind == JsonValueKind.Number && p.Value.TryGetInt32(out var v))
                return v;
        }
        return null;
    }

    private static void ValidateRawBoundary1Structure(JsonElement root)
    {
        foreach (var prop in root.EnumerateObject())
        {
            if (ForbiddenRootKeys.Contains(prop.Name))
                throw new InvalidDataException($"Forbidden Boundary 1 property '{prop.Name}'.");
        }

        if (root.TryGetProperty("supply", out var supply) && supply.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in supply.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object && item.TryGetProperty("additionalProperty", out _))
                    throw new InvalidDataException("additionalProperty must be placed on QuantitativeValue, never on HowToSupply.");
            }
        }

        if (root.TryGetProperty("recipeInstructions", out var instructions) && instructions.ValueKind == JsonValueKind.Array)
        {
            foreach (var section in instructions.EnumerateArray())
            {
                if (section.ValueKind != JsonValueKind.Object
                    || !section.TryGetProperty("itemListElement", out var steps)
                    || steps.ValueKind != JsonValueKind.Array)
                    continue;
                foreach (var step in steps.EnumerateArray())
                {
                    if (step.ValueKind != JsonValueKind.Object) continue;
                    if (step.TryGetProperty("supply", out _) || step.TryGetProperty("tool", out _)
                        || step.TryGetProperty("name", out _) || step.TryGetProperty("additionalProperty", out _))
                        throw new InvalidDataException("HowToStep cannot contain supply, tool, name, or additionalProperty.");
                }
            }
        }
    }

    private static void ValidateDocumentInvariants(SchemaOrgRecipeDocument doc)
    {
        if (!string.Equals(doc.Context, "https://schema.org/", StringComparison.Ordinal))
            throw new InvalidDataException("@context must be 'https://schema.org/'.");
        if (!string.Equals(doc.Type, "Recipe", StringComparison.Ordinal))
            throw new InvalidDataException("@type must be 'Recipe'.");
        if (string.IsNullOrWhiteSpace(doc.InLanguage) || !LowercaseBcp47Regex().IsMatch(doc.InLanguage))
            throw new InvalidDataException("inLanguage must be a lowercase BCP-47 tag.");
        if (string.IsNullOrWhiteSpace(doc.Name))
            throw new InvalidDataException("Recipe name is required.");
        if (doc.Supply is null || doc.Tool is null || doc.RecipeIngredient is null || doc.RecipeInstructions is null)
            throw new InvalidDataException("Supply, tool, recipeIngredient, and recipeInstructions are required.");

        var supplyIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var s in doc.Supply)
        {
            if (s.Type != "HowToSupply" || string.IsNullOrWhiteSpace(s.Identifier) || string.IsNullOrWhiteSpace(s.Name) || !supplyIds.Add(s.Identifier))
                throw new InvalidDataException($"Invalid HowToSupply '{s.Identifier}'.");
        }

        foreach (var sec in doc.RecipeInstructions)
        {
            if (sec.Type != "HowToSection" || string.IsNullOrWhiteSpace(sec.Identifier) || sec.ItemListElement is null)
                throw new InvalidDataException("Invalid HowToSection.");
            foreach (var step in sec.ItemListElement)
            {
                if (step.Type != "HowToStep" || string.IsNullOrWhiteSpace(step.Identifier) || step.Text is null || step.ItemListElement is null)
                    throw new InvalidDataException("Invalid HowToStep.");
                foreach (var dir in step.ItemListElement)
                {
                    if (dir.Type != "HowToDirection" || string.IsNullOrWhiteSpace(dir.Identifier))
                        throw new InvalidDataException("Invalid HowToDirection.");
                }
            }
        }
    }
}
