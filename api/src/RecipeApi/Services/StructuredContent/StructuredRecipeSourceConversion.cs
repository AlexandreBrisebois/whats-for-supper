using RecipeApi.Services.Recipes;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services;

internal static class StructuredRecipeSourceConversion
{
    private sealed record SourceSupplyObservation(string Name, string? UnitText, GroceryQuantity? Quantity);

    // This is preparation for a witnessed new source, not conversion of a saved
    // legacy or human-owned recipe. The publication owner still guards membership.
    internal static StructuredRecipeExport PrepareFreshSource(Guid id, string normalizedJson, string? sourceUrl)
    {
        var parsed = RecipeExtractionParser.ParseAndNormalize(normalizedJson);
        if (!parsed.IsSemanticallyComplete || parsed.Recipe?.RecipeIngredient is null)
            throw new InvalidDataException("Fresh source needs complete ingredient and step text.");
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(id, normalizedJson, sourceUrl, authority: null, origin: "source");
        return new StructuredRecipeExport(id, content, normalizedJson);
    }

    // A reported correction selects saved human wording from the guarded launch,
    // never a second provider response or today's mutable recipe row.
    internal static StructuredRecipeExport PrepareReviewedSource(RecipePublicationFields saved)
    {
        if (saved.Ingredients is null || saved.RawMetadata is null || saved.StructuredContent is not null || saved.IsReady)
            throw new InvalidDataException("Reviewed source needs captured editable content.");
        var raw = JsonNode.Parse(saved.RawMetadata) as JsonObject
            ?? throw new InvalidDataException("Reviewed source metadata is invalid.");
        raw["recipeIngredient"] = JsonSerializer.SerializeToNode(RecipeMapper.DeserializeIngredients(saved.Ingredients));
        if (!string.IsNullOrWhiteSpace(saved.Name)) raw["name"] = saved.Name;
        var prepared = PrepareFreshSource(saved.Id, raw.ToJsonString(), saved.SourceUrl);
        var lines = prepared.Content.IngredientLines.Select(line => line with
        {
            Provenance = new("human", prepared.Content.SourceRevision, StructuredRecipeFormatting.ProtectedFacts)
        }).ToArray();
        var result = prepared with { Content = prepared.Content with { IngredientLines = lines } };
        SchemaOrgRecipeMapper.ValidateContent(result.Content, rawMetadata: result.RawMetadata);
        return result;
    }

    // Version1 sharing contains text, not structured quantity or retained source
    // authority. A new local aggregate owns these exact strings and fresh IDs.
    internal static StructuredRecipeExport PrepareSharedSource(Guid id, string rawMetadata, string? sourceUrl)
    {
        using var raw = JsonDocument.Parse(rawMetadata);
        var texts = raw.RootElement.GetProperty("recipeIngredient").Deserialize<string[]>()
            ?? throw new InvalidDataException("Shared ingredient text is missing.");
        // A share may explicitly declare a basis even though its ingredient
        // strings carry no structured quantity evidence. Missing/unusable basis
        // stays unknown; never infer it from the title or instruction text.
        int? servings = raw.RootElement.TryGetProperty("servings", out var declared)
            && declared.ValueKind == JsonValueKind.Number && declared.TryGetInt32(out var count) && count > 0 ? count : null;
        var source = new Recipe { Id = id, SourceUrl = sourceUrl, RawMetadata = rawMetadata };
        var lines = texts.Select(text => new RecipeIngredientLineDto
        {
            Id = Guid.NewGuid(),
            Description = text,
            Amount = null,
            AmountText = null,
            Unit = null,
            Package = null,
            Scaling = "proportional",
            Shopping = new(text, null, null),
            Provenance = new("legacy_unknown", null, StructuredRecipeFormatting.ProtectedFacts)
        }).ToArray();
        var content = new StructuredRecipeContent(2, StructuredRecipeFormatting.NewRevision(),
            StructuredRecipeFormatting.InspectSourceRevision(source), servings,
            lines, ConvertInstructions(rawMetadata, Guid.NewGuid, Guid.NewGuid, StructuredRecipeFormatting.NewRevision));
        var export = new StructuredRecipeExport(id, content, rawMetadata);
        SchemaOrgRecipeMapper.ValidateContent(content, rawMetadata: rawMetadata);
        return export;
    }

    internal static StructuredRecipeExport PrepareSynthesizedSource(Guid id, string normalizedJson)
    {
        var (content, _) = SchemaOrgRecipeMapper.FromSchemaOrg(id, normalizedJson, sourceUrl: null, authority: null, origin: "source");
        return new StructuredRecipeExport(id, content, normalizedJson);
    }

