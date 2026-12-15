using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using RecipeApi.Dto;
using System.Text.Json;

namespace RecipeApi.Tests.Integration;

public partial class ScheduleIntegrationTests : IAsyncLifetime
{
    [Fact]
    public async Task State_Transition_Draft_To_VotingOpen()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Pasta Carbonara" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(0);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)today.DayOfWeek - 1 + 7) % 7;
        var monday = today.AddDays(-daysToMonday);

        var plan = _db.WeeklyPlans.FirstOrDefault(p => p.WeekStartDate == monday);
        Assert.NotNull(plan);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, plan.Status);
    }

    [Fact]
    public async Task State_Transition_VotingOpen_To_Locked_Purges_Votes()
    {
        var recipeId = Guid.NewGuid();
        var memberId = _factory.DefaultFamilyMemberId;

        var recipe = new Recipe { Id = recipeId, Name = "Pad Thai" };
        _db.Recipes.Add(recipe);

        await _voting.OpenVotingAsync(0);
        await _db.SaveChangesAsync();

        var vote1 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = memberId, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote1);
        await _db.SaveChangesAsync();

        var votesBeforeLock = _db.RecipeVotes.Count();
        Assert.Equal(1, votesBeforeLock);

        await _voting.LockScheduleAsync(0);

        var plan = _db.WeeklyPlans.FirstOrDefault();
        Assert.Equal(WeeklyPlanStatus.Locked, plan?.Status);

        var votesAfterLock = _db.RecipeVotes.Count();
        Assert.Equal(0, votesAfterLock);
    }

    [Fact]
    public async Task Recipe_LastCookedDate_NOT_Updated_On_Lock()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Grilled Fish", LastCookedDate = null };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = date,
                Status = CalendarEventStatus.Planned,
            }
        );
        await _db.SaveChangesAsync();

        await _voting.LockScheduleAsync(0);

        var updatedRecipe = _db.Recipes.Find(recipeId);
        Assert.NotNull(updatedRecipe);
        Assert.Null(updatedRecipe.LastCookedDate);
    }

    [Fact]
    public async Task Recipe_LastCookedDate_Updated_On_Cooked_Validation()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Risotto" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(
            new CalendarEvent
            {
                Id = Guid.NewGuid(),
                Dishes = SupperDishTestHelpers.SingleDish(recipeId),
                Date = date,
                Status = CalendarEventStatus.Planned,
            }
        );
        await _db.SaveChangesAsync();

        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(2));

        var updatedRecipe = _db.Recipes.Find(recipeId);
        Assert.NotNull(updatedRecipe?.LastCookedDate);
        var lastCookedDate = DateOnly.FromDateTime(updatedRecipe.LastCookedDate.Value.DateTime);
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        Assert.Equal(today, lastCookedDate);

        var updatedEvent = _db.CalendarEvents.FirstOrDefault();
        Assert.NotNull(updatedEvent);
        Assert.Equal(CalendarEventStatus.Cooked, updatedEvent.Status);
    }

    [Fact]
    public async Task Vote_Polling_Reflects_Real_Time_Updates()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Steak" };
        _db.Recipes.Add(recipe);

        await _voting.OpenVotingAsync(0);
        await _db.SaveChangesAsync();

        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        _db.AddMembers(member1, member2);

        var vote1 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote1);
        await _db.SaveChangesAsync();

        var countAfterVote1 = _db.RecipeVotes.Count(v => v.RecipeId == recipeId);
        Assert.Equal(1, countAfterVote1);

        var vote2 = new RecipeVote { RecipeId = recipeId, FamilyMemberId = member2, Vote = VoteType.Like };
        _db.RecipeVotes.Add(vote2);
        await _db.SaveChangesAsync();

        var countAfterVote2 = _db.RecipeVotes.Count(v => v.RecipeId == recipeId);
        Assert.Equal(2, countAfterVote2);
    }


    [Fact]
    public async Task AssignRecipe_RecomputesPersistedGroceryItems_AndPreservesGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Assign grocery recipe",
            Ingredients = "[\"assign carrots\"]",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("assign carrots", null, null)])
        });
        await _db.SaveChangesAsync();

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.All(JsonSerializer.Deserialize<Dictionary<string, bool>>(reloaded.GroceryState)!.Values, value => Assert.False(value));
        Assert.Contains(ReadGroceryItems(reloaded), item => item.NormalizedKey == "assign carrots" && item.RecipeIds.Contains(recipeId));
    }

    [Fact]
    public async Task RemoveRecipe_RecomputesPersistedGroceryItems_AndPreservesGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Remove grocery recipe",
            Ingredients = "[\"remove onions\"]",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("remove onions", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(monday, CancellationToken.None);
        await CheckPersistedRowAsync(monday);
        await _assignment.RemoveRecipeAsync(monday);

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.Equal(groceryState, reloaded.GroceryState);
        Assert.Empty(ReadGroceryItems(reloaded));
    }

    [Fact]
    public async Task SameWeekMove_PreservesPersistedGroceryItems_AndGroceryState()
    {
        var monday = GetWeekMonday();
        const string groceryState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.Add(new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            GroceryState = groceryState,
            GroceryItems = "[]"
        });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Same week grocery recipe",
            Ingredients = "[\"same week peppers\"]",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("same week peppers", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = monday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(monday, CancellationToken.None);
        var checkedRow = await CheckPersistedRowAsync(monday);
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, 1, "swap", FromIndex: 0));

        var reloaded = await ReloadWeeklyPlanAsync(monday);
        Assert.True(JsonSerializer.Deserialize<Dictionary<string, bool>>(reloaded.GroceryState)![checkedRow]);
        Assert.Equal(checkedRow, Assert.Single(ReadGroceryItems(reloaded)).RowId);
        Assert.Contains(ReadGroceryItems(reloaded), item => item.NormalizedKey == "same week peppers" && item.RecipeIds.Contains(recipeId));
    }

    [Fact]
    public async Task CrossWeekMove_RecomputesBothPersistedGroceryLists_AndPreservesGroceryState()
    {
        var sourceMonday = GetWeekMonday();
        var targetMonday = GetWeekMonday(1);
        const string sourceState = "{}";
        const string targetState = "{}";
        var recipeId = Guid.NewGuid();
        _db.WeeklyPlans.AddRange(
            new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = sourceMonday, GroceryState = sourceState, GroceryItems = "[]" },
            new WeeklyPlan { Id = Guid.NewGuid(), WeekStartDate = targetMonday, GroceryState = targetState, GroceryItems = "[]" });
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Cross week grocery recipe",
            Ingredients = "[\"cross week cabbage\"]",
            StructuredContent = SupperServingsPostgresTests.BuildStructuredContent([("cross week cabbage", null, null)])
        });
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = sourceMonday,
            Status = CalendarEventStatus.Planned
        });
        await _db.SaveChangesAsync();

        await _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>().RecomputeForWeekAsync(sourceMonday, CancellationToken.None);
        var sourceRow = await CheckPersistedRowAsync(sourceMonday);
        await _movement.MoveScheduleEventAsync(new MoveScheduleDto(0, recipeId, Intent: "defer", TargetWeekOffset: 1, FromIndex: 0));

        var source = await ReloadWeeklyPlanAsync(sourceMonday);
        var target = await ReloadWeeklyPlanAsync(targetMonday);
        Assert.Equal(sourceState, source.GroceryState);
        Assert.Empty(ReadGroceryItems(source));
        var targetRow = Assert.Single(ReadGroceryItems(target));
        Assert.NotEqual(sourceRow, targetRow.RowId);
        Assert.False(JsonSerializer.Deserialize<Dictionary<string, bool>>(target.GroceryState)![targetRow.RowId]);
        Assert.Contains(ReadGroceryItems(target), item => item.NormalizedKey == "cross week cabbage" && item.RecipeIds.Contains(recipeId));
    }


    [Fact]
    public async Task GroceryState_Persists_And_Can_Be_Retrieved()
    {
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        var monday = date.AddDays(-daysToMonday);

        var groceryStateJson = "{\"aisles\":[\"Produce\",\"Dairy\"],\"checkedItems\":[\"tomatoes\"]}";
        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
            GroceryState = groceryStateJson,
        };
        _db.WeeklyPlans.Add(plan);
        await _db.SaveChangesAsync();

        var retrievedPlan = _db.WeeklyPlans.FirstOrDefault(p => p.Id == plan.Id);

        Assert.NotNull(retrievedPlan);
        Assert.Equal(groceryStateJson, retrievedPlan.GroceryState);
    }


    [Fact]
    public async Task UpdateGroceryStateAsync_Persists_State_To_Database()
    {
        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var daysToMonday = ((int)date.DayOfWeek - 1 + 7) % 7;
        var monday = date.AddDays(-daysToMonday);

        var plan = new WeeklyPlan
        {
            Id = Guid.NewGuid(),
            WeekStartDate = monday,
            Status = WeeklyPlanStatus.Locked,
            GroceryState = "{}",
        };
        _db.WeeklyPlans.Add(plan);
        await _db.SaveChangesAsync();

        var groceryState = new Dictionary<string, bool>
        {
            { "tomatoes", true },
            { "milk", false },
        };
        await _groceryMutations.UpdateGroceryStateAsync(0, groceryState);

        var retrieved = _db.WeeklyPlans.FirstOrDefault(p => p.Id == plan.Id);
        Assert.NotNull(retrieved);
        Assert.Contains("tomatoes", retrieved.GroceryState);
    }

    [Fact]
    public async Task Await_Consensus_Status_Represents_Voting_In_Progress()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Tacos" };
        _db.Recipes.Add(recipe);

        var date = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        var consensusEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = date,
            Status = CalendarEventStatus.AwaitingConsensus,
        };
        _db.CalendarEvents.Add(consensusEvent);
        await _db.SaveChangesAsync();

        var member1 = Guid.NewGuid();
        _db.AddMembers(member1);
        _db.RecipeVotes.Add(
            new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like }
        );
        await _db.SaveChangesAsync();

        var votes = _db.RecipeVotes.Where(v => v.RecipeId == recipeId).ToList();
        Assert.Single(votes);

        await _service.Lifecycle.ValidateDayAsync(date.ToString("yyyy-MM-dd"), new ValidationDto(1));

        var votesAfter = _db.RecipeVotes.Where(v => v.RecipeId == recipeId).ToList();
        Assert.Empty(votesAfter);
    }


    [Fact]
    public async Task Complete_Workflow_Draft_To_Cooked_With_Votes_And_Persistence()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "BBQ Ribs" };
        _db.Recipes.Add(recipe);

        var eventDate = new DateOnly(2026, 4, 27);
        var calendarEvent = new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = eventDate,
            Status = CalendarEventStatus.Planned,
        };
        _db.CalendarEvents.Add(calendarEvent);
        await _db.SaveChangesAsync();

        await _voting.OpenVotingAsync(0);
        var planAfterVotingOpen = _db.WeeklyPlans.FirstOrDefault();
        Assert.NotNull(planAfterVotingOpen);
        Assert.Equal(WeeklyPlanStatus.VotingOpen, planAfterVotingOpen.Status);

        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        _db.AddMembers(member1, member2);
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member1, Vote = VoteType.Like });
        _db.RecipeVotes.Add(new RecipeVote { RecipeId = recipeId, FamilyMemberId = member2, Vote = VoteType.Like });
        await _db.SaveChangesAsync();

        var votesBeforeLock = _db.RecipeVotes.Count();
        Assert.Equal(2, votesBeforeLock);


        await _voting.LockScheduleAsync(0);
        var planAfterLock = _db.WeeklyPlans.FirstOrDefault();
        Assert.NotNull(planAfterLock);
        Assert.Equal(WeeklyPlanStatus.Locked, planAfterLock.Status);

        var votesAfterLock = _db.RecipeVotes.Count();
        Assert.Equal(0, votesAfterLock);

        var recipeAfterLock = _db.Recipes.Find(recipeId);
        Assert.Null(recipeAfterLock?.LastCookedDate);

        await _service.Lifecycle.ValidateDayAsync(eventDate.ToString("yyyy-MM-dd"), new ValidationDto(2));

        var recipeAfterCooked = _db.Recipes.Find(recipeId);
        Assert.NotNull(recipeAfterCooked?.LastCookedDate);
        var cookedDateOnly = DateOnly.FromDateTime(recipeAfterCooked.LastCookedDate.Value.DateTime);
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        Assert.Equal(today, cookedDateOnly);

        var eventAfterCooked = _db.CalendarEvents.First();
        Assert.Equal(CalendarEventStatus.Cooked, eventAfterCooked.Status);
    }
}
