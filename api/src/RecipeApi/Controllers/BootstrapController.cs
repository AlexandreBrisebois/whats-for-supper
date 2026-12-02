using Microsoft.AspNetCore.Mvc;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/bootstrap")]
public class BootstrapController(
    BootstrapService bootstrapService,
    DemoModeOptions demoMode,
    RecipeDbContext db) : ControllerBase
{
    [HttpGet]
    [ProducesResponseType(StatusCodes.Status200OK)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    [ProducesResponseType(StatusCodes.Status503ServiceUnavailable)]
    public async Task<IActionResult> Get(
        [ModelBinder(BinderType = typeof(FamilyMemberIdModelBinder))] Guid? familyMemberId,
        CancellationToken cancellationToken)
    {
        if (demoMode.Enabled)
        {
            Response.Headers[DemoGenerationProtocol.Header] =
                (await DemoGenerationProtocol.CurrentAsync(db, cancellationToken)).ToString();
            Response.Headers.CacheControl = "no-store";
        }

        var payload = await bootstrapService.GetBootstrapAsync(familyMemberId, cancellationToken);
        return Ok(payload);
    }
}
