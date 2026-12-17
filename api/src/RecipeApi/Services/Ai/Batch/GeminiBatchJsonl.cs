using System.Text.Json;

namespace RecipeApi.Services.Ai.Batch;

internal static class GeminiBatchJsonl
{
    private const int ThinkingBudget = 4000;
    private const int MaxOutputTokens = 2048;

    public static void WriteRequest(Stream destination, GeminiBatchRequest request)
    {
        using (var json = new Utf8JsonWriter(destination))
        {
            json.WriteStartObject();
            json.WriteString("key", request.Key);
            json.WriteStartObject("request");
            json.WriteStartArray("contents");
            json.WriteStartObject();
            json.WriteString("role", "user");
            json.WriteStartArray("parts");
            json.WriteStartObject();
            json.WriteString("text", request.Text);
            json.WriteEndObject();
            if (request.Image is not null)
            {
                json.WriteStartObject();
                json.WriteStartObject("inlineData");
                json.WriteString("mimeType", request.ImageMimeType);
                json.WriteBase64String("data", request.Image);
                json.WriteEndObject();
                json.WriteEndObject();
            }
            json.WriteEndArray();
            json.WriteEndObject();
            json.WriteEndArray();
            json.WriteStartObject("generationConfig");
            json.WriteStartObject("thinkingConfig");
            json.WriteBoolean("includeThoughts", true);
            json.WriteNumber("thinkingBudget", ThinkingBudget);
            json.WriteEndObject();
            json.WriteNumber("maxOutputTokens", MaxOutputTokens);
            json.WriteStartObject("imageConfig");
            json.WriteString("aspectRatio", Agents.RecipeHeroAgent.ImageAspectRatio);
            json.WriteString("imageSize", Agents.RecipeHeroAgent.ImageSize);
            json.WriteEndObject();
            json.WriteEndObject();
            json.WriteEndObject();
            json.WriteEndObject();
        }
        destination.WriteByte((byte)'\n');
    }

    public static GeminiBatchResult ReadContentResult(string line)
    {
        using var document = JsonDocument.Parse(line);
        var root = document.RootElement;
        var key = root.GetProperty("key").GetString()!;
        if (ReadError(root) is { } error) return new(key) { Error = error };

        var parts = FinalParts(root).ToArray();
        var text = parts.Where(x => x.TryGetProperty("text", out _)).Select(x => x.GetProperty("text").GetString()).LastOrDefault();
        var image = parts.Where(x => x.TryGetProperty("inlineData", out _)).Select(x => x.GetProperty("inlineData")).LastOrDefault();
        return image.ValueKind != JsonValueKind.Object
            ? new(key) { Text = text }
            : new(key) { Text = text, Image = image.GetProperty("data").GetBytesFromBase64(), ImageMimeType = image.GetProperty("mimeType").GetString() };
    }

    public static GeminiBatchResult ReadEmbeddingResult(JsonElement entry)
    {
        var key = entry.GetProperty("metadata").GetProperty("key").GetString()!;
        return ReadError(entry) is { } error
            ? new(key) { Error = error }
            : new(key) { Embedding = entry.GetProperty("response").GetProperty("embedding").GetProperty("values").Deserialize<float[]>() };
    }

    private static string? ReadError(JsonElement entry) =>
        !entry.TryGetProperty("error", out var error) ? null
        : error.ValueKind == JsonValueKind.Object && error.TryGetProperty("message", out var message) ? message.GetString()
        : "Gemini returned an error without details.";

    private static IEnumerable<JsonElement> FinalParts(JsonElement root)
    {
        if (!root.TryGetProperty("response", out var response)
            || !response.TryGetProperty("candidates", out var candidates)
            || candidates.GetArrayLength() == 0
            || !candidates[0].TryGetProperty("content", out var content)
            || !content.TryGetProperty("parts", out var parts)) return [];
        return parts.EnumerateArray()
            .Where(x => !x.TryGetProperty("thought", out var thought) || thought.ValueKind != JsonValueKind.True);
    }
}
