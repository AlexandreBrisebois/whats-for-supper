using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Recipes;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeController(
    RecipeImportAndStatusService recipeImports,
    RecipeQueryService recipeQueries,
    RecipeShareBundleService recipeShares,
    RecipeMutationService recipeMutations,
    RecipeLifecycleService recipeLifecycle,
    RecipePurgeService recipePurgeService,
    ILogger<RecipeController> logger) : ControllerBase
{
    /// <summary>POST /api/recipes — upload images and create a new recipe.</summary>
    [HttpPost]
    [DemoAiAction]
    [RequestSizeLimit(500 * 1024 * 1024)] // 500 MB outer limit (20 images × 20 MB)
    public async Task<IActionResult> Create(
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        [FromForm] CreateRecipeDto dto,
        [FromForm] IFormFileCollection files)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        var recipeId = await recipeImports.CreateRecipe(familyMemberId.Value, files, dto);
        return Accepted(new { id = recipeId });
    }

    /// <summary>GET /api/recipes — paginated list. Default: newest first. order=explore: lastCookedDate ASC NULLS FIRST.</summary>
    [HttpGet]
    [SkipWrapping]
    public async Task<IActionResult> List(
        [FromQuery] int page = 1,
        [FromQuery] int limit = 20,
        [FromQuery] string? order = null,
        [FromQuery] bool? discoverableOnly = null,
        [FromQuery] Guid? id = null,
        [FromQuery] string? name = null,
        [FromQuery] string? url = null,
        [FromQuery] string? historyGeneration = null,
        [FromQuery] bool? gotoOnly = null)
    {
        if (order is not null
            && !string.Equals(order, "explore", StringComparison.OrdinalIgnoreCase)
            && !string.Equals(order, "alphabetical", StringComparison.OrdinalIgnoreCase))
            return BadRequest(new { error = "Invalid order parameter. Allowed values: alphabetical, explore" });

        try
        {
            var result = await recipeQueries.GetRecipesList(page, limit, order, discoverableOnly, id, name, url, historyGeneration, gotoOnly);
            return Ok(result);
        }
        catch (RecipeSearchContinuationExpiredException)
        {
            return Conflict(new { message = "Recipe ordering changed. Restart Explore from its first page.", code = "history_generation_expired" });
        }
    }

    /// <summary>GET /api/recipes/library-summary — lightweight library health counts.</summary>
    [HttpGet("library-summary")]
    public async Task<IActionResult> GetLibrarySummary()
    {
        var result = await recipeQueries.GetLibrarySummary();
        return Ok(new { data = result });
    }

    /// <summary>GET /api/recipes/{id} — full detail for a single recipe.</summary>
    [HttpGet("{id:guid}")]
    [SkipWrapping]
    public async Task<IActionResult> Detail(Guid id)
    {
        var result = await recipeQueries.GetRecipeDetail(id);
        return Ok(result);
    }

    [HttpGet("{id:guid}/ingredient-preview")]
    [SkipWrapping]
    public async Task<IActionResult> IngredientPreview(Guid id, [FromQuery] int? targetServings,
        [FromServices] IngredientProjectionService projection, CancellationToken ct)
    {
        if (targetServings is not (2 or 4 or 6))
            return BadRequest(new { message = "Choose two, four or six portions to preview." });
        try { return Ok(await projection.ReadPreviewAsync(id, targetServings.Value, ct)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
    }

    [HttpGet("{id:guid}/ingredient-projection")]
    [SkipWrapping]
    public async Task<IActionResult> IngredientProjection(Guid id, [FromQuery] DateOnly? supperDate,
        [FromQuery] string? context, [FromQuery] Guid? occurrenceId,
        [FromServices] IngredientProjectionService projection, CancellationToken ct)
    {
        if (supperDate is null || context is not ("proposed" or "assigned") ||
            Request.Query.ContainsKey("targetServings") ||
            (context == "assigned" ? occurrenceId is null || occurrenceId == Guid.Empty : occurrenceId is not null))
            return BadRequest(new { message = "Capture a supper date and proposed or assigned context; assigned context requires occurrenceId. Portions are resolved by the server." });
        try { return Ok(await projection.ReadAsync(id, supperDate.Value, context, occurrenceId, ct)); }
        catch (KeyNotFoundException ex) { return NotFound(new { message = ex.Message }); }
        catch (IngredientProjectionConflictException ex) { return Conflict(new { message = ex.Message }); }
        catch (ArgumentOutOfRangeException) { return BadRequest(new { message = "Choose a supported week." }); }
        catch (OverflowException) { return BadRequest(new { message = "Choose a supported week." }); }
    }

    /// <summary>GET /api/recipes/{id}/share — export a privacy-scrubbed recipe bundle.</summary>
    [HttpGet("{id:guid}/share")]
    public async Task<IActionResult> Share(
        Guid id,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        try
        {
            var result = await recipeShares.ExportRecipeShareBundle(id);
            return Ok(result);
        }
        catch (RecipeContentConflictException conflict)
        {
            return Conflict(new RecipeContentConflictDto("recipe_content_conflict", conflict.CurrentContentRevision, conflict.UpgradeRequired));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to export recipe share bundle for {Id}", id);
            return StatusCode(500, new { message = "An internal error occurred while generating the share bundle." });
        }
    }

    /// <summary>
    /// PATCH /api/recipes/{id} — partial update for notes and/or rating.
    /// Changes are persisted to both the database and the recipe.info file on disk.
    /// Only fields included in the request body are applied; null fields are ignored.
    /// </summary>
    [HttpPatch("{id:guid}")]
    public async Task<IActionResult> Update(Guid id, [FromBody] UpdateRecipeDto dto)
    {
        try
        {
            var result = await recipeMutations.UpdateRecipe(id, dto);
            return Ok(result);
        }
        catch (RecipeContentConflictException conflict)
        {
            return Conflict(new RecipeContentConflictDto("recipe_content_conflict",
                conflict.CurrentContentRevision, conflict.UpgradeRequired));
        }
    }

    /// <summary>DELETE /api/recipes/{id} — soft-delete a recipe (sets deleted_at). Returns 409 if in an active planner slot.</summary>
    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> Delete(
        Guid id,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId)
    {
        try
        {
            var deletedBy = familyMemberId ?? Guid.Empty;
            var (result, assignedDays, hostingConflict) = await recipeLifecycle.SoftDeleteRecipeWithContextAsync(id, deletedBy);

            if (assignedDays.Count > 0)
            {
                if (hostingConflict is not null)
                {
                    return Conflict(new
                    {
                        errorCode = "RECIPE_ASSIGNED_TO_PLANNER",
                        message = hostingConflict.Message,
                        assignedDays,
                        occasionId = hostingConflict.OccasionId,
                        occasionTitle = hostingConflict.OccasionTitle,
                        occasionRole = hostingConflict.OccasionRole
                    });
                }

                return Conflict(new
                {
                    errorCode = "RECIPE_ASSIGNED_TO_PLANNER",
                    message = $"This recipe is scheduled for {assignedDays[0]}. Remove it from the planner first.",
                    assignedDays,
                    occasionId = (Guid?)null,
                    occasionTitle = (string?)null,
                    occasionRole = (string?)null
                });
            }

            return Ok(new { data = result.Recipe });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>GET /api/recipes/trash — list soft-deleted recipes (Recycle Bin).</summary>
    [HttpGet("trash")]
    public async Task<IActionResult> GetTrash()
    {
        var items = await recipeLifecycle.GetTrash();
        return Ok(new { data = new { items } });
    }

    /// <summary>POST /api/recipes/{id}/restore — restore a soft-deleted recipe.</summary>
    [HttpPost("{id:guid}/restore")]
    public async Task<IActionResult> Restore(Guid id)
    {
        try
        {
            var result = await recipeLifecycle.RestoreRecipe(id);
            return Ok(new { data = result.Recipe });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>DELETE /api/recipes/{id}/purge — hard-delete a soft-deleted recipe from the Recycle Bin.</summary>
    [HttpDelete("{id:guid}/purge")]
    public async Task<IActionResult> Purge(
        Guid id,
        [FromHeader(Name = "X-Elevated-Pin")] string? elevatedPin)
    {
        var result = await recipePurgeService.PurgeAsync(id, elevatedPin);

        if (result != PurgeResult.Success)
        {
            logger.LogWarning("Recipe purge failed for {RecipeId} with result {PurgeResult}", id, result);
        }
        else
        {
            logger.LogInformation("Recipe {RecipeId} purged successfully.", id);
        }

        return result switch
        {
            PurgeResult.Success => Ok(new { data = new { purged = true } }),
            PurgeResult.PinNotConfigured => StatusCode(503, new
            {
                errorCode = "PIN_NOT_CONFIGURED",
                message = "Permanent delete is not available."
            }),
            PurgeResult.Forbidden => StatusCode(403, new { errorCode = "FORBIDDEN", message = "Missing or incorrect elevated PIN." }),
            PurgeResult.NotInTrash => Conflict(new
            {
                errorCode = "NOT_IN_TRASH",
                message = "This recipe must be in the Recycle Bin before it can be permanently deleted."
            }),
            PurgeResult.NotFound => NotFound(new { message = "Recipe not found." }),
            _ => StatusCode(500)
        };
    }
}
