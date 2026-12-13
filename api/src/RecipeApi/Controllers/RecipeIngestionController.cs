using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Recipes;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeIngestionController(
    RecipeImportAndStatusService recipeImports,
    RecipeShareBundleService recipeShares,
    RecipeImportService importService,
    RecipeImportReportService importReportService,
    RecipeImportBulkService bulkImportService) : ControllerBase
{
    [HttpPost("{id:guid}/import-report")]
    [DemoAiAction]
    [SkipWrapping]
    public async Task<IActionResult> SubmitImportReport(
        Guid id,
        [FromBody] RecipeImportIssueRequest request,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { status = StatusCodes.Status400BadRequest, message = "X-Family-Member-Id header is required." });

        try
        {
            return Ok(await importReportService.SubmitAsync(id, familyMemberId.Value, request));
        }
        catch (RecipeImportReportIneligibleException ex)
        {
            return Conflict(new { message = ex.Message });
        }
        catch (RecipeImportReportActiveException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    [HttpDelete("{id:guid}/import-report")]
    [SkipWrapping]
    public async Task<IActionResult> DeleteImportReport(
        Guid id,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { status = StatusCodes.Status400BadRequest, message = "X-Family-Member-Id header is required." });

        try
        {
            return Ok(await importReportService.DeleteAsync(id, familyMemberId.Value));
        }
        catch (RecipeImportReportActiveException ex)
        {
            return Conflict(new { message = ex.Message });
        }
    }

    /// <summary>
    /// GET /api/recipes/import-status — get a summary of the import pipeline's health.
    /// </summary>
    [HttpGet("import-status")]
    [SkipWrapping]
    public async Task<IActionResult> GetImportSummary()
    {
        var summary = await importService.GetImportSummary();
        return Ok(summary);
    }

    /// <summary>
    /// POST /api/recipes/imports/bulk — queue a recipe-import workflow for every unimported recipe.
    /// </summary>
    [HttpPost("imports/bulk")]
    [DemoAiAction]
    [SkipWrapping]
    public async Task<IActionResult> BulkTriggerImport()
    {
        var result = await bulkImportService.TriggerAllPendingAsync();
        return Accepted(result);
    }

    /// <summary>
    /// POST /api/recipes/describe — create a stub recipe from a text description.
    /// Triggers the goto-synthesis workflow (added in Phase C).
    /// </summary>
    [HttpPost("describe")]
    [DemoAiAction]
    public async Task<IActionResult> Describe(
        [FromBody] DescribeRecipeDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        var result = await recipeImports.DescribeRecipe(dto, familyMemberId);
        return Ok(result);
    }

    /// <summary>
    /// GET /api/recipes/{id}/status — synthesis status for a recipe.
    /// Returns "pending" while the goto-synthesis workflow is running; "ready" once complete.
    /// </summary>
    [HttpGet("{id:guid}/status")]
    public async Task<IActionResult> GetStatus(Guid id)
    {
        try
        {
            var result = await recipeImports.GetRecipeStatus(id);
            return Ok(result);
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>
    /// POST /api/recipes/capture-url — capture a recipe from a URL.
    /// Triggers the url-import workflow.
    /// </summary>
    [HttpPost("capture-url")]
    [DemoAiAction]
    public async Task<IActionResult> CaptureUrl(
        [FromBody] CaptureUrlDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        var recipeId = await recipeImports.CaptureUrl(dto, familyMemberId.Value);
        return Accepted(new { data = new { id = recipeId } });
    }

    /// <summary>POST /api/recipes/import-bundle — import a reviewed recipe bundle.</summary>
    [HttpPost("import-bundle")]
    public async Task<IActionResult> ImportBundle(
        [FromBody] RecipeShareBundleDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        try
        {
            var result = await recipeShares.ImportRecipeShareBundle(dto, familyMemberId.Value);
            return Created($"/api/recipes/{result.Id}", result);
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (FormatException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }
}
