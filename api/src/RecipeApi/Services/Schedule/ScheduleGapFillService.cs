using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services;

public class ScheduleGapFillService(
    RecipeDbContext dbContext,
    IClock clock,
    DeploymentCalendar calendar,
    HistoricalInterestService historicalInterest,
    AgentSuggestionService agentSuggestions)
{
    public async Task<List<ScheduleRecipeDto>> FillTheGapAsync(int weekOffset = 0, DateOnly? referenceWeekStartDate = null)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(dbContext);
        var history = await historicalInterest.CaptureAsync();
        var suggestions = await agentSuggestions.CaptureSnapshotAsync();
        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
        var monday = context.WeekStart(weekOffset);
        var sunday = monday.AddDays(6);

        var assignedIds = await dbContext.SupperDishes
            .Where(d => d.Occurrence != null && d.Occurrence.Date >= monday && d.Occurrence.Date <= sunday)
            .Select(d => d.RecipeId)
            .ToHashSetAsync();

        var liftedIds = suggestions.CooldownLiftedIds.ToArray();
        var hiddenIds = suggestions.HiddenFromDiscoveryIds.ToArray();
        var boostIds = suggestions.OrderedBoosts.Select(b => b.RecipeId).ToArray();

        var requiredLikes = FamilyMatchRule.RequiredLikes(await dbContext.FamilyMembers.CountAsync());
        var liveCandidates = await dbContext.RecipeMatches
            .Where(m => m.LikeCount >= requiredLikes)
            .Join(dbContext.Recipes, m => m.RecipeId, r => r.Id, (m, r) => new Pool1Candidate
            {
                Id = r.Id,
                Recipe = r,
                LikeCount = m.LikeCount,
                LastCookedDate = r.LastCookedDate
            })
            .Where(x => !assignedIds.Contains(x.Id) &&
                        x.Recipe.IsReady &&
                        x.Recipe.DeletedAt == null &&
                        (!x.Recipe.CookedSuppressed || liftedIds.Contains(x.Id)))
            .OrderBy(x => x.LastCookedDate == null ? 0 : 1)
            .ThenBy(x => x.LastCookedDate)
            .ThenByDescending(x => x.LikeCount)
            .ThenBy(suggestions.BoostOrderKey<Pool1Candidate>())
            .ThenBy(x => x.Id)
            .Take(5)
            .ToListAsync();

        var dtos = liveCandidates
            .Select(x => new ScheduleRecipeDto(
                x.Id,
                x.Recipe.Name,
                $"/api/recipes/{x.Id}/hero",
                x.LikeCount,
                RecipeMapper.GetUnscaledIngredientLines(x.Recipe),
                x.Recipe.Description,
                x.Recipe.TotalTime))
            .ToList();

        if (dtos.Count < 5 && boostIds.Length > 0)
        {
            var used = dtos.Select(x => x.Id).ToHashSet();
            var eligibleBoostIds = suggestions.OrderedBoosts
                .Select(b => b.RecipeId)
                .Where(id => !used.Contains(id) && !assignedIds.Contains(id))
                .ToArray();

            if (eligibleBoostIds.Length > 0)
            {
                var boostRecipes = await dbContext.Recipes.AsNoTracking()
                    .Where(r => eligibleBoostIds.Contains(r.Id) &&
                                r.IsReady &&
                                r.DeletedAt == null &&
                                !r.RotationHumanOff &&
                                (r.SupperSuitable ?? (r.MealTypes != null && r.MealTypes.Contains("Supper"))))
                    .ToDictionaryAsync(r => r.Id);

                foreach (var boostId in eligibleBoostIds)
                {
                    if (dtos.Count >= 5) break;
                    if (!boostRecipes.TryGetValue(boostId, out var r)) continue;
                    dtos.Add(new ScheduleRecipeDto(
                        r.Id,
                        r.Name,
                        $"/api/recipes/{r.Id}/hero",
                        null,
                        RecipeMapper.GetUnscaledIngredientLines(r),
                        r.Description,
                        r.TotalTime));
                }
            }
        }

        if (dtos.Count < 5 && history.Counts.Count > 0)
        {
            var historicalIds = history.Counts.Keys.ToArray();
            var used = dtos.Select(x => x.Id).ToArray();
            var historical = await dbContext.Recipes
                .Where(r => r.IsReady &&
                            r.DeletedAt == null &&
                            !r.CookedSuppressed &&
                            historicalIds.Contains(r.Id) &&
                            !hiddenIds.Contains(r.Id) &&
                            !used.Contains(r.Id) &&
                            !assignedIds.Contains(r.Id))
                .OrderBy(r => r.LastCookedDate == null ? 0 : 1)
                .ThenBy(r => r.LastCookedDate)
                .ThenBy(r => r.Id)
                .Take(5 - dtos.Count)
                .ToListAsync();
            dtos.AddRange(historical.Select(r => new ScheduleRecipeDto(
                r.Id,
                r.Name,
                $"/api/recipes/{r.Id}/hero",
                null,
                RecipeMapper.GetUnscaledIngredientLines(r),
                r.Description,
                r.TotalTime)));
        }

        if (dtos.Count < 5)
        {
            var remaining = 5 - dtos.Count;
            var usedIds = dtos.Select(x => x.Id).ToHashSet();

            var fallback = await dbContext.Recipes.AsNoTracking()
                .Where(r => r.DeletedAt == null && r.IsReady)
                .Where(r => !usedIds.Contains(r.Id) && !assignedIds.Contains(r.Id) && !hiddenIds.Contains(r.Id))
                .Where(r =>
                    (r.IsDiscoverable && !r.CookedSuppressed) ||
                    (liftedIds.Contains(r.Id) && !r.RotationHumanOff &&
                     (r.SupperSuitable ?? (r.MealTypes != null && r.MealTypes.Contains("Supper")))))
                .Select(r => new
                {
                    Recipe = r,
                    VoteCount = dbContext.RecipeVotes.Count(v => v.RecipeId == r.Id && v.Vote == Models.VoteType.Like)
                })
                .OrderBy(x => x.Recipe.LastCookedDate == null ? 0 : 1)
                .ThenBy(x => x.Recipe.LastCookedDate)
                .ThenByDescending(x => x.VoteCount)
                .ThenBy(x => x.Recipe.Id)
                .Take(remaining)
                .ToListAsync();

            dtos.AddRange(fallback.Select(x => new ScheduleRecipeDto(
                x.Recipe.Id,
                x.Recipe.Name,
                $"/api/recipes/{x.Recipe.Id}/hero",
                null,
                RecipeMapper.GetUnscaledIngredientLines(x.Recipe),
                x.Recipe.Description,
                x.Recipe.TotalTime)));
        }

        return dtos;
    }

    private sealed class Pool1Candidate
    {
        public Guid Id { get; init; }
        public required Models.Recipe Recipe { get; init; }
        public int LikeCount { get; init; }
        public DateTimeOffset? LastCookedDate { get; init; }
    }
}
