using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Net.Http.Headers;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services.Recipes;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeMediaController(
    ImageService imageService,
    RecipeMediaService recipeMedia,
    UserRecipeHeroService userHero) : ControllerBase
{
    [HttpGet("{recipeId:guid}/original/{photoIndex:int}")]
    [AllowAnonymous]
    public async Task<IActionResult> GetImage(Guid recipeId, int photoIndex)
    {
        var (stream, contentType) = await imageService.GetImage(recipeId, photoIndex);
        return File(stream, contentType);
    }

    [HttpGet("{id:guid}/hero")]
    [AllowAnonymous]
    public async Task<IActionResult> GetHero(Guid id)
    {
        var hero = await imageService.ReadHeroImageAsync(id);
        Response.Headers.CacheControl = "public, max-age=60, must-revalidate";
        return File(hero.Bytes, hero.ContentType, lastModified: null, new EntityTagHeaderValue(hero.ETag));
    }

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

    [HttpPut("{id:guid}/hero")]
    public async Task<IActionResult> PutHero(Guid id, IFormFile file, CancellationToken ct = default)
    {
        try
        {
            var result = await userHero.SetUserHeroAsync(id, file, ct);
            return Ok(result);
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
        catch (ArgumentException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        catch (InvalidDataException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
    }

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
