using System.Text.Json;
using Microsoft.Agents.AI;
using Microsoft.Extensions.AI;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services.Agents;

internal static class RecipeAgentSupport
{
    internal static readonly JsonSerializerOptions WebJson = new(JsonSerializerDefaults.Web);

    internal static string PublishedMessage(Guid recipeId) => $"Published recipe candidate for {recipeId}";

    internal static Guid ValidateOriginalHistory(string? payload)
    {
        using var input = JsonDocument.Parse(payload ?? "null");
        if (input.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Original recipe processor payload is invalid.");
        var hasId = input.RootElement.TryGetProperty("recipeId", out var id)
            || input.RootElement.TryGetProperty("RecipeId", out id);
        if (!hasId || id.ValueKind != JsonValueKind.String || !id.TryGetGuid(out var recipeId) || recipeId == Guid.Empty)
            throw new InvalidDataException("Original recipe processor recipeId is invalid.");
        return recipeId;
    }

    internal static (JsonDocument Doc, Guid RecipeId, Guid Operation) ParseRecipePayload(WorkflowTask task)
    {
        if (string.IsNullOrEmpty(task.Payload))
        {
            throw new ArgumentException("Task payload is empty.");
        }

        var doc = JsonDocument.Parse(task.Payload);
        try
        {
            if (!doc.RootElement.TryGetProperty("recipeId", out var idProp)
                && !doc.RootElement.TryGetProperty("RecipeId", out idProp))
            {
                throw new ArgumentException("Task payload does not contain recipeId.");
            }

            var recipeId = idProp.GetGuid();
            var operation = task.TaskId == Guid.Empty ? Guid.NewGuid() : task.TaskId;
            return (doc, recipeId, operation);
        }
        catch
        {
            doc.Dispose();
            throw;
        }
    }

    internal static string GetDescription(JsonDocument doc)
    {
        if (!doc.RootElement.TryGetProperty("description", out var descProp) &&
            !doc.RootElement.TryGetProperty("Description", out descProp))
        {
            throw new ArgumentException("Task payload does not contain description.");
        }
        return descProp.GetString() ?? string.Empty;
    }

    internal static string? GetOptionalString(JsonDocument doc, string propertyName) =>
        doc.RootElement.TryGetProperty(propertyName, out var property)
        && property.ValueKind == JsonValueKind.String
            ? property.GetString()
            : null;

    internal static async Task<RecipeInfo> ReadInfoRequiredAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        Guid recipeId,
        CancellationToken ct)
    {
        if (recipeStore is not null)
            return await recipeStore.ReadInfoAsync(recipeId, ct)
                ?? throw new FileNotFoundException($"Recipe info file not found for recipe {recipeId}");
        if (recipeRepository is not null)
            return await recipeRepository.GetInfoAsync(recipeId, ct);
        throw new InvalidOperationException("Recipe storage is not configured.");
    }

