using RecipeApi.Tests.Infrastructure;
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
            opts.UseTestDatabase(dbName));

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

        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(1);
        Assert.True(Math.Abs((updatedTask.ScheduledAt!.Value - expectedSchedule).TotalMinutes) < 0.5,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.5 min of {expectedSchedule}");

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status);

    }

    [Fact]
    public async Task Worker_MessageBased429_WithRetriesRemaining_ShouldRetry()
    {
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
            opts.UseTestDatabase(dbName));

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

        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status);

    }

    [Fact]
    public async Task Worker_429_Reschedules_Other_Pending_Tasks_Of_Same_Type()
    {
        var services = new ServiceCollection();
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1",
                ["WorkflowRetry:RetryScheduleMinutes:0"] = "1",
                ["WorkflowRetry:MaxRetries"] = "10"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var dbName = $"Proactive429Test_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseTestDatabase(dbName));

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

        await (Task)typeof(WorkflowWorker).GetMethod("InitializeThrottles",
            System.Reflection.BindingFlags.Instance | System.Reflection.BindingFlags.NonPublic)!
            .Invoke(testWorker, null)!;

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        db.WorkflowInstances.Add(instance);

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

        var taskBId = Guid.NewGuid();
        var taskB = new WorkflowTask
        {
            TaskId = taskBId,
            InstanceId = instance.Id,
            TaskName = "B",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1)
        };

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

        await testWorker.ProcessPendingTasksAsync(default);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedA = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskAId);
        var updatedB = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskBId);
        var updatedD = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskDId);
        var updatedC = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskCId);

        Assert.Equal(1, updatedA.RetryCount);
        Assert.Equal(TaskStatus.Pending, updatedA.Status);
        Assert.NotNull(updatedA.ScheduledAt);

        Assert.Equal(0, updatedB.RetryCount);
        Assert.Equal(TaskStatus.Pending, updatedB.Status);
        Assert.Equal(updatedA.ScheduledAt!.Value.AddMinutes(1), updatedB.ScheduledAt);

        Assert.Equal(TaskStatus.Pending, updatedD.Status);
        Assert.True(updatedD.ScheduledAt > updatedA.ScheduledAt,
            $"Task D schedule {updatedD.ScheduledAt} should be staggered after Task A schedule {updatedA.ScheduledAt}");

        var diffMinutes = (updatedD.ScheduledAt!.Value - updatedA.ScheduledAt!.Value).TotalMinutes;
        Assert.True(diffMinutes >= 0.9, $"Task D should be at least 1 minute after Task A, but was {diffMinutes} min");

        Assert.NotEqual(updatedA.ScheduledAt, updatedC.ScheduledAt);

    }


    [Fact]
    public async Task Worker_HttpRequestException429_SecondRetry_UsesCorrectBackoff()
    {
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
            opts.UseTestDatabase(dbName));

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

        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(2, updatedTask.RetryCount);
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(5);
        Assert.True(Math.Abs((updatedTask.ScheduledAt!.Value - expectedSchedule).TotalMinutes) < 0.5,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.5 min of {expectedSchedule}");

    }

    [Fact]
    public async Task Worker_MessageBased429_Numeric_Retries()
    {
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
            opts.UseTestDatabase(dbName));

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

        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Processing, updatedInstance.Status);

    }

    [Fact]
    public async Task Worker_429Exception_ExhaustedRetries_FailsPermanently()
    {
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
            opts.UseTestDatabase(dbName));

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

        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Failed, updatedTask.Status);
        Assert.NotNull(updatedTask.ErrorMessage);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Paused, updatedInstance.Status);

    }
}
