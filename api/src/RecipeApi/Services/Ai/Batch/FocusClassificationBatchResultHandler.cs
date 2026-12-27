using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services.Ai.Batch;

public sealed class FocusClassificationBatchResultHandler(
    RecipeDbContext db,
    IRecipeSearchDocumentBuilder documentBuilder,
    RecipeInfoSyncService infoSync,
    IClock clock,
    ILogger<FocusClassificationBatchResultHandler> logger) : IBatchResultHandler
{
    public string JobKind => AiBatchJobKind.FocusClassification;

    public static string BuildPrompt(Recipe recipe)
    {
        var vegetarianHint = recipe.IsVegetarian switch
        {
            true => "true",
            false => "false",
            null => "null"
        };

        return $$"""
            Classify the main-dish focus tags for this recipe.
            Select zero or more canonical IDs from: ["beef", "poultry", "pork", "fish", "pasta"].
            Base your decision on the primary protein or pasta base of the dish.
            Ignore condiments, sauces, and stocks (such as fish sauce, sauce de poisson, oyster sauce, worcestershire, chicken broth, or beef stock).
            If isVegetarian is true, do not include beef, poultry, pork, or fish.
            Return [] if none apply.

            Return ONLY valid JSON matching:
            {"focuses":["beef"|"poultry"|"pork"|"fish"|"pasta"]}

            Recipe Name: {{recipe.Name}}
            Recipe Description: {{recipe.Description}}
            Recipe Ingredients: {{JsonSerializer.Serialize(RecipeMapper.GetUnscaledIngredientLines(recipe))}}
            isVegetarian: {{vegetarianHint}}
            """;
    }

    public async Task<BatchItemOutcome> HandleAsync(AiBatchJobItem item, GeminiBatchResult result, CancellationToken ct)
    {
        var recipe = await db.Recipes.SingleOrDefaultAsync(x => x.Id == item.RecipeId, ct);
        if (recipe is null || recipe.DeletedAt is not null)
        {
            logger.LogInformation("Discarding focus classification batch item {BatchItemId} for recipe {RecipeId}: recipe is missing or deleted",
                item.Id, item.RecipeId);
            return BatchItemOutcome.Superseded();
        }

        if (result.Error is not null)
        {
            return BatchItemOutcome.Failed(result.Error);
        }

        if (string.IsNullOrWhiteSpace(result.Text))
        {
            return BatchItemOutcome.Failed("Gemini returned no text for focus classification.");
        }

        string[]? parsed;
        try
        {
            parsed = ParseFocuses(result.Text);
        }
        catch (JsonException ex)
        {
            return BatchItemOutcome.Failed($"Gemini returned invalid focus classification JSON: {ex.Message}");
        }

        if (parsed is null)
        {
            return BatchItemOutcome.Failed("Gemini focus classification response did not contain a focuses array.");
        }

        var normalized = RecipeFocusClassifier.NormalizeFocuses(parsed, recipe.IsVegetarian);
        recipe.Focuses = normalized;
        recipe.UpdatedAt = clock.UtcNow;

        var document = await SearchIndexWorkflow.LockDocumentAsync(db, item.RecipeId, ct);
        if (document is not null)
        {
            var content = documentBuilder.Build(recipe);
            document.SearchMetadata = content.SearchMetadata;
        }

        var snapshot = recipe;
        return BatchItemOutcome.Succeeded() with
        {
            AfterCommit = token => infoSync.SyncAsync(snapshot, token)
        };
    }

    private static string[]? ParseFocuses(string rawText)
    {
        var text = rawText.Trim();
        if (text.StartsWith("```", StringComparison.Ordinal))
        {
            var firstNewline = text.IndexOf('\n');
            var lastFence = text.LastIndexOf("```", StringComparison.Ordinal);
            if (firstNewline >= 0 && lastFence > firstNewline)
            {
                text = text[(firstNewline + 1)..lastFence].Trim();
            }
        }

        using var doc = JsonDocument.Parse(text);
        if (doc.RootElement.ValueKind == JsonValueKind.Array)
        {
            return ReadStringArray(doc.RootElement);
        }

        if (doc.RootElement.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in doc.RootElement.EnumerateObject())
            {
                if (string.Equals(property.Name, "focuses", StringComparison.OrdinalIgnoreCase)
                    && property.Value.ValueKind == JsonValueKind.Array)
                {
                    return ReadStringArray(property.Value);
                }
            }
        }

        return null;
    }

    private static string[] ReadStringArray(JsonElement array) =>
        array.EnumerateArray()
            .Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString()!)
            .ToArray();
}
