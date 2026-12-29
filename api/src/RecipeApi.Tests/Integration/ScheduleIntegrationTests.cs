using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using RecipeApi.Dto;
using Moq;
using RecipeApi.Infrastructure;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;

namespace RecipeApi.Tests.Integration;

public partial class ScheduleIntegrationTests : IAsyncLifetime
{
    private TestWebApplicationFactory _factory = null!;

    private IServiceScope _scope = null!;

    private RecipeDbContext _db = null!;

    private RecipeApi.Tests.Infrastructure.TestScheduleServices _service = null!;

    private ScheduleMovementService _movement = null!;

    private ScheduleAssignmentService _assignment = null!;

    private ScheduleVotingService _voting = null!;

    private GroceryMutationService _groceryMutations = null!;

    private DiscoveryService _discoveryService = null!;

    private Mock<IScheduleEventPublisher> _publisherMock = null!;

    private HttpClient _client = null!;

    public async Task InitializeAsync()
    {
        _factory = await TestWebApplicationFactory.CreateAsync(new RecipeApi.Tests.Integration.DeploymentCalendarIntegrationTests.CalendarClock());
        _scope = _factory.Services.CreateScope();
        _db = _scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        _publisherMock = new Mock<IScheduleEventPublisher>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var clock = _scope.ServiceProvider.GetRequiredService<IClock>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        var readService = new ScheduleReadService(_db, clock, calendar, null, null, null);
        _service = RecipeApi.Tests.Infrastructure.TestScheduleService.Create(_db, _publisherMock.Object, groceryRecomputeService, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _movement = new ScheduleMovementService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _assignment = new ScheduleAssignmentService(_db, _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleAssignmentService>>(), _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), readService);
        _voting = new ScheduleVotingService(_db, _publisherMock.Object, clock, calendar, readService);
        _groceryMutations = new GroceryMutationService(
            _db,
            _scope.ServiceProvider.GetRequiredService<ILogger<GroceryMutationService>>(),
            _publisherMock.Object,
            clock,
            calendar,
            _scope.ServiceProvider.GetRequiredService<GroceryCheckCoordinator>(),
            _scope.ServiceProvider.GetRequiredService<FoodVocabularyStore>(),
            _scope.ServiceProvider.GetRequiredService<RecoveryBoundary>(),
            _scope.ServiceProvider.GetRequiredService<GroceryPresentationService>());
        _discoveryService = new DiscoveryService(_db, _publisherMock.Object, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), RecipeApi.Tests.Infrastructure.TestAgentSuggestions.Create(_db, clock, _publisherMock.Object), new CalendarPromotionGuard(_db, clock, calendar));
        _client = _factory.CreateClient();
    }

    public async Task DisposeAsync()
    {
        _scope.Dispose();
        await _factory.DisposeAsync();
    }

    private static DateOnly GetWeekMonday(int weekOffset = 0)
    {
        var today = DateOnly.FromDateTime(new DateTime(2026, 10, 12, 1, 30, 0, DateTimeKind.Utc));
        return today.AddDays(-((int)today.DayOfWeek + 6) % 7).AddDays(weekOffset * 7);
    }

    private async Task<WeeklyPlan> ReloadWeeklyPlanAsync(DateOnly monday)
    {
        using var assertScope = _factory.Services.CreateScope();
        var assertDb = assertScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        return await assertDb.WeeklyPlans.AsNoTracking().SingleAsync(plan => plan.WeekStartDate == monday);
    }

    private static IReadOnlyList<GroceryLineItemDto> ReadGroceryItems(WeeklyPlan plan) =>
        JsonSerializer.Deserialize<List<GroceryLineItemDto>>(plan.GroceryItems ?? "[]") ?? [];


    private async Task<string> CheckPersistedRowAsync(DateOnly monday)
    {
        var plan = await ReloadWeeklyPlanAsync(monday);
        var row = Assert.Single(ReadGroceryItems(plan));
        await _groceryMutations.MutateGroceryItemAsync(0, new(Guid.Parse(row.RowId), monday, row.RowVersion, true, Guid.NewGuid()), reference: monday);
        return row.RowId;
    }
}