    internal static IReadOnlyList<RecipeIngredientLineDto> ConvertLines(Recipe recipe, Func<Guid> newId)
    {
        var texts = RecipeMapper.DeserializeIngredients(recipe.Ingredients);
        // An explicit current empty array is authoritative over retained supply.
        if (texts.Count == 0 && recipe.Ingredients is not null) return [];
        var observations = ReadSourceSupplyObservations(recipe);
        if (observations.Count != texts.Count) throw new InvalidDataException("Legacy conversion requires explicit reconciliation.");
        return texts.Select((text, index) =>
        {
            if (string.IsNullOrWhiteSpace(text)) throw new InvalidDataException("Legacy conversion requires explicit reconciliation.");
            var observation = observations[index]; // Same captured collection, not identity matching across revisions.
            var amount = observation.Quantity;
            string? notation = null;
            var description = text;
            RecipeUnitDto? unit = null;
            if (amount is not null)
            {
                // A proved unique source association is necessary but not sufficient.
                // Split only a losslessly representable exact prefix; never scan arbitrary prose.
                var suffix = string.IsNullOrWhiteSpace(observation.UnitText) ? observation.Name : $"{observation.UnitText} {observation.Name}";
                if (!text.EndsWith(" " + suffix, StringComparison.Ordinal) ||
                    QuantityMath.Parse(text[..^(suffix.Length + 1)]) != amount)
                    throw new InvalidDataException("Trusted legacy facts cannot be represented losslessly; conversion deferred.");
                notation = text[..^(suffix.Length + 1)];
                description = observation.Name;
                unit = string.IsNullOrWhiteSpace(observation.UnitText) ? null : new(observation.UnitText, null);
            }
            else if (!string.IsNullOrWhiteSpace(observation.UnitText))
            {
                if (text != $"{observation.UnitText} {observation.Name}")
                    throw new InvalidDataException("Trusted unit cannot be represented losslessly; conversion deferred.");
                description = observation.Name;
                unit = new(observation.UnitText, null);
            }
            var row = new RecipeIngredientLineDto
            {
                Id = newId(),
                Description = description,
                Amount = amount,
                AmountText = notation,
                Unit = unit,
                Scaling = "proportional",
                Package = null,
                Shopping = new(observation.Name, null, null),
                Provenance = new("unknown", null, StructuredRecipeFormatting.ProtectedFacts)
            };
            if (StructuredRecipeFormatting.Render(row) != text) throw new InvalidDataException("Legacy wording needs explicit reconciliation.");
            return row;
        }).ToArray();
    }

    internal static Dictionary<int, JsonElement> BindSupplies(List<string> ingredients, JsonElement supply)
    {
        if (supply.ValueKind != JsonValueKind.Array) return [];
        var entries = supply.EnumerateArray().ToArray();
        var normalized = ingredients.Select(NormalizeName).ToArray();
        var candidates = entries.Select(entry =>
        {
            var name = StructuredRecipeFormatting.Text(entry, "name");
            if (string.IsNullOrWhiteSpace(name)) return Array.Empty<int>();
            var pattern = @"(?<![\p{L}\p{M}\p{N}])" + Regex.Escape(NormalizeName(name)) + @"(?![\p{L}\p{M}\p{N}])";
            return Enumerable.Range(0, normalized.Length).Where(i => Regex.IsMatch(normalized[i], pattern, RegexOptions.CultureInvariant)).ToArray();
        }).ToArray();
        var result = new Dictionary<int, JsonElement>();
        for (var i = 0; i < entries.Length; i++)
        {
            if (candidates[i].Length != 1) continue;
            var line = candidates[i][0];
            if (candidates.Count(matches => matches.Contains(line)) == 1) result[line] = entries[i];
        }
        return result;
    }

    internal static IReadOnlyList<RecipeInstructionSectionDto> ConvertInstructions(
        string? raw, Func<Guid> sectionId, Func<Guid> stepId, Func<string> textRevision)
    {
        if (string.IsNullOrWhiteSpace(raw)) return [];
        using var document = JsonDocument.Parse(raw);
        if (!document.RootElement.TryGetProperty("recipeInstructions", out var instructions) || instructions.ValueKind == JsonValueKind.Null) return [];
        var sections = new List<RecipeInstructionSectionDto>();
        var loose = new List<RecipeInstructionStepDto>();
        RecipeInstructionStepDto Step(JsonElement value) => new(stepId(), value.ValueKind == JsonValueKind.String ? value.GetString()!
            : value.TryGetProperty("text", out var text) && text.ValueKind == JsonValueKind.String ? text.GetString()!
            : throw new InvalidDataException("Unsupported legacy instruction; conversion deferred."), textRevision(), []);
        foreach (var value in instructions.ValueKind == JsonValueKind.Array ? instructions.EnumerateArray().ToArray() : new[] { instructions })
        {
            if (value.ValueKind == JsonValueKind.Object && value.TryGetProperty("itemListElement", out var children))
            {
                if (loose.Count > 0) { sections.Add(new(sectionId(), null, loose.ToArray())); loose.Clear(); }
                if (children.ValueKind != JsonValueKind.Array) throw new InvalidDataException("Unsupported legacy section.");
                sections.Add(new(sectionId(), value.TryGetProperty("name", out var name) ? name.GetString() : null,
                    children.EnumerateArray().Select(Step).ToArray()));
            }
            else loose.Add(Step(value));
        }
        if (loose.Count > 0) sections.Add(new(sectionId(), null, loose.ToArray()));
        return sections;
    }

