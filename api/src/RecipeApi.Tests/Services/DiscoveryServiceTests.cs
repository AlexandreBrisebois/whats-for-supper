using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;

namespace RecipeApi.Tests.Services;

public class DiscoveryServiceTests
{
    [Fact]
    public async Task SubmitVoteAsync_RefreshesDefaultsForTheNonzeroOwningWeek()
    {
        await using var ctx = TestDbContextFactory.Create();
        var clock = new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var publisher = new Mock<IScheduleEventPublisher>();
        var service = new DiscoveryService(ctx, publisher.Object, clock, calendar,
            TestHistoricalInterest.Create(ctx, clock, calendar));
        var monday = new DateOnly(2026, 10, 19);
        var member = new FamilyMember { Id = Guid.NewGuid(), Name = "Member" };
        var recipe = new Recipe { Id = Guid.NewGuid(), Name = "Candidate" };
        ctx.FamilyMembers.Add(member);
        ctx.Recipes.Add(recipe);
        ctx.WeeklyPlans.Add(new WeeklyPlan { WeekStartDate = monday,
            Status = WeeklyPlanStatus.VotingOpen, VotingRoundId = Guid.NewGuid() });
        for (var i = 0; i < 4; i++)
            ctx.CalendarEvents.Add(new CalendarEvent { Id = Guid.NewGuid(), Date = monday.AddDays(i),
                Status = CalendarEventStatus.Skipped, NonCookingKind = "eating_out" });
        await ctx.SaveChangesAsync();

        await service.SubmitVoteAsync(recipe.Id, member.Id, VoteType.Like);

        publisher.Verify(x => x.PublishSmartDefaultsUpdatedAsync(1,
            It.Is<RecipeApi.Dto.SmartDefaultsDto>(d => d.WeekStartDate == monday &&
                d.PreSelectedRecipes.Count == 1 && d.PreSelectedRecipes[0].DayIndex == 4), null), Times.Once);
        Assert.Single(ctx.RecipeVotes);
        Assert.Equal(4, ctx.CalendarEvents.Count());
    }

    [Theory]
    [InlineData(CalendarEventStatus.Planned, 0, false)]
    [InlineData(CalendarEventStatus.Locked, 0, false)]
    [InlineData(CalendarEventStatus.Cooked, 0, false)]
    [InlineData(CalendarEventStatus.AwaitingConsensus, 0, true)]
    [InlineData(CalendarEventStatus.Skipped, 0, true)]
    [InlineData(CalendarEventStatus.Planned, 7, true)]
    public async Task CurrentCommittedPlan_ExcludesDiscovery(CalendarEventStatus status, int days, bool visible)
    {
        await using var ctx = TestDbContextFactory.Create();
        var id = Guid.NewGuid();
        var member = Guid.NewGuid();
        var monday = new DateOnly(2026, 10, 12);
        ctx.DiscoveryRecipes.Add(new DiscoveryRecipe { Id = id, MealTypes = ["Supper"] });
        var eventId = Guid.NewGuid();
        ctx.CalendarEvents.Add(new CalendarEvent
        {
            Id = eventId,
            Date = monday.AddDays(days),
            Status = status,
            Dishes = [new SupperDish { OccurrenceId = eventId, RecipeId = id, Role = "main", Position = 0 }]
        });
        await ctx.SaveChangesAsync();
        var service = MakeService(ctx);
        Assert.Equal(visible ? 1 : 0, (await service.GetRecipesForDiscoveryAsync(member)).Count);
    }

    [Theory]
    [InlineData(CalendarEventStatus.Planned, 7, false)]
    [InlineData(CalendarEventStatus.Locked, 7, false)]
    [InlineData(CalendarEventStatus.Cooked, 7, false)]
    [InlineData(CalendarEventStatus.AwaitingConsensus, 7, true)]
    [InlineData(CalendarEventStatus.Skipped, 7, true)]
    [InlineData(CalendarEventStatus.Planned, 14, true)]
    public async Task VotingOpenPlan_ExcludesDiscoveryForVotingWeek(CalendarEventStatus status, int days, bool visible)
    {
        await using var ctx = TestDbContextFactory.Create();
        var id = Guid.NewGuid();
        var member = Guid.NewGuid();
        var currentMonday = new DateOnly(2026, 10, 12);
        var votingMonday = currentMonday.AddDays(7);
        ctx.WeeklyPlans.Add(new WeeklyPlan
        {
            WeekStartDate = votingMonday,
            Status = WeeklyPlanStatus.VotingOpen,
            VotingRoundId = Guid.NewGuid()
        });
        ctx.DiscoveryRecipes.Add(new DiscoveryRecipe { Id = id, MealTypes = ["Supper"] });
        var eventId = Guid.NewGuid();
        ctx.CalendarEvents.Add(new CalendarEvent
        {
            Id = eventId,
            Date = currentMonday.AddDays(days),
            Status = status,
            Dishes = [new SupperDish { OccurrenceId = eventId, RecipeId = id, Role = "main", Position = 0 }]
        });
        await ctx.SaveChangesAsync();
        var service = MakeService(ctx);
        Assert.Equal(visible ? 1 : 0, (await service.GetRecipesForDiscoveryAsync(member)).Count);
    }

