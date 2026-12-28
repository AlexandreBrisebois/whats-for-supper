using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services.Management;

public enum RecipeEnrichmentStatus
{
    Accepted,
    InvalidScope,
    NotFound
}

public sealed record RecipeEnrichmentRequest(
    Guid? RecipeId = null,
    IReadOnlyList<string>? Scopes = null,
    bool Force = false);

public sealed record RecipeEnrichmentOutcome(
    RecipeEnrichmentStatus Status,
    string? ErrorMessage,
    int QueuedCount,
    int CategorizeQueued,
    int FocusesQueued,
    int HeroQueued)
{
    public static RecipeEnrichmentOutcome Invalid(string message) =>
        new(RecipeEnrichmentStatus.InvalidScope, message, 0, 0, 0, 0);

    public static RecipeEnrichmentOutcome Missing(string message) =>
        new(RecipeEnrichmentStatus.NotFound, message, 0, 0, 0, 0);

    public static RecipeEnrichmentOutcome Ok(int queuedCount, int categorizeQueued, int focusesQueued, int heroQueued) =>
        new(RecipeEnrichmentStatus.Accepted, null, queuedCount, categorizeQueued, focusesQueued, heroQueued);
}

public sealed class RecipeEnrichmentService(
    RecipeDbContext db,
    IWorkflowOrchestrator orchestrator,
    SearchIndexWorkflow indexing,
    DemoModeOptions demoMode,
    IAiCapabilityService aiCapability)
{
    private static readonly HashSet<string> AllowedScopes = new(StringComparer.OrdinalIgnoreCase)
    {
        "categorize",
        "focuses",
        "hero"
    };

    public async Task<RecipeEnrichmentOutcome> EnrichAsync(RecipeEnrichmentRequest request, CancellationToken ct = default)
    {
        var scopes = ResolveScopes(request.Scopes, out var invalidScope);
        if (invalidScope is not null)
        {
            return RecipeEnrichmentOutcome.Invalid($"Unknown enrich scope '{invalidScope}'. Allowed scopes: categorize, focuses, hero.");
        }

        List<Recipe> targets;
        if (request.RecipeId.HasValue)
        {
            var recipe = await db.Recipes
                .IgnoreQueryFilters()
                .AsNoTracking()
                .SingleOrDefaultAsync(r => r.Id == request.RecipeId.Value && r.DeletedAt == null, ct);
            if (recipe is null)
            {
                return RecipeEnrichmentOutcome.Missing($"Recipe {request.RecipeId.Value} not found.");
            }

            targets = [recipe];
        }
        else
        {
            targets = await db.Recipes
                .IgnoreQueryFilters()
                .AsNoTracking()
                .Where(r => r.IsReady && r.DeletedAt == null)
                .OrderBy(r => r.Id)
                .ToListAsync(ct);
        }

        if (demoMode.Enabled || !aiCapability.IsActive)
        {
            return RecipeEnrichmentOutcome.Ok(0, 0, 0, 0);
        }

        var includeCategorize = scopes.Contains("categorize");
        var includeFocuses = scopes.Contains("focuses");
        var includeHero = scopes.Contains("hero");

        var queuedCount = 0;
        var categorizeQueued = 0;
        var focusesQueued = 0;
        var heroQueued = 0;

        foreach (var recipe in targets)
        {
            var recipeKey = recipe.Id.ToString();
            var recipeQueued = false;

            if (includeCategorize && (request.Force
                || recipe.CuisineType == null
                || recipe.MealTypes == null
                || recipe.MealTypes.Length == 0
                || recipe.IsVegetarian == null))
            {
                await orchestrator.TriggerAsync("categorize-recipe", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeKey,
                    [CapturePace.ExecutionTierParameter] = CapturePace.Economy
                });
                categorizeQueued++;
                recipeQueued = true;
            }

            if (includeFocuses && (request.Force || recipe.Focuses is null)
                && !await HasOpenFocusBatchItemAsync(recipe.Id, ct))
            {
                await indexing.QueueFocusClassificationAsync(recipe, ct);
                focusesQueued++;
                recipeQueued = true;
            }

            if (includeHero && (request.Force || recipe.HeroSource == "none"))
            {
                await orchestrator.TriggerAsync("recipe-hero-regeneration", new Dictionary<string, string>
                {
                    ["recipeId"] = recipeKey,
                    [CapturePace.ExecutionTierParameter] = CapturePace.Economy
                });
                heroQueued++;
                recipeQueued = true;
            }

            if (recipeQueued)
            {
                queuedCount++;
            }
        }

        return RecipeEnrichmentOutcome.Ok(queuedCount, categorizeQueued, focusesQueued, heroQueued);
    }

    private static HashSet<string> ResolveScopes(IReadOnlyList<string>? requested, out string? invalidScope)
    {
        invalidScope = null;
        if (requested is null || requested.Count == 0)
        {
            return new HashSet<string>(AllowedScopes, StringComparer.OrdinalIgnoreCase);
        }

        var resolved = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var scope in requested)
        {
            if (string.IsNullOrWhiteSpace(scope) || !AllowedScopes.Contains(scope.Trim()))
            {
                invalidScope = scope;
                return [];
            }

            resolved.Add(scope.Trim().ToLowerInvariant());
        }

        return resolved;
    }

    private Task<bool> HasOpenFocusBatchItemAsync(Guid recipeId, CancellationToken ct) =>
        db.AiBatchJobItems.AnyAsync(x => x.RecipeId == recipeId
            && x.BatchJob.JobKind == AiBatchJobKind.FocusClassification
            && AiBatchItemStatus.Open.Contains(x.Status), ct);
}
