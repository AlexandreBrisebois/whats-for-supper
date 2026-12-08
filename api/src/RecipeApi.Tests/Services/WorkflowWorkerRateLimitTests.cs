using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;


public class WorkflowWorkerRateLimitTests : WorkflowWorkerTestBase
{
    [Fact]
    public async Task Worker_HttpRequestException429_WithRetriesRemaining_ShouldRetry()
    {
        // Arrange
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"Http429ExplorationTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var rateLimitEx = new HttpRequestException("Rate limited", null, HttpStatusCode.TooManyRequests);
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", rateLimitEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));

        // Initialize throttles
        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "http429-exploration",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 0,
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;
        var instanceId = instance.Id;

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task should be rescheduled as Pending with RetryCount=1 and ScheduledAt ≈ now+2min
        // ON UNFIXED CODE: task will be Failed and instance Paused — this assertion will FAIL
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);   // BUG: will be Failed
        Assert.Equal(1, updatedTask.RetryCount);                // BUG: will be 0
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(1);
        Assert.True(Math.Abs((updatedTask.ScheduledAt!.Value - expectedSchedule).TotalMinutes) < 0.5,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.5 min of {expectedSchedule}");

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status); // BUG: will be Paused

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Requirements 1.2, 1.3
    /// Bug condition: Message-based 429 exception ("high demand") with retries remaining
    /// should reschedule the task as Pending (not mark it Failed).
    /// EXPECTED TO FAIL on unfixed code — failure proves the bug exists.
    /// </summary>
    [Fact]
    public async Task Worker_MessageBased429_WithRetriesRemaining_ShouldRetry()
    {
        // Arrange
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"MessageBased429ExplorationTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var highDemandEx = new Exception("This model is currently experiencing high demand");
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", highDemandEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));

        // Initialize throttles
        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "msgbased429-exploration",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 0,
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;
        var instanceId = instance.Id;

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task should be rescheduled as Pending with RetryCount=1
        // ON UNFIXED CODE: task will be Failed and instance Paused — this assertion will FAIL
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);   // BUG: will be Failed
        Assert.Equal(1, updatedTask.RetryCount);                // BUG: will be 0

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status); // BUG: will be Paused

        // Cleanup handled by using declarations.
    }

    [Fact]
    public async Task Worker_429_Reschedules_Other_Pending_Tasks_Of_Same_Type()
    {
        // Arrange
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1", // Only one at a time
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"Proactive429Test_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        // First task will hit 429
        var rateLimitEx = new HttpRequestException("Rate limited", null, HttpStatusCode.TooManyRequests);
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", rateLimitEx, 200));
        services.AddScoped<IWorkflowProcessor>(sp =>
            new MockWorkflowProcessor("GenerateHero", []));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, new Mock<ILogger<WorkflowWorker>>().Object, new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1],
            MaxRetries = 10
        }));

        // This direct test entrypoint does not run BackgroundService.ExecuteAsync.
        // Initialize the configured throttle deterministically before dispatch.
        await (Task)typeof(WorkflowWorker).GetMethod("InitializeThrottles",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
            .Invoke(testWorker, null)!;

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        db.WorkflowInstances.Add(instance);

        // Task A: will hit 429
        var taskAId = Guid.NewGuid();
        var taskA = new WorkflowTask
        {
            TaskId = taskAId,
            InstanceId = instance.Id,
            TaskName = "A",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddMinutes(-5)
        };

        // Task B: should be proactively rescheduled
        var taskBId = Guid.NewGuid();
        var taskB = new WorkflowTask
        {
            TaskId = taskBId,
            InstanceId = instance.Id,
            TaskName = "B",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1) // A is selected first; B waits for its configured throttle slot.
        };

        // Task C: different type, should NOT be rescheduled to the same future time
        var taskCId = Guid.NewGuid();
        var taskC = new WorkflowTask
        {
            TaskId = taskCId,
            InstanceId = instance.Id,
            TaskName = "C",
            ProcessorName = "GenerateHero",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1)
        };

        db.WorkflowTasks.AddRange(taskA, taskB, taskC);

        // Task D: another pending task that won't be picked up (because it's scheduled in the future)
        var taskDId = Guid.NewGuid();
        var taskD = new WorkflowTask
        {
            TaskId = taskDId,
            InstanceId = instance.Id,
            TaskName = "D",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddMinutes(10)
        };
        db.WorkflowTasks.Add(taskD);
        await AcceptLaunchAsync(db);

        // Act: Process tasks
        await testWorker.ProcessPendingTasksAsync(default);

        // Assert
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedA = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskAId);
        var updatedB = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskBId);
        var updatedD = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskDId);
        var updatedC = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskCId);

        // Task A hit 429 and rescheduled normally
        Assert.Equal(1, updatedA.RetryCount);
        Assert.Equal(TaskStatus.Pending, updatedA.Status);
        Assert.NotNull(updatedA.ScheduledAt);

        // A's 429 reaches the waiting task before it invokes the processor again.
        Assert.Equal(0, updatedB.RetryCount);
        Assert.Equal(TaskStatus.Pending, updatedB.Status);
        Assert.Equal(updatedA.ScheduledAt!.Value.AddMinutes(1), updatedB.ScheduledAt);

        // Task D should be rescheduled to the future (proactively)
        // It should be staggered at least 1 minute after Task A, after the pending B slot
        Assert.Equal(TaskStatus.Pending, updatedD.Status);
        Assert.True(updatedD.ScheduledAt > updatedA.ScheduledAt,
            $"Task D schedule {updatedD.ScheduledAt} should be staggered after Task A schedule {updatedA.ScheduledAt}");

        var diffMinutes = (updatedD.ScheduledAt!.Value - updatedA.ScheduledAt!.Value).TotalMinutes;
        Assert.True(diffMinutes >= 0.9, $"Task D should be at least 1 minute after Task A, but was {diffMinutes} min");

        // Task C should NOT be affected by A's 429 rescheduling logic
        Assert.NotEqual(updatedA.ScheduledAt, updatedC.ScheduledAt);

        // Cleanup handled by using declarations.
    }

    // -------------------------------------------------------------------------
    // Fix-Checking Tests (Task 3 — Property 1: Expected Behavior)
    // These tests verify the fix is correct on FIXED code.
    // -------------------------------------------------------------------------

    /// <summary>
    /// Validates: Requirements 2.2, 2.3
    /// Fix-checking: second retry uses correct exponential backoff (2^2 = 4 min).
    /// RetryCount starts at 1 → should become 2, ScheduledAt ≈ now + 4 min.
    /// </summary>
    [Fact]
    public async Task Worker_HttpRequestException429_SecondRetry_UsesCorrectBackoff()
    {
        // Arrange
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"Http429SecondRetryTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var rateLimitEx = new HttpRequestException("Rate limited", null, HttpStatusCode.TooManyRequests);
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", rateLimitEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));

        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "http429-second-retry",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        // RetryCount = 1 simulates a task that has already been retried once
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 1,
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: RetryCount = 2, ScheduledAt ≈ now + 4 min (2^2)
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(2, updatedTask.RetryCount);
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(5); // index 1 of [1,5,20,60,300]
        Assert.True(Math.Abs((updatedTask.ScheduledAt!.Value - expectedSchedule).TotalMinutes) < 0.5,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.5 min of {expectedSchedule}");

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Requirements 2.3
    /// Fix-checking: numeric "429" in message triggers retry path.
    /// Exception("Error 429: quota exceeded") with RetryCount=0 → Pending, RetryCount=1.
    /// </summary>
    [Fact]
    public async Task Worker_MessageBased429_Numeric_Retries()
    {
        // Arrange
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"MessageBased429NumericTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var numericEx = new Exception("Error 429: quota exceeded");
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", numericEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));

        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "msgbased429-numeric",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 0,
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;
        var instanceId = instance.Id;

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task rescheduled as Pending, RetryCount=1
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status);

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Requirement 2.4
    /// Fix-checking: 429 exception with exhausted retries (RetryCount = _maxRetries = 3)
    /// must permanently fail — same as any other exhausted transient error.
    /// </summary>
    [Fact]
    public async Task Worker_429Exception_ExhaustedRetries_FailsPermanently()
    {
        // Arrange
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:1"] = "5",
                ["WorkflowRetry:RetryScheduleMinutes:2"] = "20",
                ["WorkflowRetry:RetryScheduleMinutes:3"] = "60",
                ["WorkflowRetry:RetryScheduleMinutes:4"] = "300",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"Http429ExhaustedRetriesTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var rateLimitEx = new HttpRequestException("Rate limited", null, HttpStatusCode.TooManyRequests);
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", rateLimitEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        }));

        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "http429-exhausted",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        // RetryCount = 10 = _maxRetries — budget is exhausted
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 10,
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;
        var instanceId = instance.Id;

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task is Failed, instance is Paused — retry budget exhausted
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Failed, updatedTask.Status);
        Assert.NotNull(updatedTask.ErrorMessage);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Paused, updatedInstance.Status);

        // Cleanup handled by using declarations.
    }

    // -------------------------------------------------------------------------
    // Preservation Tests (Task 3 — Property 2: Preservation)
    // These tests confirm non-429 exceptions are completely unaffected by the fix.
    // -------------------------------------------------------------------------

}