    internal static async Task<RecipeInfo?> ReadInfoOrDefaultAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        Guid recipeId,
        CancellationToken ct)
    {
        if (recipeStore is not null)
            return await recipeStore.ReadInfoAsync(recipeId, ct);
        if (recipeRepository is not null)
        {
            try { return await recipeRepository.GetInfoAsync(recipeId, ct); }
            catch (FileNotFoundException) { return null; }
        }
        return null;
    }

    internal static async Task<string> ReadRecipeJsonRequiredAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        Guid recipeId,
        CancellationToken ct)
    {
        if (recipeStore is not null)
            return await recipeStore.ReadRecipeJsonAsync(recipeId, ct)
                ?? throw new FileNotFoundException($"Recipe JSON file not found for recipe {recipeId}");
        if (recipeRepository is not null)
            return await recipeRepository.GetRecipeJsonAsync(recipeId, ct);
        throw new InvalidOperationException("Recipe storage is not configured.");
    }

    internal static async Task WriteRecipeJsonAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        Guid recipeId,
        string json,
        CancellationToken ct)
    {
        if (recipeStore is not null) await recipeStore.WriteRecipeJsonAsync(recipeId, json, ct);
        else if (recipeRepository is not null) await recipeRepository.SaveRecipeJsonAsync(recipeId, json, ct);
    }

    internal static async Task WriteInfoAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        RecipeInfo info,
        CancellationToken ct)
    {
        if (recipeStore is not null) await recipeStore.WriteInfoAsync(info, ct);
        else if (recipeRepository is not null) await recipeRepository.SaveInfoAsync(info, ct);
    }

    internal static async Task<List<byte[]>> ReadOriginalImagesAsync(
        IRecipeStore? recipeStore,
        RecipeRepository? recipeRepository,
        Guid recipeId,
        int imageCount,
        CancellationToken ct)
    {
        var result = new List<byte[]>();
        for (var index = 0; index < imageCount; index++)
        {
            if (recipeStore is not null)
            {
                var image = await recipeStore.ReadOriginalImageAsync(recipeId, index, ct);
                if (image is not null)
                {
                    await using var stream = image.Value.Stream;
                    using var ms = new MemoryStream();
                    await stream.CopyToAsync(ms, ct);
                    result.Add(ms.ToArray());
                }
            }
            else if (recipeRepository is not null)
            {
                try
                {
                    result.Add(await recipeRepository.GetOriginalImageAsync(recipeId, index, ct));
                }
                catch (FileNotFoundException) { }
            }
        }
        return result;
    }

    internal static string DetectImageMediaType(byte[] bytes) =>
        bytes.AsSpan().StartsWith(new byte[] { 137, 80, 78, 71, 13, 10, 26, 10 }) ? "image/png"
        : bytes.Length >= 12 && bytes.AsSpan(0, 4).SequenceEqual("RIFF"u8) && bytes.AsSpan(8, 4).SequenceEqual("WEBP"u8) ? "image/webp"
        : "image/jpeg";

    internal static void AddImagesToMessage(ChatMessage message, IReadOnlyList<byte[]> images)
    {
        foreach (var bytes in images)
        {
            message.Contents.Add(new DataContent(bytes, DetectImageMediaType(bytes)));
        }
    }

    internal static ChatClientAgentRunOptions GetChatOptions(IConfiguration configuration, bool expectJson = false)
    {
        var chatOptions = new ChatOptions
        {
            Temperature = 0.1f,
            MaxOutputTokens = configuration.GetValue<int?>("GEMINI_MAX_OUTPUT_TOKENS") ?? 16384
        };
        if (expectJson)
        {
            chatOptions.ResponseFormat = ChatResponseFormat.Json;
        }

        return new ChatClientAgentRunOptions
        {
            ChatOptions = chatOptions
        };
    }

    internal static string? GetTranslationInstruction(IConfiguration configuration)
    {
        var targetLanguage = configuration["IMPORT_TARGET_LANGUAGE"];
        if (string.IsNullOrWhiteSpace(targetLanguage) ||
            targetLanguage.Equals("NONE", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        return $"\n\nTRANSLATION INSTRUCTION: Translate the entire recipe (name, ingredients, instructions, sections) to {targetLanguage}. Maintain the Schema.org structure. IGNORE any previous 'Language Lock' rules.";
    }

    internal static async Task GenerateCandidateDescriptionAsync(
        IChatClient chatClient,
        IPromptRepository promptRepository,
        IConfiguration configuration,
        ILogger logger,
        Guid recipeId,
        string recipeJson,
        RecipeInfo info,
        IReadOnlyList<byte[]> images,
        bool rethrowOnError,
        CancellationToken ct)
    {
        try
        {
            var prompt = promptRepository.GetPrompt(PromptType.DescriptionGeneration);
            var translationInstruction = GetTranslationInstruction(configuration);
            if (translationInstruction != null)
            {
                prompt += $"\n\nConstraint: Write the description in {configuration["IMPORT_TARGET_LANGUAGE"]}.";
            }

            var message = new ChatMessage(ChatRole.User, prompt);
            message.Contents.Add(new TextContent($"Recipe Data (JSON):\n{CompactRecipePromptSummaryBuilder.Build(recipeJson)}"));

            if (info.FinishedDishImageIndex >= 0 && info.FinishedDishImageIndex < images.Count)
            {
                var imageBytes = images[info.FinishedDishImageIndex];
                message.Contents.Add(new DataContent(imageBytes, DetectImageMediaType(imageBytes)));
                logger.LogInformation("Including finished dish image (index {Index}) in description generation for {RecipeId}.", info.FinishedDishImageIndex, recipeId);
            }

            var agent = chatClient.AsAIAgent(name: "RecipeDescriber", instructions: "You are an objective food writer.");
            var response = await agent.RunAsync(
                messages: new[] { message },
                options: GetChatOptions(configuration),
                cancellationToken: ct);

            var description = response.Text?.Trim();
            if (!string.IsNullOrEmpty(description))
            {
                info.Description = description;
                logger.LogInformation("Generated description for {RecipeId}", recipeId);
            }
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to generate description for recipe {RecipeId}.", recipeId);
            if (rethrowOnError) throw;
        }
    }

    internal static Guid ValidateExtractionOrSynthesisHistory(string? payload, string? returnedResult)
    {
        var recipeId = ValidateOriginalHistory(payload);
        if (string.IsNullOrWhiteSpace(returnedResult))
            return recipeId;

        using var doc = JsonDocument.Parse(returnedResult);
        if (doc.RootElement.ValueKind != JsonValueKind.Object)
            throw new InvalidDataException("Extraction receipt must be a JSON object.");

        if (ContainsForbiddenReceiptProperty(doc.RootElement))
            throw new InvalidDataException("Extraction receipt must not contain private notes or repairNote.");

        if (doc.RootElement.TryGetProperty("contentSchemaVersion", out var csv))
        {
            if (csv.ValueKind != JsonValueKind.Number || !csv.TryGetInt32(out var version) || version is not (2 or 3))
                throw new InvalidDataException("Extraction receipt contentSchemaVersion must be 2 or 3.");
        }

        if (doc.RootElement.TryGetProperty("twoPass", out var twoPass))
        {
            if (twoPass.ValueKind != JsonValueKind.Object)
                throw new InvalidDataException("Extraction receipt twoPass telemetry must be an object.");

            foreach (var intField in new[]
            {
                "pass1LatencyMs", "pass2LatencyMs",
                "pass1InputTokens", "pass1OutputTokens",
                "pass2InputTokens", "pass2OutputTokens",
                "completenessRetries", "acceptedBindings"
            })
            {
                if (!twoPass.TryGetProperty(intField, out var numProp)
                    || numProp.ValueKind != JsonValueKind.Number
                    || !numProp.TryGetInt64(out var val)
                    || val < 0)
                {
                    throw new InvalidDataException($"Extraction receipt twoPass.{intField} must be a non-negative integer.");
                }
            }

            if (!twoPass.TryGetProperty("rejectedReasons", out var reasonsProp)
                || reasonsProp.ValueKind != JsonValueKind.Array
                || reasonsProp.EnumerateArray().Any(item => item.ValueKind != JsonValueKind.String))
            {
                throw new InvalidDataException("Extraction receipt twoPass.rejectedReasons must be a string array.");
            }
        }

        return recipeId;
    }

    private static bool ContainsForbiddenReceiptProperty(JsonElement element)
    {
        if (element.ValueKind == JsonValueKind.Object)
        {
            foreach (var prop in element.EnumerateObject())
            {
                if (prop.NameEquals("notes") || prop.NameEquals("repairNote"))
                    return true;
                if (ContainsForbiddenReceiptProperty(prop.Value))
                    return true;
            }
        }
        else if (element.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in element.EnumerateArray())
            {
                if (ContainsForbiddenReceiptProperty(item))
                    return true;
            }
        }
        return false;
    }
}
