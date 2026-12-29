using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Recipes;

public sealed class RecipeQueryService(
    IClock clock,
    HistoricalInterestService historicalInterest,
    AgentSuggestionService agentSuggestions,
    CalendarPromotionGuard calendarPromotionGuard,
    RecipeDbContext db,
    GoToService goToService,
    IRecipeStore recipeStore)
{
    public async Task<RecipeListResponseDto> GetRecipesList(
        int page,
        int limit,
        string? order = null,
        bool? discoverableOnly = null,
        Guid? id = null,
        string? name = null,
        string? url = null,
        string? historyGeneration = null,
        bool? gotoOnly = null)
    {
        page = Math.Max(1, page);
        limit = Math.Clamp(limit, 1, 100);

        var query = db.Recipes.Where(r =>
            r.DeletedAt == null &&
            r.IsReady);

        if (id.HasValue)
        {
            query = query.Where(r => r.Id == id.Value);
        }
        if (!string.IsNullOrWhiteSpace(name))
        {
            query = query.Where(r => r.Name != null && r.Name.ToLower() == name.Trim().ToLower());
        }
        if (!string.IsNullOrWhiteSpace(url))
        {
            query = query.Where(r => r.SourceUrl != null && r.SourceUrl.ToLower() == url.Trim().ToLower());
        }

        if (discoverableOnly == true)
        {
            query = query.Where(r => r.IsDiscoverable);
        }

        if (gotoOnly == true)
        {
            var recipeIds = await goToService.GetConfiguredRecipeIdsAsync();
            query = query.Where(recipe => recipeIds.Contains(recipe.Id));
        }

        var total = await query.CountAsync();

        var normalizedOrder = order?.Trim().ToLowerInvariant();
        HistoricalInterestSnapshot? history = null;
        await using var rankingBoundary = normalizedOrder == "explore" ? await VotingBoundary.BeginAsync(db) : null;
        if (normalizedOrder == "explore")
        {
            history = await historicalInterest.CaptureAsync();
            if ((page > 1 && historyGeneration is null) ||
                (historyGeneration is not null && historyGeneration != history.Generation))
                throw new RecipeSearchContinuationExpiredException();
            var suggestions = await agentSuggestions.CaptureSnapshotAsync();
            var blocked = await calendarPromotionGuard.GetBlockedRecipeIdsAsync();
            query = query.OrderBy(suggestions.BoostOrderKey<Recipe>(blocked))
                         .ThenBy(r => r.LastCookedDate == null ? 0 : 1)
                         .ThenBy(r => r.LastCookedDate)
                         .ThenByDescending(history.OrderKey<Recipe>())
                         .ThenByDescending(r => r.CreatedAt)
                         .ThenBy(r => r.Id);
        }
        else if (normalizedOrder == "alphabetical")
        {
            query = query.OrderBy(r => (r.Name ?? string.Empty).ToLower())
                         .ThenBy(r => r.Id);
        }
        else
        {
            query = query.OrderByDescending(r => r.CreatedAt);
        }

        var entities = await query
            .Skip((page - 1) * limit)
            .Take(limit)
            .ToListAsync();

        var recipes = entities.Select(RecipeMapper.MapToDto).ToList();
        await ResolveExistingHeroSourcesAsync(recipes);

        return new RecipeListResponseDto
        {
            HistoryGeneration = history?.Generation,
            UpdatedAt = clock.UtcNow,
            Recipes = recipes,
            Pagination = new PaginationDto
            {
                Page = page,
                Limit = limit,
                Total = total
            }
        };
    }

    public async Task<RecipeLibrarySummaryDto> GetLibrarySummary()
    {
        var recipes = await db.Recipes
            .Where(r => r.DeletedAt == null && r.IsReady)
            .GroupBy(_ => 1)
            .Select(g => new RecipeLibrarySummaryDto
            {
                Total = g.Count(),
                NeverCooked = g.Count(r => r.LastCookedDate == null),
                Ratings = new RecipeLibraryRatingsDto
                {
                    Love = g.Count(r => r.Rating == RecipeRating.Love),
                    Like = g.Count(r => r.Rating == RecipeRating.Like),
                    Dislike = g.Count(r => r.Rating == RecipeRating.Dislike),
                    Unrated = g.Count(r => r.Rating == RecipeRating.Unknown),
                }
            })
            .FirstOrDefaultAsync();

        return recipes ?? new RecipeLibrarySummaryDto
        {
            Total = 0,
            NeverCooked = 0,
            Ratings = new RecipeLibraryRatingsDto()
        };
    }

    public async Task<RecipeDetailResponseDto> GetRecipeDetail(Guid id)
    {
        var recipe = await db.Recipes.FindAsync(id)
            ?? throw new KeyNotFoundException($"Recipe {id} not found.");

        var dto = await RecipeMapper.MapDetailDtoAsync(db, recipe);
        await ResolveExistingHeroSourcesAsync([dto]);
        return new RecipeDetailResponseDto
        {
            UpdatedAt = clock.UtcNow,
            Recipe = dto
        };
    }

    private async Task ResolveExistingHeroSourcesAsync(IEnumerable<RecipeDto> recipes)
    {
        foreach (var dto in recipes)
        {
            if (dto.HeroSource == "none" && await recipeStore.HasHeroImageAsync(dto.Id))
            {
                dto.HeroSource = "ai";
            }
        }
    }
}
