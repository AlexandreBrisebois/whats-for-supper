using System.Diagnostics;
using System.Text.Json;
using Microsoft.Extensions.AI;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;
using RecipeApi.Utils;

namespace RecipeApi.Services.Agents;

public sealed record TwoPassTelemetryReceipt(
    long Pass1LatencyMs,
    long Pass2LatencyMs,
    long Pass1InputTokens,
    long Pass1OutputTokens,
    long Pass2InputTokens,
    long Pass2OutputTokens,
    int CompletenessRetries,
    int AcceptedBindings,
    IReadOnlyList<string> RejectedReasons);

public sealed record TwoPassExtractionOutcome(
    SchemaOrgRecipeDocument Document,
    string NormalizedJson,
    int AcceptedBindings,
    IReadOnlyList<string> RejectedReasons,
    TwoPassTelemetryReceipt Telemetry);

public static class TwoPassRecipeExtractionCoordinator
{
    private static readonly float[] JitterTemperatures = [0.1f, 0.2f, 0.0f, 0.3f];

    public static async Task<TwoPassExtractionOutcome> BindStepsAndAssembleAsync(
        IChatClient chatClient,
        IPromptRepository promptRepository,
        IConfiguration configuration,
        ILogger logger,
        Guid recipeId,
        SchemaOrgRecipe pass1Recipe,
        string? fallbackSourceUrl,
        CancellationToken ct,
        long pass1LatencyMs = 0,
        long pass1InputTokens = 0,
        long pass1OutputTokens = 0)
    {
        var skeleton = SchemaOrgStepDirectionAssembler.AssembleDocument(pass1Recipe, null, recipeId, fallbackSourceUrl);
        var skeletonJson = SchemaOrgRecipeDocumentWriter.Serialize(skeleton.Document);

        var stepIds = skeleton.Document.RecipeInstructions
            .SelectMany(sec => sec.ItemListElement)
            .Select(st => st.Identifier)
            .ToArray();

        var pass2Stopwatch = Stopwatch.StartNew();
        long pass2InputTokens = 0;
        long pass2OutputTokens = 0;
        var completenessRetries = 0;

        Pass2StepBindingResponse? pass2 = null;
        if (stepIds.Length > 0 && skeleton.Document.Supply.Count > 0)
        {
            var instructions = promptRepository.GetPrompt(PromptType.RecipeStepBinding);
            var userText = $"Bind consuming ingredient occurrences for this Schema.org Recipe JSON:\n\n{skeletonJson}";
            var firstAttempt = await RunPass2WithRetryAsync(chatClient, configuration, logger, recipeId, instructions, userText, ct);
            pass2 = firstAttempt.Response;
            pass2InputTokens += firstAttempt.InputTokens;
            pass2OutputTokens += firstAttempt.OutputTokens;

            if (pass2 is not null && NeedsTrailingCompletenessRetry(pass2, stepIds, skeleton.Document.Supply.Count))
            {
                completenessRetries++;
                logger.LogInformation("Pass-2 trailing steps had 0 bindings for {RecipeId}; running completeness retry.", recipeId);
                var retryText = $"{userText}\n\nIMPORTANT: Your previous response omitted bindings for trailing step(s) ({string.Join(", ", stepIds[^Math.Min(2, stepIds.Length)..])}). Return bindings for EVERY step in the recipe.";
                var retried = await RunPass2WithRetryAsync(chatClient, configuration, logger, recipeId, instructions, retryText, ct);
                pass2InputTokens += retried.InputTokens;
                pass2OutputTokens += retried.OutputTokens;
                if (retried.Response is not null && CountBindings(retried.Response) >= CountBindings(pass2))
                    pass2 = retried.Response;
            }
        }
        pass2Stopwatch.Stop();

        var assembled = SchemaOrgStepDirectionAssembler.AssembleDocument(pass1Recipe, pass2, recipeId, fallbackSourceUrl);
        if (assembled.RejectedReasons.Count > 0)
        {
            logger.LogInformation(
                "Pass-2 step binding for {RecipeId}: accepted={Accepted}, rejected={RejectedCount} ({Reasons})",
                recipeId,
                assembled.AcceptedBindings,
                assembled.RejectedReasons.Count,
                string.Join(", ", assembled.RejectedReasons.Distinct(StringComparer.Ordinal)));
        }

        var normalizedJson = SchemaOrgRecipeDocumentWriter.Serialize(assembled.Document);
        var telemetry = new TwoPassTelemetryReceipt(
            pass1LatencyMs,
            pass2Stopwatch.ElapsedMilliseconds,
            pass1InputTokens,
            pass1OutputTokens,
            pass2InputTokens,
            pass2OutputTokens,
            completenessRetries,
            assembled.AcceptedBindings,
            assembled.RejectedReasons);
        return new TwoPassExtractionOutcome(assembled.Document, normalizedJson, assembled.AcceptedBindings, assembled.RejectedReasons, telemetry);
    }

    private static async Task<(Pass2StepBindingResponse? Response, long InputTokens, long OutputTokens)> RunPass2WithRetryAsync(
        IChatClient chatClient,
        IConfiguration configuration,
        ILogger logger,
        Guid recipeId,
        string instructions,
        string userText,
        CancellationToken ct)
    {
        var agent = chatClient.AsAIAgent(name: "RecipeStepBinder", instructions: instructions);
        long inputTokens = 0;
        long outputTokens = 0;
        foreach (var temp in JitterTemperatures)
        {
            var options = RecipeAgentSupport.GetChatOptions(configuration, expectJson: true);
            options.ChatOptions!.Temperature = temp;
            try
            {
                var response = await agent.RunAsync(
                    messages: [new ChatMessage(ChatRole.User, userText)],
                    options: options,
                    cancellationToken: ct);
                inputTokens += response.Usage?.InputTokenCount ?? 0;
                outputTokens += response.Usage?.OutputTokenCount ?? 0;
                var sanitized = JsonUtils.SanitizeJson(response.Text ?? string.Empty);
                if (string.IsNullOrWhiteSpace(sanitized))
                    continue;

                using var doc = JsonDocument.Parse(sanitized);
                if (doc.RootElement.ValueKind != JsonValueKind.Object)
                    continue;
                if (!doc.RootElement.TryGetProperty("steps", out _))
                    return (new Pass2StepBindingResponse([]), inputTokens, outputTokens);

                var parsed = JsonSerializer.Deserialize<Pass2StepBindingResponse>(sanitized, RecipeAgentSupport.WebJson)
                    ?? new Pass2StepBindingResponse([]);
                return (parsed, inputTokens, outputTokens);
            }
            catch (JsonException ex)
            {
                logger.LogWarning(ex, "Pass-2 JSON parse failed for {RecipeId} at temperature {Temperature}", recipeId, temp);
            }
        }

        return (null, inputTokens, outputTokens);
    }

    private static bool NeedsTrailingCompletenessRetry(Pass2StepBindingResponse pass2, string[] stepIds, int supplyCount)
    {
        if (stepIds.Length < 2 || supplyCount == 0)
            return false;

        var totalBindings = CountBindings(pass2);
        if (totalBindings == 0)
            return false;

        var byStep = pass2.Steps
            .Where(s => !string.IsNullOrWhiteSpace(s.StepId))
            .GroupBy(s => s.StepId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => g.First().Bindings?.Count ?? 0, StringComparer.Ordinal);

        var lastStepId = stepIds[^1];
        return byStep.GetValueOrDefault(lastStepId) == 0;
    }

    private static int CountBindings(Pass2StepBindingResponse response) =>
        response.Steps.Sum(s => s.Bindings?.Count ?? 0);
}