    private static List<SourceSupplyObservation> ReadSourceSupplyObservations(Recipe recipe)
    {
        var ingredients = RecipeMapper.DeserializeIngredients(recipe.Ingredients ?? "[]");
        using var metadata = StructuredRecipeFormatting.Metadata(recipe.RawMetadata);
        var root = metadata?.RootElement;
        var source = root is { ValueKind: JsonValueKind.Object } value &&
            (value.TryGetProperty("recipeIngredient", out var retained) || value.TryGetProperty("ingredients", out retained))
            && retained.ValueKind == JsonValueKind.Array ? retained : default;
        var supply = root is { ValueKind: JsonValueKind.Object } data && data.TryGetProperty("supply", out var supplies)
            && supplies.ValueKind == JsonValueKind.Array ? supplies : default;
        if (recipe.Ingredients is null && source.ValueKind == JsonValueKind.Array && source.EnumerateArray().All(x => x.ValueKind == JsonValueKind.String))
            ingredients = source.EnumerateArray().Select(x => x.GetString()!).ToList();
        var coherent = source.ValueKind == JsonValueKind.Array && source.GetArrayLength() == ingredients.Count
            && source.EnumerateArray().Select(x => x.ValueKind == JsonValueKind.String ? x.GetString()?.Trim() : null)
                .SequenceEqual(ingredients.Select(x => x.Trim()), StringComparer.Ordinal);
        if (ingredients.Count == 0 && supply.ValueKind == JsonValueKind.Array)
            ingredients = supply.EnumerateArray().Select(x => StructuredRecipeFormatting.Text(x, "name")).Where(x => x is not null).Select(x => x!).ToList();
        var bindings = coherent ? BindSupplies(ingredients, supply) : new Dictionary<int, JsonElement>();
        var result = new List<SourceSupplyObservation>(ingredients.Count);
        for (var index = 0; index < ingredients.Count; index++)
        {
            var text = ingredients[index];
            var item = bindings.GetValueOrDefault(index);
            var name = StructuredRecipeFormatting.Text(item, "name") ?? text;
            var required = item.ValueKind == JsonValueKind.Object && item.TryGetProperty("requiredQuantity", out var nested) ? nested : default;
            var unit = StructuredRecipeFormatting.Text(item, "unitText") ?? StructuredRecipeFormatting.Text(required, "unitText");
            var retainedToken = StructuredRecipeFormatting.NumericToken(item, "quantity") ?? StructuredRecipeFormatting.NumericToken(required, "value");
            var quantity = bindings.ContainsKey(index) ? ObserveBoundSourceQuantity(text, name, unit, retainedToken) : null;
            result.Add(new SourceSupplyObservation(name, unit, quantity));
        }
        return result;
    }

    private static GroceryQuantity? ObserveBoundSourceQuantity(string currentIngredient, string name, string? unit, string? retainedNumberToken)
    {
        var text = NormalizeWhitespace(currentIngredient);
        var suffix = NormalizeWhitespace(string.IsNullOrWhiteSpace(unit) ? name : $"{unit} {name}");
        var source = text.EndsWith(" " + suffix, StringComparison.OrdinalIgnoreCase)
            ? QuantityMath.Parse(text[..^(suffix.Length + 1)]) : null;
        source ??= ReadQualifiedSource(text, name, unit);
        if (source is null && retainedNumberToken is not null)
        {
            var token = double.TryParse(retainedNumberToken, CultureInfo.InvariantCulture, out var parsedNumber) && parsedNumber == 0
                ? "0" : retainedNumberToken;
            source = QuantityMath.Parse(token);
        }
        return source;
    }

    private static GroceryQuantity? ReadQualifiedSource(string text, string name, string? unit)
    {
        if (text.Length > 256 || string.IsNullOrWhiteSpace(unit) || string.IsNullOrWhiteSpace(name)) return null;
        const string preparation = @"(?:(?:finely |roughly )?(?:chopped|diced|sliced|minced)|haché[es]?|émincé[es]?)";
        var description = @"^(?:" + preparation + @" )?" + Regex.Escape(NormalizeWhitespace(name))
            + @"(?:, " + preparation + @")?$";
        for (var amountEnd = text.IndexOf(' '); amountEnd > 0; amountEnd = text.IndexOf(' ', amountEnd + 1))
        {
            var amount = QuantityMath.Parse(text[..amountEnd]);
            if (amount is null) continue;
            var remainder = text[(amountEnd + 1)..];
            for (var unitEnd = remainder.IndexOf(' '); unitEnd > 0; unitEnd = remainder.IndexOf(' ', unitEnd + 1))
            {
                if (GroceryUnit.Read(remainder[..unitEnd]) == GroceryUnit.Read(unit)
                    && Regex.IsMatch(remainder[(unitEnd + 1)..], description, RegexOptions.IgnoreCase | RegexOptions.CultureInvariant))
                    return amount;
            }
        }
        return null;
    }

    private static string NormalizeWhitespace(string text) => Regex.Replace(text.Normalize(NormalizationForm.FormC), @"\s+", " ").Trim();

    private static string NormalizeName(string text) => Regex.Replace(text.Normalize(NormalizationForm.FormC).ToUpperInvariant(), @"\s+", " ").Trim();
}
