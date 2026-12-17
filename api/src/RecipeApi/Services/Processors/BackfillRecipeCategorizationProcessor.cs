using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Workflow;

namespace RecipeApi.Services.Processors;

public sealed class BackfillRecipeCategorizationProcessor(
    RecipeDbContext db,
    IWorkflowOrchestrator orchestrator,
    DemoModeOptions demoMode) : IWorkflowProcessor
{
    private const int BatchSize = 25;
    public string ProcessorName => "BackfillRecipeCategorization";

    public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
    {
        if (demoMode.Enabled) return await CategorizationBackfillMetrics.FromDatabaseAsync(db, ct);

        var (cursor, force) = ReadPayload(task.Payload);
        var recipes = await db.Recipes.IgnoreQueryFilters().AsNoTracking()
            .Where(recipe => recipe.DeletedAt == null && recipe.IsReady && (!cursor.HasValue || recipe.Id.CompareTo(cursor.Value) > 0))
            .Where(recipe => force || recipe.MealTypes == null || recipe.MealTypes.Length == 0)
            .OrderBy(recipe => recipe.Id)
            .Take(BatchSize)
            .Select(recipe => recipe.Id)
            .ToListAsync(ct);

        foreach (var recipeId in recipes)
        {
            ct.ThrowIfCancellationRequested();
            await orchestrator.TriggerAsync("categorize-recipe", new()
            {
                ["recipeId"] = recipeId.ToString(),
                [CapturePace.ExecutionTierParameter] = CapturePace.Economy
            });
        }

        if (recipes.Count == BatchSize)
        {
            await orchestrator.TriggerAsync("recipe-categorization-backfill", new()
            {
                ["cursor"] = recipes[^1].ToString(),
                ["force"] = force.ToString(),
                [CapturePace.ExecutionTierParameter] = CapturePace.Economy
            });
        }

        var metrics = await CategorizationBackfillMetrics.FromDatabaseAsync(db, ct);
        return metrics with { Queued = recipes.Count, NextCursor = recipes.Count == BatchSize ? recipes[^1] : null };
    }

    private static (Guid? Cursor, bool Force) ReadPayload(string? payload)
    {
        if (string.IsNullOrWhiteSpace(payload)) return (null, false);
        using var json = JsonDocument.Parse(payload);
        var cursor = json.RootElement.TryGetProperty("cursor", out var c)
            && c.ValueKind == JsonValueKind.String
            && Guid.TryParse(c.GetString(), out var id)
                ? id
                : (Guid?)null;

        var force = false;
        if (json.RootElement.TryGetProperty("force", out var f))
        {
            if (f.ValueKind is JsonValueKind.True or JsonValueKind.False)
            {
                force = f.GetBoolean();
            }
            else if (f.ValueKind == JsonValueKind.String && bool.TryParse(f.GetString(), out var parsed))
            {
                force = parsed;
            }
        }

        return (cursor, force);
    }
}

public sealed record CategorizationBackfillMetrics(
    int TotalReady,
    int UncategorizedRemaining,
    int Queued = 0,
    Guid? NextCursor = null)
{
    public static async Task<CategorizationBackfillMetrics> FromDatabaseAsync(RecipeDbContext db, CancellationToken ct)
    {
        var readyRecipes = await db.Recipes.IgnoreQueryFilters().AsNoTracking()
            .Where(recipe => recipe.DeletedAt == null && recipe.IsReady)
            .Select(recipe => recipe.MealTypes)
            .ToListAsync(ct);

        var uncategorized = readyRecipes.Count(mealTypes =>
            mealTypes == null || mealTypes.Length == 0);

        return new CategorizationBackfillMetrics(readyRecipes.Count, uncategorized);
    }
}