    private static DiscoveryService MakeService(RecipeDbContext ctx)
        {
        var clock = new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return new(ctx, new Mock<IScheduleEventPublisher>().Object, clock, calendar,
            TestHistoricalInterest.Create(ctx, clock, calendar));
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_Returns_Only_Unvoted_Recipes()
    {
        // Arrange
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var recipe1 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, CuisineType = "Italian" };
        var recipe2 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, CuisineType = "Italian" };
        
        ctx.DiscoveryRecipes.AddRange(
            new DiscoveryRecipe { Id = recipe1.Id, CuisineType = "Italian" },
            new DiscoveryRecipe { Id = recipe2.Id, CuisineType = "Italian" }
        );

        ctx.RecipeVotes.Add(new RecipeVote { RecipeId = recipe1.Id, FamilyMemberId = memberId, Vote = VoteType.Like });
        await ctx.SaveChangesAsync();

        // Act
        var results = await service.GetRecipesForDiscoveryAsync(memberId);

        // Assert
        Assert.Single(results);
        Assert.Equal(recipe2.Id, results[0].Id);
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_Returns_Only_Discoverable_Recipes()
    {
        // Arrange
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var recipe1 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true };
        var recipe2 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = false };
        
        ctx.DiscoveryRecipes.Add(new DiscoveryRecipe { Id = recipe1.Id });
        // recipe2 is not discoverable, so it wouldn't be in the view anyway
        
        await ctx.SaveChangesAsync();

        // Act
        var results = await service.GetRecipesForDiscoveryAsync(memberId);

        // Assert
        Assert.Single(results);
        Assert.Equal(recipe1.Id, results[0].Id);
    }

    [Fact]
    public async Task IsMatchAsync_Returns_True_When_50Percent_Or_More_Like()
    {
        // Arrange
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var recipeId = Guid.NewGuid();

        var member1 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 1" };
        var member2 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 2" };
        ctx.FamilyMembers.AddRange(member1, member2);
        ctx.Recipes.Add(new Recipe { Id = recipeId, IsDiscoverable = true });

        ctx.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1.Id, Vote = VoteType.Like });
        
        // Seed the view-backed DbSet since In-Memory DB doesn't support views
        ctx.RecipeMatches.Add(new RecipeMatch { RecipeId = recipeId, LikeCount = 1 });
        
        await ctx.SaveChangesAsync();

        // Act
        var isMatch = await service.IsMatchAsync(recipeId);

        // Assert
        Assert.True(isMatch); // 1 out of 2 is 50%
    }

    [Fact]
    public async Task IsMatchAsync_Returns_False_When_Less_Than_50Percent_Like()
    {
        // Arrange
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var recipeId = Guid.NewGuid();

        var member1 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 1" };
        var member2 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 2" };
        var member3 = new FamilyMember { Id = Guid.NewGuid(), Name = "Member 3" };
        ctx.FamilyMembers.AddRange(member1, member2, member3);
        ctx.Recipes.Add(new Recipe { Id = recipeId, IsDiscoverable = true });

        ctx.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1.Id, Vote = VoteType.Like });
        
        // Ensure RecipeMatches is empty for this recipe (which is the default, but being explicit here if needed)
        // In-Memory DB won't have it unless we add it.

        await ctx.SaveChangesAsync();

        // Act
        var isMatch = await service.IsMatchAsync(recipeId);

        // Assert
        Assert.False(isMatch); // 1 out of 3 is 33%
    }


    [Fact]
    public void DiscoveryController_DoesNotExposeCategoriesEndpoint()
    {
        var controllerType = typeof(RecipeApi.Controllers.DiscoveryController);
        Assert.Null(controllerType.GetMethod("GetCategories"));
        Assert.DoesNotContain(
            controllerType.GetMethods(),
            m => m.GetCustomAttributes(typeof(Microsoft.AspNetCore.Mvc.HttpGetAttribute), false)
                .Cast<Microsoft.AspNetCore.Mvc.HttpGetAttribute>()
                .Any(a => string.Equals(a.Template, "categories", StringComparison.OrdinalIgnoreCase)));
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_Orders_By_VoteCount_And_LastCookedDate()
    {
        // Arrange
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var now = new DateTimeOffset(2026, 4, 23, 12, 0, 0, TimeSpan.Zero);
        var recipe1 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, LastCookedDate = now.AddDays(-1) }; // Less votes, older
        var recipe2 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, LastCookedDate = now };          // Less votes, newer
        var recipe3 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, LastCookedDate = now.AddDays(-2) }; // More votes
        var recipe4 = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, LastCookedDate = null };        // Never cooked

        ctx.Recipes.AddRange(recipe1, recipe2, recipe3, recipe4);

        ctx.DiscoveryRecipes.AddRange(
            new DiscoveryRecipe { Id = recipe1.Id, LastCookedDate = recipe1.LastCookedDate, VoteCount = 0 },
            new DiscoveryRecipe { Id = recipe2.Id, LastCookedDate = recipe2.LastCookedDate, VoteCount = 0 },
            new DiscoveryRecipe { Id = recipe3.Id, LastCookedDate = recipe3.LastCookedDate, VoteCount = 1 },
            new DiscoveryRecipe { Id = recipe4.Id, LastCookedDate = recipe4.LastCookedDate, VoteCount = 0 }
        );

        // Add votes: recipe3 has 1 vote, others have 0
        ctx.RecipeVotes.Add(new RecipeVote { RecipeId = recipe3.Id, FamilyMemberId = Guid.NewGuid(), Vote = VoteType.Like });

        await ctx.SaveChangesAsync();

        // Act
        var results = await service.GetRecipesForDiscoveryAsync(memberId);

        // Assert
        Assert.Equal(4, results.Count);
        Assert.Equal(recipe3.Id, results[0].Id); // Top due to vote count (1 vote)
        Assert.Equal(1, results[0].VoteCount);
        Assert.Equal(recipe4.Id, results[1].Id); // Never cooked (NULL → MinValue) comes first among 0-vote group
        Assert.Equal(recipe1.Id, results[2].Id); // Cooked yesterday (older) before today
        Assert.Equal(recipe2.Id, results[3].Id); // Cooked today (most recent) is last
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_WithCuisineFilter_FiltersByCuisineType()
    {
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var italian = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, CuisineType = "Italian", MealTypes = ["Supper"] };
        var greek = new Recipe { Id = Guid.NewGuid(), IsDiscoverable = true, CuisineType = "Greek", MealTypes = ["Supper"] };
        ctx.Recipes.AddRange(italian, greek);
        ctx.DiscoveryRecipes.AddRange(
            new DiscoveryRecipe { Id = italian.Id, CuisineType = italian.CuisineType, MealTypes = ["Supper"] },
            new DiscoveryRecipe { Id = greek.Id, CuisineType = greek.CuisineType, MealTypes = ["Supper"] });
        await ctx.SaveChangesAsync();

        var results = await service.GetRecipesForDiscoveryAsync(memberId, mealType: "Supper", cuisine: "Italian");

        Assert.Single(results);
        Assert.Equal(italian.Id, results[0].Id);
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_SupperFilter_UsesSupperSuitableAndMealTypesWithoutLegacyCategory()
    {
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var nonSupperLunch = new DiscoveryRecipe
        {
            Id = Guid.NewGuid(),
            Name = "Lunch Without Supper",
            MealTypes = ["Lunch"],
            SupperSuitable = null,
        };
        var mealTypesSupper = new DiscoveryRecipe
        {
            Id = Guid.NewGuid(),
            Name = "MealTypes Supper",
            MealTypes = ["Supper"],
            SupperSuitable = null,
        };
        var explicitSuitableLunch = new DiscoveryRecipe
        {
            Id = Guid.NewGuid(),
            Name = "Explicit Suitable Lunch",
            MealTypes = ["Lunch"],
            SupperSuitable = true,
        };
        ctx.DiscoveryRecipes.AddRange(nonSupperLunch, mealTypesSupper, explicitSuitableLunch);
        await ctx.SaveChangesAsync();

        var results = await service.GetRecipesForDiscoveryAsync(memberId, "Supper");

        var ids = results.Select(r => r.Id).ToHashSet();
        Assert.DoesNotContain(nonSupperLunch.Id, ids);
        Assert.Contains(mealTypesSupper.Id, ids);
        Assert.Contains(explicitSuitableLunch.Id, ids);
    }

    [Fact]
    public async Task GetRecipesForDiscoveryAsync_NonSupperFilter_MatchesMealTypesArray()
    {
        await using var ctx = TestDbContextFactory.Create();
        var service = MakeService(ctx);
        var memberId = Guid.NewGuid();

        var lunchByMealType = new DiscoveryRecipe
        {
            Id = Guid.NewGuid(),
            Name = "Lunch Bowl",
            MealTypes = ["Lunch", "Supper"],
            SupperSuitable = true,
        };
        var supperOnly = new DiscoveryRecipe
        {
            Id = Guid.NewGuid(),
            Name = "Supper Only",
            MealTypes = ["Supper"],
            SupperSuitable = true,
        };
        ctx.DiscoveryRecipes.AddRange(lunchByMealType, supperOnly);
        await ctx.SaveChangesAsync();

        var results = await service.GetRecipesForDiscoveryAsync(memberId, "Lunch");

        Assert.Single(results);
        Assert.Equal(lunchByMealType.Id, results[0].Id);
    }
}
