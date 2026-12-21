using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Ai;
using RecipeApi.Services.Recipes;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeIngestionController(
    RecipeImportAndStatusService recipeImports,
    ZeroAiUrlRecipeExtractor zeroAiUrlExtractor,
    IAiCapabilityService aiCapability,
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

    [HttpGet("import-status")]
    [SkipWrapping]
    public async Task<IActionResult> GetImportSummary()
    {
        var summary = await importService.GetImportSummary();
        return Ok(summary);
    }

    [HttpPost("imports/bulk")]
    [DemoAiAction]
    [SkipWrapping]
    public async Task<IActionResult> BulkTriggerImport()
    {
        var result = await bulkImportService.TriggerAllPendingAsync();
        return Accepted(result);
    }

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

    [HttpPost("capture-url")]
    [DemoAiAction]
    public async Task<IActionResult> CaptureUrl(
        [FromBody] CaptureUrlDto dto,
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId = null,
        CancellationToken ct = default)
    {
        if (familyMemberId is null)
            return BadRequest(new { message = "X-Family-Member-Id header is required." });

        var recipeId = aiCapability.IsActive
            ? await recipeImports.CaptureUrl(dto, familyMemberId.Value)
            : await zeroAiUrlExtractor.CaptureUrlAsync(dto, familyMemberId.Value, ct);
        return Accepted(new { data = new { id = recipeId } });
    }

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
