using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.AI;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Categorization;
using RecipeApi.Services.Recipes;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public class CategorizeRecipeProcessor(
    RecipeDbContext db,
    RecipeCategorizer categorizer,
    RecipeInfoSyncService infoSync,
    IScheduleEventPublisher publisher,
    ILogger<CategorizeRecipeProcessor> logger) : IWorkflowProcessor
{
    public CategorizeRecipeProcessor(
        IClock clock,
        RecipeDbContext db,
        IChatClient chatClient,
        ILogger<CategorizeRecipeProcessor> logger,
        VegetarianClassificationPolicy vegetarianPolicy,
        DemoModeOptions demoMode,
        IRecipeStore recipeStore,
        IScheduleEventPublisher publisher)
        : this(
            db,
            new RecipeCategorizer(chatClient, vegetarianPolicy, demoMode, clock, logger),
            new RecipeInfoSyncService(recipeStore, logger),
            publisher,
            logger)
    {
    }

    public string ProcessorName => "CategorizeRecipe";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        // Demo refusal must not fall through to heuristic replacement facts.
        categorizer.EnsureAiAvailable();
        var recipeId = ReadRecipeId(task.Payload);

        var recipe = await db.Recipes.FindAsync([recipeId], ct);
        if (recipe is null)
        {
            logger.LogWarning("CategorizeRecipe: recipe {RecipeId} not found — skipping", recipeId);
            return new { Message = MissingMessage(recipeId) };
        }

        try
        {
            await CategorizeAsync(recipe, ct);
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "CategorizeRecipe: unexpected error for recipe {RecipeId} — workflow continues", recipeId);
        }

        return new { Message = CompletionMessage(recipeId) };
    }

    private static Guid ReadRecipeId(string? payload)
    {
        if (string.IsNullOrEmpty(payload))
            throw new ArgumentException("Task payload is empty.");
        using var doc = JsonDocument.Parse(payload);
        if (!doc.RootElement.TryGetProperty("recipeId", out var idProp) &&
            !doc.RootElement.TryGetProperty("RecipeId", out idProp))
            throw new ArgumentException("Task payload does not contain recipeId.");
        return idProp.GetGuid();
    }

    private static string MissingMessage(Guid recipeId) => $"Recipe {recipeId} not found — skipping";
    private static string CompletionMessage(Guid recipeId) => $"CategorizeRecipe completed for recipe {recipeId}.";

    internal static Guid ValidateOriginalHistory(string? payload, string? returned)
    {
        WorkflowProcessorHistory.ReadObservation<JsonElement>(payload ?? "null");
        var recipeId = ReadRecipeId(payload);
        var result = WorkflowProcessorHistory.ReadObservation<JsonElement>(returned ?? "null");
        if (recipeId == Guid.Empty || result.ValueKind != JsonValueKind.Object
            || !result.TryGetProperty("message", out var message) || message.ValueKind != JsonValueKind.String
            || message.GetString() is not { } text || (text != MissingMessage(recipeId) && text != CompletionMessage(recipeId)))
            throw new InvalidDataException("Original recipe categorization receipt differs from its invocation.");
        // Completion also follows caught failures and fallback categorization.
        // Neither message certifies historical source, provider or row state.
        // Unknown extensions are preserved without qualifying their meaning.
        return recipeId;
    }

    private async Task CategorizeAsync(Recipe recipe, CancellationToken ct)
    {
        // 1. Call LLM outside the DB row lock
        var categorization = await categorizer.CategorizeAsync(recipe, ct);
        if (!categorization.Succeeded)
        {
            logger.LogWarning("CategorizeRecipe: skipping persistence for recipe {RecipeId} because LLM categorization did not succeed", recipe.Id);
            return;
        }

        var recipeId = recipe.Id;
        await using var transaction = await RecipeRotation.LockAsync(db, recipeId, ct);
        var tracked = await db.Recipes.SingleOrDefaultAsync(r => r.Id == recipeId, ct);
        if (tracked is null)
        {
            if (transaction is not null) await transaction.CommitAsync(ct);
            logger.LogWarning("CategorizeRecipe: recipe {RecipeId} vanished before persistence — skipping", recipeId);
            return;
        }

        var previousDiscoverable = tracked.IsDiscoverable;
        tracked.CuisineType = categorization.CuisineType;
        tracked.MealTypes = categorization.MealTypes;
        // Only a concrete response changes the WFS-owned fact. A failed or malformed
        // result must not turn unknown into false or overwrite a valid prior result.
        if (categorization.IsVegetarian is bool classifiedVegetarian)
        {
            tracked.IsVegetarian = classifiedVegetarian;
        }
        if (tracked.IsReady && !tracked.RotationHumanOff && string.Equals(tracked.RotationSource, "Unknown", StringComparison.Ordinal))
        {
            tracked.IsDiscoverable = RecipeRotation.Suitable(tracked) && !tracked.CookedSuppressed;
            tracked.RotationSource = "AI";
        }
        tracked.UpdatedAt = categorization.CategorizedAt;

        await db.SaveChangesAsync(ct);
        if (transaction is not null) await transaction.CommitAsync(ct);
        await infoSync.SyncAsync(tracked, ct);
        var discoverableChanged = tracked.IsDiscoverable != previousDiscoverable;

        if (discoverableChanged && publisher is not null)
        {
            await publisher.PublishAllSuggestionsInvalidatedAsync();
        }

        logger.LogInformation(
            "CategorizeRecipe: categorized recipe {RecipeId} (CuisineType: {CuisineType}, MealTypes: {MealTypes}, IsDiscoverable: {IsDiscoverable})",
            tracked.Id, tracked.CuisineType, string.Join(", ", tracked.MealTypes ?? []), tracked.IsDiscoverable);
    }
}
