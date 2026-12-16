using System.Globalization;
using System.Text.Json;
using System.Text.Json.Serialization;
using RecipeApi.Models;

namespace RecipeApi.Services.Extraction;

internal sealed class TolerantSupplyListJsonConverter : JsonConverter<List<HowToSupply>>
{
    public override List<HowToSupply> Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        using var document = JsonDocument.ParseValue(ref reader);
        if (document.RootElement.ValueKind != JsonValueKind.Array)
        {
            return [];
        }

        var supplies = new List<HowToSupply>();
        foreach (var item in document.RootElement.EnumerateArray())
        {
            if (item.ValueKind == JsonValueKind.String)
            {
                var name = item.GetString();
                if (!string.IsNullOrWhiteSpace(name))
                {
                    supplies.Add(new HowToSupply { Name = name });
                }
                continue;
            }

            if (item.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            var supplyId = item.TryGetPropertyIgnoreCase("identifier", out var idEl) && idEl.ValueKind == JsonValueKind.String
                ? idEl.GetString()
                : null;
            var supplyName = item.TryGetPropertyIgnoreCase("name", out var nameEl) && nameEl.ValueKind == JsonValueKind.String
                ? nameEl.GetString()
                : null;
            var supplyDescription = item.TryGetPropertyIgnoreCase("description", out var descEl) && descEl.ValueKind == JsonValueKind.String
                ? descEl.GetString()
                : null;

            QuantitativeValue? requiredQuantity = null;
            if (item.TryGetPropertyIgnoreCase("requiredQuantity", out var reqEl))
            {
                if (reqEl.ValueKind == JsonValueKind.Object)
                {
                    double? value = reqEl.TryGetPropertyIgnoreCase("value", out var valEl)
                        ? TryParseQuantityValue(valEl)
                        : null;
                    string? unitText = reqEl.TryGetPropertyIgnoreCase("unitText", out var unitTextEl) && unitTextEl.ValueKind == JsonValueKind.String
                        ? unitTextEl.GetString()
                        : null;
                    string? unitCode = reqEl.TryGetPropertyIgnoreCase("unitCode", out var unitCodeEl) && unitCodeEl.ValueKind == JsonValueKind.String
                        ? unitCodeEl.GetString()
                        : null;
                    List<SchemaOrgPropertyValue>? additionalProperty = reqEl.TryGetPropertyIgnoreCase("additionalProperty", out var addEl)
                        && addEl.ValueKind == JsonValueKind.Array
                        ? JsonSerializer.Deserialize<List<SchemaOrgPropertyValue>>(addEl.GetRawText(), options)
                        : null;

                    requiredQuantity = new QuantitativeValue
                    {
                        Value = value,
                        UnitText = unitText,
                        UnitCode = unitCode,
                        AdditionalProperty = additionalProperty
                    };
                }
                else if (reqEl.ValueKind == JsonValueKind.Number && reqEl.TryGetDouble(out var directValue) && double.IsFinite(directValue))
                {
                    requiredQuantity = new QuantitativeValue { Value = directValue };
                }
            }

            supplies.Add(new HowToSupply
            {
                Identifier = supplyId,
                Name = supplyName,
                Description = supplyDescription,
                RequiredQuantity = requiredQuantity
            });
        }

        return supplies;
    }

    public override void Write(Utf8JsonWriter writer, List<HowToSupply> value, JsonSerializerOptions options) =>
        throw new NotSupportedException("Recipe extraction supply is read-only at this boundary.");

    private static double? TryParseQuantityValue(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Number)
        {
            return element.TryGetDouble(out var number) && double.IsFinite(number) ? number : null;
        }

        if (element.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        var raw = element.GetString()?.Trim();
        if (string.IsNullOrEmpty(raw))
        {
            return null;
        }

        if (double.TryParse(raw, NumberStyles.Float, CultureInfo.InvariantCulture, out var invariantValue) && double.IsFinite(invariantValue))
        {
            return invariantValue;
        }

        var spaceParts = raw.Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries);
        if (spaceParts.Length == 2 &&
            double.TryParse(spaceParts[0].Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var whole) &&
            TryParseSimpleFraction(spaceParts[1], out var fractional))
        {
            var combined = whole >= 0 ? whole + fractional : whole - fractional;
            return double.IsFinite(combined) ? combined : null;
        }

        if (TryParseSimpleFraction(raw, out var fractionValue) && double.IsFinite(fractionValue))
        {
            return fractionValue;
        }

        if (raw.Contains(',', StringComparison.Ordinal) &&
            double.TryParse(raw.Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var commaDecimal) &&
            double.IsFinite(commaDecimal))
        {
            return commaDecimal;
        }

        return null;
    }

    private static bool TryParseSimpleFraction(string text, out double value)
    {
        value = 0;
        var parts = text.Split('/');
        if (parts.Length != 2)
        {
            return false;
        }

        if (!double.TryParse(parts[0].Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var numerator) ||
            !double.TryParse(parts[1].Trim().Replace(',', '.'), NumberStyles.Float, CultureInfo.InvariantCulture, out var denominator) ||
            denominator == 0)
        {
            return false;
        }

        value = numerator / denominator;
        return true;
    }
}
