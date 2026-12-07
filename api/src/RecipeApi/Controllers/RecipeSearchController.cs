using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/recipes")]
public class RecipeSearchController(
    RecipeSearchService recipeSearchService,
    RecipeSearchFilterService searchFilterService,
    SearchReconciliationWorkflow searchReconciliation) : ControllerBase
{
    /// <summary>GET /api/recipes/search/filters — configured and materialized search vocabulary.</summary>
    [HttpGet("search/filters")]
    [SkipWrapping]
    public async Task<IActionResult> GetSearchFilters(CancellationToken ct)
    {
        var result = await searchFilterService.GetDiscoveryFiltersAsync(ct);
        return Ok(result);
    }

    /// <summary>POST /api/recipes/search — deterministic hybrid recipe search.</summary>
    [HttpPost("search")]
    [SkipWrapping]
    public async Task<IActionResult> Search([FromBody] RecipeSearchRequestDto dto, CancellationToken ct)
    {
        if (dto.Limit is < 1 or > 50)
            return BadRequest(new { error = "limit must be between 1 and 50" });
        if (dto.Filters?.ExcludedIngredients is { Count: > 0 })
            return BadRequest(new { error = "excludedIngredients is not supported" });

        try
        {
            var result = await recipeSearchService.SearchAsync(dto, ct);
            return Ok(result);
        }
        catch (RecipeSearchContinuationExpiredException)
        {
            return Conflict(new { error = "Search continuation expired. Restart the search to continue." });
        }
    }

    /// <summary>POST /api/recipes/{id}/reindex — queue search index refresh for a single ready recipe.</summary>
    [HttpPost("{id:guid}/reindex")]
    [SkipWrapping]
    public async Task<IActionResult> Reindex(Guid id, CancellationToken ct)
    {
        var status = await searchReconciliation.ReindexRecipeAsync(id, ct);
        return status switch
        {
            RecipeReindexStatus.NotFound => NotFound(new { message = "Recipe not found." }),
            RecipeReindexStatus.NotReady => Conflict(new { message = "Recipe is not ready for search indexing." }),
            RecipeReindexStatus.AlreadyQueued => Accepted(new { message = "Recipe search reindex already queued.", queued = false }),
            RecipeReindexStatus.Queued => Accepted(new { message = "Recipe queued for search reindex.", queued = true }),
            _ => StatusCode(500),
        };
    }

    /// <summary>GET /api/recipes/recommendations — mock recommendations (100% mocked data for development).</summary>
    [HttpGet("recommendations")]
    public IActionResult GetRecommendations()
    {
        var response = new RecommendationsDto
        {
            TopPick = new TopPickDto
            {
                Id = Guid.Parse("550e8400-e29b-41d4-a716-446655440010"),
                Name = "Homemade Lasagna",
                Description = "The ultimate comfort food, layered with rich meat sauce and creamy béchamel.",
                ImageUrl = "https://images.unsplash.com/photo-1574894709920-11b28e7367e3",
                TotalTime = "45 mins",
            },
            Results = new List<RecommendationResultDto>
            {
                new RecommendationResultDto
                {
                    Id = Guid.Parse("550e8400-e29b-41d4-a716-446655440011"),
                    Name = "Zesty Lemon Chicken",
                    TotalTime = "30m",
                    Image = "https://images.unsplash.com/photo-1532550907401-a500c9a57435",
                },
                new RecommendationResultDto
                {
                    Id = Guid.Parse("550e8400-e29b-41d4-a716-446655440012"),
                    Name = "Creamy Pesto Pasta",
                    TotalTime = "15m",
                    Image = "https://images.unsplash.com/photo-1473093226795-af9932fe5856",
                },
            },
        };
        return Ok(response);
    }
}
