using System.Text.Encodings.Web;
using System.Text.Json;

namespace RecipeApi.Services.Ai;

internal static class CompactRecipePromptSummaryBuilder
{
    internal const int MaxFallbackLength = 4000;

    private static readonly JsonSerializerOptions ReadableJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    internal static string Build(string recipeJson)
    {
        try
        {
            using var doc = JsonDocument.Parse(recipeJson);
            var summary = Project(doc.RootElement);
            if (summary.Count > 0) return JsonSerializer.Serialize(summary, ReadableJson);
        }
        catch (JsonException) { }
        return Truncate(recipeJson);
    }

    private static Dictionary<string, object> Project(JsonElement root)
    {
        var summary = new Dictionary<string, object>();
        if (root.ValueKind != JsonValueKind.Object) return summary;

        foreach (var fact in new[] { "inLanguage", "name", "recipeCuisine", "recipeYield" })
        {
            if (root.TryGetProperty(fact, out var value)
                && value.ValueKind is JsonValueKind.String or JsonValueKind.Number
                && !string.IsNullOrWhiteSpace(value.ToString()))
                summary[fact] = value.ToString();
        }
        AddLines(summary, "recipeIngredient", root, "recipeIngredient");
        AddLines(summary, "steps", root, "recipeInstructions");
        return summary;
    }

    private static void AddLines(Dictionary<string, object> summary, string key, JsonElement root, string property)
    {
        if (!root.TryGetProperty(property, out var value)) return;
        var lines = Lines(value).ToArray();
        if (lines.Length > 0) summary[key] = lines;
    }

    private static IEnumerable<string> Lines(JsonElement element)
    {
        switch (element.ValueKind)
        {
            case JsonValueKind.String:
                return string.IsNullOrWhiteSpace(element.GetString()) ? [] : [element.GetString()!.Trim()];
            case JsonValueKind.Array:
                return element.EnumerateArray().SelectMany(Lines);
            case JsonValueKind.Object:
                if (element.TryGetProperty("text", out var text) && Lines(text).ToArray() is { Length: > 0 } own) return own;
                return element.TryGetProperty("itemListElement", out var children) ? Lines(children) : [];
            default:
                return [];
        }
    }

    private static string Truncate(string text) =>
        text.Length <= MaxFallbackLength ? text : text[..MaxFallbackLength];
}
