using System.Text.Json;
using System.Text.Json.Serialization;
using RecipeApi.Models;

namespace RecipeApi.Services.Extraction;

internal sealed class TolerantNutritionJsonConverter : JsonConverter<NutritionInformation>
{
    public override NutritionInformation? Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options)
    {
        using var document = JsonDocument.ParseValue(ref reader);
        if (document.RootElement.ValueKind != JsonValueKind.Object)
        {
            return null;
        }

        var root = document.RootElement;
        return new NutritionInformation
        {
            Calories = ReadStringOrNumber(root, "calories"),
            FatContent = ReadStringOrNumber(root, "fatContent"),
            SaturatedFatContent = ReadStringOrNumber(root, "saturatedFatContent"),
            SodiumContent = ReadStringOrNumber(root, "sodiumContent"),
            CarbohydrateContent = ReadStringOrNumber(root, "carbohydrateContent"),
            FiberContent = ReadStringOrNumber(root, "fiberContent"),
            SugarContent = ReadStringOrNumber(root, "sugarContent"),
            ProteinContent = ReadStringOrNumber(root, "proteinContent")
        };
    }

    public override void Write(Utf8JsonWriter writer, NutritionInformation value, JsonSerializerOptions options) =>
        throw new NotSupportedException("Recipe extraction nutrition is read-only at this boundary.");

    private static string? ReadStringOrNumber(JsonElement obj, string propertyName)
    {
        if (!obj.TryGetPropertyIgnoreCase(propertyName, out var el))
        {
            return null;
        }

        return el.ValueKind switch
        {
            JsonValueKind.String => el.GetString(),
            JsonValueKind.Number => el.GetRawText(),
            _ => null
        };
    }
}
