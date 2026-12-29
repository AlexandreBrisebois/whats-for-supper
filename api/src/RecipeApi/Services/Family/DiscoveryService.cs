using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services;

public class DiscoveryService(
    RecipeDbContext dbContext,
    IScheduleEventPublisher publisher,
    IClock clock,
    DeploymentCalendar calendar,
    HistoricalInterestService historicalInterest,
    AgentSuggestionService agentSuggestions,
    CalendarPromotionGuard calendarPromotionGuard,
    VotingSession? votingSession = null)
{
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly IScheduleEventPublisher _publisher = publisher;

    public async Task<List<RecipeDto>> GetRecipesForDiscoveryAsync(Guid familyMemberId, string? mealType = null, string? cuisine = null)
    {
        await using var rankingBoundary = await VotingBoundary.BeginAsync(_dbContext);
        var history = await historicalInterest.CaptureAsync();
        var suggestions = await agentSuggestions.CaptureSnapshotAsync();
        var currentMonday = calendar.Capture(clock.UtcNow).CurrentWeekStartDate;
        var votingOpenMonday = await _dbContext.WeeklyPlans.AsNoTracking()
            .Where(p => p.Status == WeeklyPlanStatus.VotingOpen && p.WeekStartDate >= currentMonday)
            .OrderBy(p => p.WeekStartDate)
            .Select(p => (DateOnly?)p.WeekStartDate)
            .FirstOrDefaultAsync();
        var blockedAgentIds = await calendarPromotionGuard.GetDiscoveryBlockedRecipeIdsAsync(currentMonday, votingOpenMonday);

        var currentSunday = currentMonday.AddDays(6);
        var votingSunday = votingOpenMonday?.AddDays(6);
        var liftedIds = suggestions.CooldownLiftedIds.ToArray();
        var hiddenIds = suggestions.HiddenFromDiscoveryIds.ToArray();
        var blockedIds = blockedAgentIds.ToArray();

        var query = _dbContext.Recipes.AsNoTracking()
            .Where(r => r.DeletedAt == null && r.IsReady)
            .Where(r =>
                (r.IsDiscoverable && !r.CookedSuppressed) ||
                (liftedIds.Contains(r.Id) && !r.RotationHumanOff &&
                 (r.SupperSuitable ?? (r.MealTypes != null && r.MealTypes.Contains("Supper")))))
            .Where(r => !hiddenIds.Contains(r.Id))
            .Where(r => !liftedIds.Contains(r.Id) || !blockedIds.Contains(r.Id))
            .Where(r => !_dbContext.SupperDishes.Any(d =>
                d.RecipeId == r.Id &&
                d.Occurrence != null &&
                (d.Occurrence.Status == CalendarEventStatus.Planned ||
                 d.Occurrence.Status == CalendarEventStatus.Locked ||
                 d.Occurrence.Status == CalendarEventStatus.Cooked) &&
                ((d.Occurrence.Date >= currentMonday && d.Occurrence.Date <= currentSunday) ||
                 (votingOpenMonday != null && votingSunday != null &&
                  d.Occurrence.Date >= votingOpenMonday.Value && d.Occurrence.Date <= votingSunday.Value))))
            .Where(r => !_dbContext.RecipeVotes.Any(v => v.RecipeId == r.Id && v.FamilyMemberId == familyMemberId));

        if (!string.IsNullOrEmpty(mealType))
        {
            query = mealType == "Supper"
                ? query.Where(r => r.SupperSuitable ?? (r.MealTypes != null && r.MealTypes.Contains("Supper")))
                : query.Where(r => r.MealTypes != null && r.MealTypes.Contains(mealType));
        }

        if (!string.IsNullOrEmpty(cuisine))
        {
            query = query.Where(r => r.CuisineType == cuisine);
        }

        var projected = query.Select(r => new DiscoveryCandidate
        {
            Recipe = r,
            Id = r.Id,
            VoteCount = _dbContext.RecipeVotes.Count(v => v.RecipeId == r.Id && v.Vote == VoteType.Like),
            LastCookedDate = r.LastCookedDate
        });

        var ordered = projected
            .OrderByDescending(c => c.VoteCount)
            .ThenBy(suggestions.BoostOrderKey<DiscoveryCandidate>(blockedAgentIds))
            .ThenBy(c => c.LastCookedDate ?? DateTimeOffset.MinValue)
            .ThenByDescending(history.OrderKey<DiscoveryCandidate>())
            .ThenBy(c => c.Id);

        var results = await ordered.ToListAsync();

        return results.Select(c =>
        {
            var dto = RecipeMapper.MapToDto(c.Recipe);
            dto.VoteCount = c.VoteCount;
            return dto;
        }).ToList();
    }

    private sealed class DiscoveryCandidate
    {
        public required Recipe Recipe { get; init; }
        public Guid Id { get; init; }
        public int VoteCount { get; init; }
        public DateTimeOffset? LastCookedDate { get; init; }
    }

    public async Task SubmitVoteAsync(Guid recipeId, Guid familyMemberId, VoteType vote)
    {
        var context = calendar.Capture(clock.UtcNow);
        await using (var transaction = await VotingBoundary.BeginAsync(_dbContext))
        {
            var existingVote = await _dbContext.RecipeVotes
                .FirstOrDefaultAsync(v => v.RecipeId == recipeId && v.FamilyMemberId == familyMemberId);

            if (existingVote != null)
            {
                existingVote.Vote = vote;
                existingVote.VotedAt = clock.UtcNow;
            }
            else
            {
                _dbContext.RecipeVotes.Add(new RecipeVote
                {
                    RecipeId = recipeId,
                    FamilyMemberId = familyMemberId,
                    Vote = vote,
                    VotedAt = clock.UtcNow
                });
            }

            await _dbContext.SaveChangesAsync();
            if (transaction is not null) await transaction.CommitAsync();
        }

        var voteCount = await _dbContext.RecipeVotes
            .CountAsync(v => v.RecipeId == recipeId && v.Vote == VoteType.Like);
        await _publisher.PublishVoteUpdatedAsync(recipeId, voteCount);

        if (votingSession is not null &&
            (await votingSession.RefreshAfterMutationAsync())?.WeekStartDate is not null) return;

        var familySize = await _dbContext.FamilyMembers.CountAsync();
        var threshold = FamilyMatchRule.RequiredLikes(familySize);
        if (voteCount == threshold || voteCount == threshold - 1)
        {
            var owner = await _dbContext.WeeklyPlans.AsNoTracking()
                .Where(p => p.Status == WeeklyPlanStatus.VotingOpen).Select(p => (DateOnly?)p.WeekStartDate).SingleOrDefaultAsync();
            var offset = owner.HasValue ? (owner.Value.DayNumber - context.CurrentWeekStartDate.DayNumber) / 7 : 0;
            var defaults = await new SmartDefaultsReader(_dbContext).ReadAsync(offset, context);
            await _publisher.PublishSmartDefaultsUpdatedAsync(offset, defaults);
        }
    }
}
