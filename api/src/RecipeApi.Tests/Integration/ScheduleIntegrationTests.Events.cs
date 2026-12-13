using RecipeApi.Models;
using Microsoft.Extensions.DependencyInjection;
using Xunit;
using RecipeApi.Dto;
using Moq;
using RecipeApi.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace RecipeApi.Tests.Integration;

public partial class ScheduleIntegrationTests : IAsyncLifetime
{
    [Fact]
    public async Task UpdateGroceryState_PublishesGroceryUpdatedEvent()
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

        _publisherMock.Verify(
            p => p.PublishGroceryUpdatedAsync(
                0,
                It.Is<Dictionary<string, bool>>(s =>
                    s.ContainsKey("tomatoes") && s["tomatoes"] == true &&
                    s.ContainsKey("milk") && s["milk"] == false),
                new DateOnly(2026, 10, 12)),
            Times.Once);
    }


    [Fact]
    public async Task AssignRecipe_PublishesWeekUpdatedAndFillTheGapEvents()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Lasagna" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _assignment.AssignRecipeAsync(new AssignScheduleDto(0, 0, recipeId));

        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);

        _publisherMock.Verify(
            p => p.PublishFillTheGapInvalidatedAsync(0, new DateOnly(2026, 10, 12)),
            Times.Once);
    }

    [Fact]
    public async Task ValidateDay_PublishesSlotUpdatedEvent()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Pasta" };
        _db.Recipes.Add(recipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        await _service.Lifecycle.ValidateDayAsync(today.ToString("yyyy-MM-dd"), new ValidationDto(2));

        _publisherMock.Verify(
            p => p.PublishSlotUpdatedAsync(
                today,
                2,
                It.Is<SupperPlanDto>(plan => plan is MealPlan && ((MealPlan)plan).Dishes[0].Recipe.Id == recipeId),
                null,
                It.Is<Guid?>(id => id != null),
                It.Is<long>(r => r > 0)),
            Times.Once);
    }

    [Fact]
    public async Task LockSchedule_PublishesWeekUpdatedEvent()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Stir Fry" };
        _db.Recipes.Add(recipe);
        await _db.SaveChangesAsync();

        await _voting.LockScheduleAsync(0);

        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);
    }

    [Fact]
    public async Task RemoveRecipe_PublishesWeekUpdatedAndFillTheGapEvents()
    {
        var recipeId = Guid.NewGuid();
        var recipe = new Recipe { Id = recipeId, Name = "Tacos" };
        _db.Recipes.Add(recipe);

        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        _db.CalendarEvents.Add(new CalendarEvent
        {
            Id = Guid.NewGuid(),
            Dishes = SupperDishTestHelpers.SingleDish(recipeId),
            Date = today,
            Status = CalendarEventStatus.Planned,
        });
        await _db.SaveChangesAsync();

        await _assignment.RemoveRecipeAsync(today);

        _publisherMock.Verify(
            p => p.PublishWeekUpdatedAsync(It.IsAny<ScheduleDays>()),
            Times.Once);

        _publisherMock.Verify(
            p => p.PublishFillTheGapInvalidatedAsync(It.IsAny<int>(), It.IsAny<DateOnly>()),
            Times.Once);
    }


    [Fact]
    public async Task Vote_PublishesVoteUpdatedEvent()
    {
        var memberId = Guid.NewGuid();
        var recipeId = Guid.NewGuid();

        _db.FamilyMembers.Add(new FamilyMember { Id = memberId, Name = "Alex" });
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Pasta" });
        await _db.SaveChangesAsync();

        await _discoveryService.SubmitVoteAsync(recipeId, memberId, VoteType.Like);

        _publisherMock.Verify(
            p => p.PublishVoteUpdatedAsync(recipeId, 1),
            Times.Once);
    }

    [Fact]
    public async Task VoteThresholdCrossed_PublishesSmartDefaultsUpdatedEvent()
    {
        var member1 = Guid.NewGuid();
        var member2 = Guid.NewGuid();
        var recipeId = Guid.NewGuid();

        _db.FamilyMembers.AddRange(
            new FamilyMember { Id = member1, Name = "Alex" },
            new FamilyMember { Id = member2, Name = "Jordan" });
        _db.Recipes.Add(new Recipe { Id = recipeId, Name = "Lasagna" });

        await _db.SaveChangesAsync();

        await _discoveryService.SubmitVoteAsync(recipeId, member1, VoteType.Like);

        _publisherMock.Verify(
            p => p.PublishSmartDefaultsUpdatedAsync(0, It.IsAny<SmartDefaultsDto>()),
            Times.Once);

        _publisherMock.Reset();

        await _discoveryService.SubmitVoteAsync(recipeId, member2, VoteType.Like);

        _publisherMock.Verify(
            p => p.PublishSmartDefaultsUpdatedAsync(0, It.IsAny<SmartDefaultsDto>()),
            Times.Once);
    }


    [Fact]
    public async Task RecipeReady_PublishesRecipeReadyEvent()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti Carbonara",
            ImageCount = 0,
            IsSynthesized = true,
            IsDiscoverable = false,
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(recipeId, It.IsAny<string>(), It.IsAny<string?>()),
            Times.Once);
    }

    [Fact]
    public async Task RecipeReady_PublishesEnrichedPayload()
    {
        var recipeId = Guid.NewGuid();
        _db.Recipes.Add(new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti Carbonara",
            ImageCount = 2,
            IsSynthesized = false,
            IsDiscoverable = false,
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = recipeId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        await processor.ExecuteAsync(task, CancellationToken.None);

        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(
                recipeId,
                "Spaghetti Carbonara",
                $"/api/recipes/{recipeId}/hero",
                null,
                false),
            Times.Once);
    }

    [Fact]
    public async Task RecipeReady_WhenDuplicateExists_FlagsDuplicateReportAndPublishesDuplicateFlag()
    {
        var existingId = Guid.NewGuid();
        var newId = Guid.NewGuid();
        _db.Recipes.AddRange(
            new Recipe
            {
                Id = existingId,
                Name = "Spaghetti Carbonara",
                SourceUrl = "https://example.com/recipes/carbonara/",
                IsReady = true,
                IsDiscoverable = true,
                CreatedAt = new DateTimeOffset(2026, 10, 10, 12, 0, 0, TimeSpan.Zero),
                UpdatedAt = new DateTimeOffset(2026, 10, 10, 12, 0, 0, TimeSpan.Zero)
            },
            new Recipe
            {
                Id = newId,
                Name = "Spaghetti Carbonara",
                SourceUrl = "https://EXAMPLE.COM/recipes/carbonara?utm_source=ig#top",
                IsReady = false,
                IsDiscoverable = false,
                ImageCount = 1,
                CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
                UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero)
            });
        await _db.SaveChangesAsync();

        var publisherMock = new Mock<IScheduleEventPublisher>();
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = Guid.NewGuid(),
            TaskName = "recipe_ready",
            ProcessorName = "RecipeReady",
            Payload = System.Text.Json.JsonSerializer.Serialize(new { recipeId = newId.ToString() }),
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
            UpdatedAt = new DateTimeOffset(2026, 10, 12, 1, 30, 0, TimeSpan.Zero),
        };

        var processor = await RecipeApi.Tests.Services.RecipeServingsTests.ReadyProcessor(_db, publisherMock.Object);
        var result = await processor.ExecuteAsync(task, CancellationToken.None);

        var receiptJson = System.Text.Json.JsonSerializer.Serialize(result);
        using var receiptDoc = System.Text.Json.JsonDocument.Parse(receiptJson);
        Assert.Equal("Ready", receiptDoc.RootElement.GetProperty("Status").GetString());
        Assert.Equal(newId, receiptDoc.RootElement.GetProperty("RecipeId").GetGuid());
        Assert.Equal(2, receiptDoc.RootElement.EnumerateObject().Count());

        var report = await _db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == newId);
        Assert.NotNull(report);
        Assert.Equal(["duplicate"], report.Reasons);
        Assert.Equal(RecipeImportReportStatus.Reported, report.Status);
        Assert.Null(report.ReportedBy);

        publisherMock.Verify(
            p => p.PublishRecipeReadyAsync(
                newId,
                "Spaghetti Carbonara",
                $"/api/recipes/{newId}/hero",
                null,
                true),
            Times.Once);
    }
}
