using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class ScheduleGapFillServiceTests
{
    [Theory]
    [InlineData(1, 1, true)]
    [InlineData(2, 1, false)]
    [InlineData(2, 2, true)]
    [InlineData(3, 1, false)]
    [InlineData(3, 2, true)]
    [InlineData(4, 2, false)]
    [InlineData(4, 3, true)]
    public async Task FillTheGap_RanksARecipeAsAFamilyMatchOnlyAboveHalf(int familySize, int likes, bool isMatch)
    {
        await using var ctx = TestDbContextFactory.Create();
        var clock = new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var service = new ScheduleGapFillService(ctx, clock, calendar,
            TestHistoricalInterest.Create(ctx, clock, calendar),
            TestAgentSuggestions.Create(ctx, clock));

        var liked = new Recipe
        {
            Id = Guid.NewGuid(),
            Name = "Liked",
            IsReady = true,
            IsDiscoverable = true,
            LastCookedDate = clock.UtcNow.AddDays(-1)
        };
        var neverCooked = new Recipe { Id = Guid.NewGuid(), Name = "Never cooked", IsReady = true, IsDiscoverable = true };
        ctx.Recipes.AddRange(liked, neverCooked);
        ctx.AddDiscoverable(
            new DiscoveryRecipe { Id = liked.Id, Name = liked.Name, LastCookedDate = liked.LastCookedDate, VoteCount = likes },
            new DiscoveryRecipe { Id = neverCooked.Id, Name = neverCooked.Name });
        for (var i = 0; i < familySize; i++)
        {
            var member = new FamilyMember { Id = Guid.NewGuid(), Name = $"Member {i}" };
            ctx.FamilyMembers.Add(member);
            if (i < likes)
                ctx.RecipeVotes.Add(new RecipeVote { RecipeId = liked.Id, FamilyMemberId = member.Id, Vote = VoteType.Like });
        }
        await ctx.SaveChangesAsync();

        var results = await service.FillTheGapAsync();

        Assert.Equal(2, results.Count);
        Assert.Equal(isMatch ? liked.Id : neverCooked.Id, results[0].Id);
        Assert.Equal(isMatch ? likes : null, results.Single(r => r.Id == liked.Id).VoteCount);
    }
}
