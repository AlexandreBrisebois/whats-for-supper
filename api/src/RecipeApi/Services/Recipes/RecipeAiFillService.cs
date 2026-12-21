using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services.Recipes;

public sealed class RecipeAiFillService(
    RecipeDbContext db,
    IAiCapabilityService aiCapability,
    IWorkflowOrchestrator orchestrator,
    ILogger<RecipeAiFillService> logger)
{
    public async Task<RecipeAiFillResponseDto> TriggerAiFillAsync(
        Guid recipeId,
        RecipeAiFillRequestDto request,
        CancellationToken ct = default)
    {
        if (!aiCapability.IsActive)
            throw new InvalidOperationException("AI reading is currently unavailable.");

        if (request.Mode is not ("fill_missing" or "reread_original"))
            throw new ArgumentException("Mode must be fill_missing or reread_original.");

        var recipe = await db.Recipes.AsNoTracking().SingleOrDefaultAsync(r => r.Id == recipeId, ct)
            ?? throw new KeyNotFoundException($"Recipe {recipeId} not found.");

        var hasSource = !string.IsNullOrWhiteSpace(recipe.SourceUrl) || recipe.ImageCount > 0;
        if (request.Mode == "reread_original" && !hasSource)
            throw new InvalidOperationException("Recipe has no original URL or photos to re-read.");

        var executionTier = await CapturePace.ResolveExecutionTierAsync(db, request.ProcessingPace, ct);
        var protectUserHero = string.Equals(recipe.HeroSource, "user", StringComparison.Ordinal);

        var workflowId = hasSource ? "recipe-import" : "goto-synthesis";
        var parameters = new Dictionary<string, string>
        {
            ["recipeId"] = recipeId.ToString(),
            ["fillMode"] = request.Mode,
            ["protectUserHero"] = protectUserHero ? "true" : "false",
            [CapturePace.ExecutionTierParameter] = executionTier
        };
        if (!hasSource)
            parameters["description"] = recipe.Description ?? recipe.Name ?? string.Empty;

        var instance = await orchestrator.TriggerAsync(workflowId, parameters);
        logger.LogInformation("Queued {WorkflowId} ({Mode}) for recipe {RecipeId} with protectUserHero={ProtectUserHero}",
            workflowId, request.Mode, recipeId, protectUserHero);

        return new RecipeAiFillResponseDto
        {
            Queued = true,
            RecipeId = recipeId,
            WorkflowInstanceId = instance.Id
        };
    }
}
