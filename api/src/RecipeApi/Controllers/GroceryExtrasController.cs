using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Infrastructure.Errors;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/grocery-extras")]
[SkipWrapping]
[GroceryExtraExceptionFilter]
public sealed class GroceryExtrasController(GroceryExtraService service) : ControllerBase
{
    [HttpPost]
    public async Task<IActionResult> Create(CreateGroceryExtraRequest request, CancellationToken ct)
    {
        var result = await service.CreateAsync(request, ConnectionId(), ct);
        return result.Created ? StatusCode(StatusCodes.Status201Created, result.Extra) : Ok(result.Extra);
    }

    [HttpGet("suggestions")]
    public async Task<IActionResult> Suggest([FromQuery] string query, CancellationToken ct)
    {
        return Ok(new GroceryExtraSuggestionResponse(await service.SuggestAsync(query, ct)));
    }

    [HttpPatch("{occurrenceId:guid}")]
    public async Task<IActionResult> Update(Guid occurrenceId, UpdateGroceryExtraRequest request, CancellationToken ct)
    {
        return Ok(await service.UpdateAsync(occurrenceId, request, ConnectionId(), ct));
    }

    [HttpDelete("{occurrenceId:guid}")]
    public async Task<IActionResult> Delete(Guid occurrenceId, [FromQuery] DateOnly weekStartDate,
        [FromQuery] int expectedVersion, CancellationToken ct)
    {
        if (expectedVersion < 1) return BadRequest(new { message = "expectedVersion must be positive." });
        await service.DeleteAsync(occurrenceId, weekStartDate, expectedVersion, ConnectionId(), ct); return NoContent();
    }

    private string? ConnectionId() => Request.Headers["X-SSE-Connection-ID"].FirstOrDefault();
}
