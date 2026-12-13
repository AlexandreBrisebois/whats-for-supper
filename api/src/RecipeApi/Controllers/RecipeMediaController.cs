using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Recipes;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeMediaController(
    ImageService imageService,
    RecipeMediaService recipeMedia) : ControllerBase
{
    /// <summary>GET /api/recipes/{id}/original/{photoIndex} — raw image binary.</summary>
    [HttpGet("{recipeId:guid}/original/{photoIndex:int}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetImage(Guid recipeId, int photoIndex)
    {
        var (stream, contentType) = await imageService.GetImage(recipeId, photoIndex);
        return File(stream, contentType);
    }

    /// <summary>
    /// GET /api/recipes/{id}/hero — AI-generated hero thumbnail (JPEG).
    /// Returns 404 until a recipe import has been completed.
    /// Exempt from auth so Next.js Image Optimization can fetch it server-side.
    /// </summary>
    [HttpGet("{id:guid}/hero")]
    [AllowAnonymous]
    public async Task<IActionResult> GetHero(Guid id)
    {
        var (stream, contentType) = await imageService.GetHeroImage(id);
        Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
        return File(stream, contentType);
    }

    /// <summary>POST /api/recipes/{id}/originals — upload a single original photo and trigger regeneration.</summary>
    [HttpPost("{id:guid}/originals")]
    [DemoAiAction]
    public async Task<IActionResult> UploadOriginal(Guid id, IFormFile file)
    {
        try
        {
            var newIndex = await recipeMedia.AddOriginalImageAsync(id, file);
            return Created($"/api/recipes/{id}/original/{newIndex}", new { id = newIndex });
        }
        catch (RecipeContentConflictException conflict)
        {
            return Conflict(new RecipeContentConflictDto("recipe_content_conflict",
                conflict.CurrentContentRevision, conflict.UpgradeRequired));
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    /// <summary>POST /api/recipes/{id}/hero/regenerate — force trigger background hero regeneration.</summary>
    [HttpPost("{id:guid}/hero/regenerate")]
    [DemoAiAction]
    public async Task<IActionResult> RegenerateHero(Guid id)
    {
        try
        {
            await recipeMedia.TriggerHeroRegenerationAsync(id);
            return Accepted(new { message = "Hero regeneration triggered." });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }
}
