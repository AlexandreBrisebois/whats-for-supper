using RecipeApi.Data;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Xunit;
using Moq;
using RecipeApi.Infrastructure;

namespace RecipeApi.Tests.Services;


public abstract class ScheduleServiceTestBase : IAsyncLifetime, IDisposable
{
    protected TestWebApplicationFactory _factory = null!;
    protected IServiceScope _scope = null!;
    protected RecipeDbContext _db = null!;
    protected RecipeApi.Tests.Infrastructure.TestScheduleServices _service = null!;
    protected ScheduleMovementService _movement = null!;
    protected ScheduleAssignmentService _assignment = null!;
    protected ScheduleVotingService _voting = null!;
    protected Mock<IScheduleEventPublisher> _publisherMock = null!;
    protected bool _disposed;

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
    }

    public async Task DisposeAsync()
    {
        if (_disposed) return;
        _disposed = true;
        _scope?.Dispose();
        if (_factory is not null) await _factory.DisposeAsync();
    }

    public void Dispose()
    {
        Dispose(true);
        GC.SuppressFinalize(this);
    }

    protected virtual void Dispose(bool disposing)
    {
        if (_disposed) return;
        _disposed = true;
        if (disposing)
        {
            _scope?.Dispose();
            _db?.Dispose();
        }
    }


    protected RecipeApi.Tests.Infrastructure.TestScheduleServices CreateService(IClock clock)
    {
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return RecipeApi.Tests.Infrastructure.TestScheduleService.Create(_db, _publisherMock.Object, groceryRecomputeService, clock, calendar, RecipeApi.Tests.Infrastructure.TestHistoricalInterest.Create(_db, clock, calendar), new SupperProjectionInvalidation(_db, clock, calendar), new ScheduleReadService(_db, clock, calendar, null, null, null));
    }

    protected ScheduleAssignmentService CreateAssignmentService(IClock clock)
    {
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleAssignmentService>>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return new ScheduleAssignmentService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), new ScheduleReadService(_db, clock, calendar, null, null, null));
    }

    protected ScheduleMovementService CreateMovementService(IClock clock)
    {
        var logger = _scope.ServiceProvider.GetRequiredService<ILogger<ScheduleMovementService>>();
        var groceryRecomputeService = _scope.ServiceProvider.GetRequiredService<GroceryRecomputeService>();
        var calendar = new DeploymentCalendar(new Microsoft.Extensions.Configuration.ConfigurationBuilder().Build());
        return new ScheduleMovementService(_db, logger, _publisherMock.Object, groceryRecomputeService, clock, calendar, new SupperProjectionInvalidation(_db, clock, calendar), new ScheduleReadService(_db, clock, calendar, null, null, null));
    }

    protected sealed class FixedClock(DateTimeOffset now) : IClock
    {
        public DateTimeOffset UtcNow => now;
    }
}
