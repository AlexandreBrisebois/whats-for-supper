using System.Text.Json;
using Microsoft.Extensions.AI;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

/// <summary>Quiet, ingredient-only classifier used by the migration backfill.</summary>
public sealed class ClassifyRecipeVegetarianProcessor(
    RecipeDbContext db,
    IChatClient chatClient,
    VegetarianClassificationPolicy policy,
    IClock clock) : IWorkflowProcessor
{
    public string ProcessorName => "ClassifyRecipeVegetarian";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        var recipeId = ReadRecipeId(task.Payload);
        var recipe = await db.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return new { recipeId, outcome = "not-found" };

        var ingredients = ReadIngredients(recipe.Ingredients).ToArray();
        if (ingredients.Length == 0) return new { recipeId, outcome = "unknown-no-ingredients" };

        try
        {
            var prompt = $$"""
                You classify one observable recipe fact. {{policy.BuildPromptRules()}}
                Return only valid JSON exactly matching { "isVegetarian": true | false | null }.
                Ingredients: {{string.Join("\n", ingredients)}}
                """;
            var response = await chatClient.GetResponseAsync(prompt, cancellationToken: ct);
            var result = JsonSerializer.Deserialize<Result>(ExtractJsonPayload(response.Text), new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
            if (result?.IsVegetarian is not bool isVegetarian)
                return new { recipeId, outcome = "unknown-insufficient-ingredients" };

            recipe.IsVegetarian = isVegetarian;
            recipe.UpdatedAt = clock.UtcNow;
            await db.SaveChangesAsync(ct);
            return new { recipeId, outcome = "classified", isVegetarian };
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            throw;
        }
    }

    private static Guid ReadRecipeId(string? payload)
    {
        using var json = JsonDocument.Parse(payload ?? throw new ArgumentException("Task payload is empty."));
        if (!json.RootElement.TryGetProperty("recipeId", out var id) || !id.TryGetGuid(out var recipeId))
            throw new ArgumentException("Task payload does not contain recipeId.");
        return recipeId;
    }

    internal static Guid ValidateOriginalHistory(string? payload, string? returned)
    {
        WorkflowProcessorHistory.ReadObservation<JsonElement>(payload ?? "null");
        var recipeId = ReadRecipeId(payload);
        var result = WorkflowProcessorHistory.ReadObservation<JsonElement>(returned ?? "null");
        if (recipeId == Guid.Empty || result.ValueKind != JsonValueKind.Object
            || !result.TryGetProperty("recipeId", out var recipe) || recipe.ValueKind != JsonValueKind.String
            || !recipe.TryGetGuid(out var observedRecipe) || observedRecipe != recipeId
            || !result.TryGetProperty("outcome", out var outcome) || outcome.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("Original vegetarian classification receipt differs from its invocation.");
        var hasFact = result.TryGetProperty("isVegetarian", out var fact);
        var valid = outcome.GetString() switch
        {
            "classified" => hasFact && fact.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "not-found" or "unknown-no-ingredients" or "unknown-insufficient-ingredients" => !hasFact,
            _ => false
        };
        if (!valid) throw new InvalidDataException("Original vegetarian classification outcome is inconsistent.");
        // The returned boolean/outcome is an original receipt, not independent
        // proof of ingredient, policy, provider or committed mutation authority.
        // Unknown result extensions remain retained and unqualified.
        return recipeId;
    }

    private static string ExtractJsonPayload(string? response)
    {
        var trimmed = response?.Trim() ?? string.Empty;
        if (!trimmed.StartsWith("```", StringComparison.Ordinal)) return trimmed;

        var contentStart = trimmed.IndexOf('\n');
        var contentEnd = trimmed.LastIndexOf("```", StringComparison.Ordinal);
        if (contentStart < 0 || contentEnd <= contentStart) return trimmed;

        return trimmed[(contentStart + 1)..contentEnd].Trim();
    }

    private static IEnumerable<string> ReadIngredients(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) yield break;
        JsonDocument document;
        try { document = JsonDocument.Parse(value); } catch (JsonException) { yield break; }
        using (document)
        {
            if (document.RootElement.ValueKind != JsonValueKind.Array) yield break;
            foreach (var item in document.RootElement.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(item.GetString())) yield return item.GetString()!;
                else if (item.ValueKind == JsonValueKind.Object && item.TryGetProperty("name", out var name) && name.ValueKind == JsonValueKind.String && !string.IsNullOrWhiteSpace(name.GetString())) yield return name.GetString()!;
            }
        }
    }

    [System.Diagnostics.CodeAnalysis.SuppressMessage("Performance", "CA1812:Avoid uninstantiated internal classes", Justification = "Instantiated via JSON deserialization.")]
    private sealed class Result { public bool? IsVegetarian { get; set; } }
}
