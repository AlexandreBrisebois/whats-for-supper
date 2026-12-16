using System.Text.Json;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public static class SchemaOrgRecipeDocumentWriter
{
    private static readonly JsonSerializerOptions IndentedCamelJson = new(JsonDefaults.CamelCase)
    {
        WriteIndented = true
    };

    public static string Serialize(SchemaOrgRecipeDocument document) =>
        JsonSerializer.Serialize(document, IndentedCamelJson);

    public static string Write(
        StructuredRecipeContent content,
        string? existingRawMetadata = null,
        string? name = null,
        string? description = null,
        string? sourceName = null,
        bool syncTotalTime = false,
        string? totalTime = null,
        Guid? recipeId = null,
        string? inLanguage = null,
        string? prepTime = null,
        string? cookTime = null,
        string? isBasedOn = null,
        string? recipeCuisine = null,
        bool? isVegetarian = null,
        bool defaultUnnamedSingleSection = false)
    {
        var existing = TryParseExisting(existingRawMetadata);
        var resolvedLanguage = !string.IsNullOrWhiteSpace(inLanguage)
            ? inLanguage.Trim().ToLowerInvariant()
            : ResolveInLanguage(existing, existingRawMetadata);
        var publisher = ResolvePublisher(sourceName, existing, existingRawMetadata);
        var resolvedIsBasedOn = !string.IsNullOrWhiteSpace(isBasedOn) ? isBasedOn.Trim() : existing?.IsBasedOn;
        var resolvedPrepTime = !string.IsNullOrWhiteSpace(prepTime) ? prepTime.Trim() : existing?.PrepTime;
        var resolvedCookTime = !string.IsNullOrWhiteSpace(cookTime) ? cookTime.Trim() : existing?.CookTime;
        var resolvedTotalTime = syncTotalTime
            ? (string.IsNullOrWhiteSpace(totalTime) ? null : totalTime.Trim())
            : existing?.TotalTime;
        var resolvedCuisine = !string.IsNullOrWhiteSpace(recipeCuisine) ? recipeCuisine.Trim() : existing?.RecipeCuisine;
        var resolvedDiets = ResolveSuitableForDiet(existing?.SuitableForDiet, isVegetarian);
        var resolvedName = !string.IsNullOrWhiteSpace(name) ? name.Trim() : existing?.Name ?? "Untitled Recipe";
        var resolvedDescription = description is not null
            ? (string.IsNullOrWhiteSpace(description) ? null : description)
            : existing?.Description;

        var existingSupplies = existing?.Supply ?? [];
        var supplies = new List<SchemaOrgHowToSupply>(content.IngredientLines.Count);
        var supplyMetaByLineId = new Dictionary<Guid, (string Identifier, string Name)>();
        var claimedExisting = new HashSet<int>();
        var usedIdentifiers = new HashSet<string>(StringComparer.Ordinal);

        for (var i = 0; i < content.IngredientLines.Count; i++)
        {
            var line = content.IngredientLines[i];
            var matchedIdx = FindMatchingExistingSupplyIndex(existingSupplies, claimedExisting, i, line, recipeId);
            SchemaOrgHowToSupply? existingSupply = null;
            if (matchedIdx >= 0)
            {
                claimedExisting.Add(matchedIdx);
                existingSupply = existingSupplies[matchedIdx];
            }

            var identifier = existingSupply is not null && !string.IsNullOrWhiteSpace(existingSupply.Identifier)
                ? existingSupply.Identifier
                : RecipeDeterministicIdentity.DeriveSupplySlug(i + 1, line.Shopping.Name);
            while (!usedIdentifiers.Add(identifier))
                identifier = $"{identifier}-{i + 1}";

            supplyMetaByLineId[line.Id] = (identifier, line.Shopping.Name);
            supplies.Add(new SchemaOrgHowToSupply(
                "HowToSupply",
                identifier,
                line.Shopping.Name,
                existingSupply?.Description,
                BuildQuantitativeValue(line)));
        }

        var existingStepsById = (existing?.RecipeInstructions ?? [])
            .SelectMany(sec => sec.ItemListElement)
            .ToDictionary(st => st.Identifier, StringComparer.Ordinal);

        var sections = new List<SchemaOrgHowToSection>(content.InstructionSections.Count);
        for (var sIdx = 0; sIdx < content.InstructionSections.Count; sIdx++)
        {
            var sec = content.InstructionSections[sIdx];
            var secIdentifier = RecipeDeterministicIdentity.SectionIdentifier(sIdx + 1);
            var steps = new List<SchemaOrgHowToStep>(sec.Steps.Count);

            for (var stIdx = 0; stIdx < sec.Steps.Count; stIdx++)
            {
                var step = sec.Steps[stIdx];
                var stepIdentifier = RecipeDeterministicIdentity.StepIdentifier(sIdx + 1, stIdx + 1);
                existingStepsById.TryGetValue(stepIdentifier, out var existingStep);
                var existingDir = existingStep?.ItemListElement.FirstOrDefault();

                var dirSupplies = BuildDirectionSupplies(step, sIdx + 1, stIdx + 1, supplyMetaByLineId);
                var direction = new SchemaOrgHowToDirection(
                    "HowToDirection",
                    existingDir?.Identifier ?? RecipeDeterministicIdentity.DirectionIdentifier(sIdx + 1, stIdx + 1),
                    1,
                    step.Text,
                    existingDir?.PerformTime,
                    existingDir?.Tool ?? [],
                    dirSupplies);

                steps.Add(new SchemaOrgHowToStep("HowToStep", stepIdentifier, stIdx + 1, step.Text, [direction]));
            }

            var sectionName = defaultUnnamedSingleSection && content.InstructionSections.Count == 1 && string.IsNullOrWhiteSpace(sec.Name)
                ? "Instructions"
                : sec.Name;
            sections.Add(new SchemaOrgHowToSection("HowToSection", secIdentifier, sIdx + 1, sectionName, steps));
        }

        var doc = new SchemaOrgRecipeDocument(
            "https://schema.org/",
            "Recipe",
            resolvedLanguage,
            resolvedName,
            resolvedDescription,
            publisher,
            resolvedIsBasedOn,
            ResolveRecipeYield(content.Servings, existing?.RecipeYield),
            resolvedPrepTime,
            resolvedCookTime,
            resolvedTotalTime,
            resolvedCuisine,
            existing?.RecipeCategory,
            resolvedDiets,
            content.IngredientLines.Select(StructuredRecipeContentStore.Render).ToList(),
            supplies,
            existing?.Tool ?? [],
            sections,
            existing?.Comment is { Count: > 0 } ? existing.Comment : null,
            existing?.Nutrition);

        return Serialize(doc);
    }

    private static SchemaOrgOrganization? ResolvePublisher(
        string? sourceName,
        SchemaOrgRecipeDocument? existing,
        string? existingRawMetadata)
    {
        if (!string.IsNullOrWhiteSpace(sourceName))
            return new SchemaOrgOrganization("Organization", sourceName.Trim());
        if (existing?.Publisher is not null)
            return existing.Publisher;
        if (!string.IsNullOrWhiteSpace(existingRawMetadata))
        {
            try
            {
                using var doc = JsonDocument.Parse(existingRawMetadata);
                if (doc.RootElement.TryGetProperty("sourceName", out var sn)
                    && sn.ValueKind == JsonValueKind.String
                    && !string.IsNullOrWhiteSpace(sn.GetString()))
                {
                    return new SchemaOrgOrganization("Organization", sn.GetString()!.Trim());
                }
            }
            catch (JsonException) { }
        }
        return null;
    }

    private static List<string>? ResolveSuitableForDiet(IReadOnlyList<string>? existingDiets, bool? isVegetarian)
    {
        const string vegUri = "https://schema.org/VegetarianDiet";
        var list = existingDiets is not null ? new List<string>(existingDiets) : [];
        if (isVegetarian == true)
        {
            if (!list.Any(d => d.Contains("VegetarianDiet", StringComparison.OrdinalIgnoreCase)))
                list.Add(vegUri);
        }
        else if (isVegetarian == false)
        {
            list.RemoveAll(d => d.Contains("VegetarianDiet", StringComparison.OrdinalIgnoreCase));
        }
        return list.Count > 0 ? list : null;
    }

    private static SchemaOrgRecipeDocument? TryParseExisting(string? existingRawMetadata)
    {
        if (string.IsNullOrWhiteSpace(existingRawMetadata))
            return null;
        try
        {
            using var raw = JsonDocument.Parse(existingRawMetadata);
            if (SchemaOrgRecipeDocumentReader.IsV3Document(raw.RootElement))
                return SchemaOrgRecipeDocumentReader.ParseStrict(existingRawMetadata);

            var legacy = RecipeExtractionParser.ParseAndNormalize(existingRawMetadata).Recipe;
            if (legacy is null) return null;
            return SchemaOrgStepDirectionAssembler.AssembleDocument(legacy, null, Guid.Empty).Document;
        }
        catch (Exception ex) when (ex is JsonException or InvalidDataException)
        {
            return null;
        }
    }

    private static string ResolveInLanguage(SchemaOrgRecipeDocument? existing, string? rawMetadata)
    {
        if (existing is not null && !string.IsNullOrWhiteSpace(existing.InLanguage))
            return existing.InLanguage.ToLowerInvariant();
        if (!string.IsNullOrWhiteSpace(rawMetadata))
        {
            try
            {
                using var doc = JsonDocument.Parse(rawMetadata);
                if (doc.RootElement.TryGetProperty("languageCode", out var lc) && lc.ValueKind == JsonValueKind.String
                    && !string.IsNullOrWhiteSpace(lc.GetString()))
                    return lc.GetString()!.Trim().ToLowerInvariant();
            }
            catch (JsonException) { }
        }
        return "en";
    }

    private static string? ResolveRecipeYield(int? servings, string? existingYield)
    {
        if (servings is null) return null;
        var existingCount = RecipeServings.FromMetadata(
            existingYield is null ? null : JsonSerializer.Serialize(new { recipeYield = existingYield }));
        return existingCount == servings ? existingYield : $"{servings} portions";
    }

    private static SchemaOrgQuantitativeValue? BuildQuantitativeValue(RecipeIngredientLineDto line)
    {
        if (line.Amount is { Kind: "scalar", Value: { } rational }
            && long.TryParse(rational.N, out var n) && long.TryParse(rational.D, out var d) && d > 0)
        {
            var props = new List<SchemaOrgPropertyValue>
            {
                new("PropertyValue", "numerator", JsonSerializer.SerializeToElement(n)),
                new("PropertyValue", "denominator", JsonSerializer.SerializeToElement(d)),
                new("PropertyValue", "scalingMode", JsonSerializer.SerializeToElement(line.Scaling))
            };
            return new SchemaOrgQuantitativeValue("QuantitativeValue", Math.Round((double)n / d, 4), line.Unit?.Text, props);
        }

        if (line.Unit is not null)
        {
            var props = new List<SchemaOrgPropertyValue>
            {
                new("PropertyValue", "scalingMode", JsonSerializer.SerializeToElement(line.Scaling))
            };
            return new SchemaOrgQuantitativeValue("QuantitativeValue", null, line.Unit.Text, props);
        }

        return null;
    }

    private static int FindMatchingExistingSupplyIndex(
        IReadOnlyList<SchemaOrgHowToSupply> existingSupplies,
        HashSet<int> claimedExisting,
        int preferredIndex,
        RecipeIngredientLineDto line,
        Guid? recipeId)
    {
        if (recipeId is { } rid && rid != Guid.Empty)
        {
            for (var idx = 0; idx < existingSupplies.Count; idx++)
            {
                if (!claimedExisting.Contains(idx)
                    && RecipeDeterministicIdentity.DeriveId(rid, existingSupplies[idx].Identifier) == line.Id)
                    return idx;
            }
        }

        if (preferredIndex < existingSupplies.Count
            && !claimedExisting.Contains(preferredIndex)
            && string.Equals(existingSupplies[preferredIndex].Name, line.Shopping.Name, StringComparison.OrdinalIgnoreCase))
            return preferredIndex;

        for (var idx = 0; idx < existingSupplies.Count; idx++)
        {
            if (!claimedExisting.Contains(idx)
                && string.Equals(existingSupplies[idx].Name, line.Shopping.Name, StringComparison.OrdinalIgnoreCase))
                return idx;
        }

        return -1;
    }

    private static List<SchemaOrgDirectionSupply> BuildDirectionSupplies(
        RecipeInstructionStepDto step,
        int sectionPos,
        int stepPos,
        IReadOnlyDictionary<Guid, (string Identifier, string Name)> supplyMetaByLineId)
    {
        var result = new List<SchemaOrgDirectionSupply>();
        var idx = 0;
        foreach (var raw in step.Bindings)
        {
            var binding = CookingStepProjectionModels.ReadBinding(raw);
            if (binding is null || !supplyMetaByLineId.TryGetValue(binding.IngredientLineId, out var supplyMeta))
                continue;

            idx++;
            var bindId = RecipeDeterministicIdentity.BindingIdentifier(sectionPos, stepPos, idx);
            var props = new List<SchemaOrgPropertyValue>
            {
                new("PropertyValue", "supplyRef", JsonSerializer.SerializeToElement(supplyMeta.Identifier)),
                new("PropertyValue", "bindingRole", JsonSerializer.SerializeToElement(binding.Role)),
                new("PropertyValue", "quote", JsonSerializer.SerializeToElement(binding.Span.ExpectedText))
            };

            if (binding.Payload.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in binding.Payload.EnumerateObject())
                {
                    if (prop.Name is "supplyRef" or "bindingRole" or "quote") continue;
                    props.Add(new SchemaOrgPropertyValue("PropertyValue", prop.Name, prop.Value.Clone()));
                }
            }

            var proseUnit = binding.Payload.ValueKind == JsonValueKind.Object
                && binding.Payload.TryGetProperty("proseUnit", out var pu) && pu.ValueKind == JsonValueKind.String
                ? pu.GetString()
                : null;
            double? val = binding.Payload.ValueKind == JsonValueKind.Object
                && binding.Payload.TryGetProperty("numerator", out var num) && num.TryGetInt32(out var nv)
                && binding.Payload.TryGetProperty("denominator", out var den) && den.TryGetInt32(out var dv) && dv > 0
                ? Math.Round((double)nv / dv, 4)
                : null;

            result.Add(new SchemaOrgDirectionSupply(
                "HowToSupply",
                bindId,
                supplyMeta.Name,
                new SchemaOrgQuantitativeValue("QuantitativeValue", val, proseUnit, props)));
        }
        return result;
    }
}
