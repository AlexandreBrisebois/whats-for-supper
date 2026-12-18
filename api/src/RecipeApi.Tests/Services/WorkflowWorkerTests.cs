using RecipeApi.Tests.Infrastructure;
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
using RecipeApi.Workflow.Exceptions;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;


public class WorkflowWorkerTests : WorkflowWorkerTestBase
{
    [Fact]
    public async Task Worker_PicksUpPendingTasks_WhenScheduled()
    {
        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "test",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.WorkflowInstances.Add(instance);

        var taskId = Guid.NewGuid();
        var task = new WorkflowTask
        {
            TaskId = taskId,
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(_db);

        using var initScope = _serviceProvider.CreateScope();
        var initDb = initScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var initTasks = await initDb.WorkflowTasks.Take(0).ToListAsync();

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope = _serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var updatedTask = await queryDb.WorkflowTasks.FirstOrDefaultAsync(t => t.TaskId == taskId);
        Assert.NotNull(updatedTask);
        Assert.Equal(TaskStatus.Completed, updatedTask.Status);
        Assert.Single(_executedProcessorNames);
        Assert.Equal("ExtractRecipe", _executedProcessorNames[0]);
    }

    [Fact]
    public async Task Worker_SkipsLockedTasks_HighConcurrency()
    {
        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        _db.WorkflowInstances.Add(instance);

        var taskIds = new List<Guid>();
        for (int i = 0; i < 5; i++)
        {
            var task = new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = instance.Id,
                TaskName = $"extract_{i}",
                ProcessorName = "ExtractRecipe",
                Status = TaskStatus.Pending,
                ScheduledAt = _clock.UtcNow.AddSeconds(-1),
                Instance = instance,
                CreatedAt = _clock.UtcNow,
                UpdatedAt = _clock.UtcNow
            };
            _db.WorkflowTasks.Add(task);
            taskIds.Add(task.TaskId);
        }
        await AcceptLaunchAsync(_db);

        var allExecuted = ExpectExecutionsAsync(5);
        var loggerFactory = _serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = _serviceProvider.GetRequiredService<IServiceScopeFactory>();
        using var worker2 = new WorkflowWorker(
            _clock,
            scopeFactory,
            loggerFactory.CreateLogger<WorkflowWorker>(),
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions
            {
                RetryScheduleMinutes = [1, 5, 20, 60, 300],
                MaxRetries = 10,
                QuietWindowStartHour = 1,
                QuietWindowEndHour = 5
            }));

        try
        {
            await _worker.StartAsync(CancellationToken.None);
            await worker2.StartAsync(CancellationToken.None);

            await allExecuted.WaitAsync(TimeSpan.FromSeconds(30));
            var deadline = DateTime.UtcNow.AddSeconds(20);
            while (DateTime.UtcNow < deadline && await _db.WorkflowTasks.CountAsync(t => t.Status == TaskStatus.Completed) < 5)
                await Task.Yield();
        }
        finally
        {
            await _worker.StopAsync(CancellationToken.None);
            await worker2.StopAsync(CancellationToken.None);
        }

        var processedTasks = await _db.WorkflowTasks
            .Where(t => t.Status == TaskStatus.Completed)
            .ToListAsync();

        var uniqueIds = processedTasks.Select(t => t.TaskId).Distinct().Count();
        Assert.Equal(5, processedTasks.Count);
        Assert.Equal(5, uniqueIds);
        Assert.Equal(5, _executedProcessorNames.Count);
    }

    [Fact]
    public async Task Worker_RespectsSemaphoreThrottle_OneConcurrentExtractRecipe()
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

        var dbName = $"ThrottleTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseTestDatabase(dbName));

        var tracker = new ConcurrencyTrackingProcessor("ExtractRecipe", expectedExecutions: 3);
        services.AddSingleton<IWorkflowProcessor>(tracker);
        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(
            _clock,
            scopeFactory,
            loggerFactory.CreateLogger<WorkflowWorker>(),
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions
            {
                RetryScheduleMinutes = [1],
                MaxRetries = 10,
                QuietWindowStartHour = 1,
                QuietWindowEndHour = 5
            }));

        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        db.WorkflowInstances.Add(instance);

        for (int i = 0; i < 3; i++)
        {
            var task = new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = instance.Id,
                TaskName = $"extract_{i}",
                ProcessorName = "ExtractRecipe",
                Status = TaskStatus.Pending,
                ScheduledAt = _clock.UtcNow.AddSeconds(-1),
                Instance = instance,
                CreatedAt = _clock.UtcNow,
                UpdatedAt = _clock.UtcNow
            };
            db.WorkflowTasks.Add(task);
        }
        await AcceptLaunchAsync(db);

        using var cts = new CancellationTokenSource();
        var workerTask = testWorker.StartAsync(cts.Token);
        await tracker.AllCompleted.WaitAsync(TimeSpan.FromSeconds(15));
        var deadline = DateTime.UtcNow.AddSeconds(10);
        while (DateTime.UtcNow < deadline)
        {
            using var pollScope = serviceProvider.CreateScope();
            var pollDb = pollScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            if (await pollDb.WorkflowTasks.CountAsync(t => t.ProcessorName == "ExtractRecipe" && t.Status == TaskStatus.Completed) == 3)
                break;
            await Task.Yield();
        }
        cts.Cancel();

        try { await workerTask; } catch (OperationCanceledException) { }
        await testWorker.StopAsync(CancellationToken.None);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var completedCount = await queryDb.WorkflowTasks
            .Where(t => t.ProcessorName == "ExtractRecipe" && t.Status == TaskStatus.Completed)
            .CountAsync();

        Assert.Equal(1, tracker.MaxConcurrent);
        Assert.Equal(3, tracker.TotalExecutions);
        Assert.Equal(3, completedCount);
    }

    [Fact]
    public async Task Worker_IgnoresUnscheduledTasks()
    {
        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        _db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "future_task",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = _clock.UtcNow.AddSeconds(10),
            Instance = instance
        };
        _db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(_db);

        await InitializeWorkerThrottlesAsync(_worker);
        var processed = await _worker.ProcessPendingTasksAsync(_cts.Token);
        Assert.Equal(0, processed);

        var updatedTask = await _db.WorkflowTasks.FirstAsync();
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Empty(_executedProcessorNames);
    }

    [Fact]
    public async Task Worker_TransientError_RetriesWithConfiguredSchedule()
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

        var transientTestDbName = $"TransientErrorTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseTestDatabase(transientTestDbName));

        var transientEx = new TransientWorkflowException("Temporary network error");
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", transientEx));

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

        await InitializeWorkerThrottlesAsync(testWorker);

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "transient-test",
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

        await testWorker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope1 = serviceProvider.CreateScope();
        var queryDb1 = queryScope1.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var updatedTask = await queryDb1.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(1);
        Assert.True(Math.Abs((updatedTask.ScheduledAt.Value - expectedSchedule).TotalMinutes) < 0.1,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.1 min of {expectedSchedule}");

        var beforeSecondTry = _clock.UtcNow;
        updatedTask.ScheduledAt = now.AddSeconds(-1);
        await queryDb1.SaveChangesAsync();

        await testWorker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope2 = serviceProvider.CreateScope();
        var queryDb2 = queryScope2.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var secondRetry = await queryDb2.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, secondRetry.Status);
        Assert.Equal(2, secondRetry.RetryCount);
        Assert.NotNull(secondRetry.ScheduledAt);
        var expectedSchedule2 = beforeSecondTry.AddMinutes(5);
        Assert.True(Math.Abs((secondRetry.ScheduledAt.Value - expectedSchedule2).TotalMinutes) < 0.1,
            $"ScheduledAt {secondRetry.ScheduledAt} not within 0.1 min of {expectedSchedule2}");

    }

    [Fact]
    public async Task Worker_FatalError_PausesInstance()
    {
        var services = new ServiceCollection();

        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["WorkflowThrottle:ExtractRecipe"] = "1"
            })
            .Build();
        services.AddSingleton<IConfiguration>(config);

        var fatalTestDbName = $"FatalErrorTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseTestDatabase(fatalTestDbName));

        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", new DivideByZeroException("Calculation error")));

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

        await InitializeWorkerThrottlesAsync(testWorker);

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "fatal-test",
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
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        var taskId = task.TaskId;
        var instanceId = instance.Id;

        await testWorker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var failedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Failed, failedTask.Status);
        Assert.NotNull(failedTask.ErrorMessage);
        Assert.Contains("Calculation error", failedTask.ErrorMessage);
        Assert.NotNull(failedTask.StackTrace);

        var pausedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Paused, pausedInstance.Status);

    }

    [Fact]
    public async Task DependencyPromotion_SimplestCase()
    {
        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "simple",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.WorkflowInstances.Add(instance);

        var taskAId = Guid.NewGuid();
        var taskBId = Guid.NewGuid();

        var taskA = new WorkflowTask
        {
            TaskId = taskAId,
            InstanceId = instance.Id,
            TaskName = "A",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            DependsOn = [],
            ScheduledAt = now.AddSeconds(-10),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskB = new WorkflowTask
        {
            TaskId = taskBId,
            InstanceId = instance.Id,
            TaskName = "B",
            ProcessorName = "GenerateHero",
            Status = TaskStatus.Waiting,
            DependsOn = ["A"],
            ScheduledAt = now.AddSeconds(-10),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        _db.WorkflowTasks.Add(taskA);
        _db.WorkflowTasks.Add(taskB);
        await AcceptLaunchAsync(_db);

        var preTask = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskAId);
        Assert.NotNull(preTask);
        Assert.Equal(TaskStatus.Pending, preTask.Status);

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        Assert.Single(_executedProcessorNames);
        Assert.Contains("ExtractRecipe", _executedProcessorNames);

        _db.ChangeTracker.Clear();

        var resultA = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskAId);
        Assert.Equal(TaskStatus.Completed, resultA.Status);

        var resultB = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskBId);
        Assert.Equal(TaskStatus.Pending, resultB.Status);
    }

    [Fact]
    public async Task DependencyPromotion_LinearChain_A_B_C()
    {
        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "linear-chain",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.WorkflowInstances.Add(instance);

        var taskA = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "A",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            DependsOn = [],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskB = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "B",
            ProcessorName = "GenerateHero",
            Status = TaskStatus.Waiting,
            DependsOn = ["A"],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskC = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "C",
            ProcessorName = "SyncRecipe",
            Status = TaskStatus.Waiting,
            DependsOn = ["B"],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        _db.WorkflowTasks.AddRange(taskA, taskB, taskC);
        await AcceptLaunchAsync(_db);

        var savedTaskB = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskB.TaskId);
        Assert.Equal(TaskStatus.Waiting, savedTaskB.Status);
        Assert.Single(savedTaskB.DependsOn);
        Assert.Equal("A", savedTaskB.DependsOn[0]);

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        _db.ChangeTracker.Clear();

        Assert.NotEmpty(_executedProcessorNames);
        Assert.Contains("ExtractRecipe", _executedProcessorNames);

        var updatedA = await _db.WorkflowTasks.AsNoTracking().FirstAsync(t => t.TaskId == taskA.TaskId);
        Assert.Equal(TaskStatus.Completed, updatedA.Status);

        var updatedB = await _db.WorkflowTasks.AsNoTracking().FirstAsync(t => t.TaskId == taskB.TaskId);
        Assert.Equal(TaskStatus.Pending, updatedB.Status);
        Assert.Equal(TaskStatus.Completed, (await _db.WorkflowTasks.AsNoTracking().FirstAsync(t => t.TaskId == taskA.TaskId)).Status);

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        _db.ChangeTracker.Clear();

        var updatedC = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskC.TaskId);
        Assert.Equal(TaskStatus.Pending, updatedC.Status);

        var completedB = await _db.WorkflowTasks.FirstAsync(t => t.TaskId == taskB.TaskId);
        Assert.Equal(TaskStatus.Completed, completedB.Status);
    }

    [Fact]
    public async Task DependencyPromotion_DiamondDependencies()
    {
        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "diamond",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        _db.WorkflowInstances.Add(instance);

        var taskA = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "A",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            DependsOn = [],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskB = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "B",
            ProcessorName = "GenerateHero",
            Status = TaskStatus.Waiting,
            DependsOn = ["A"],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskC = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "C",
            ProcessorName = "SyncRecipe",
            Status = TaskStatus.Waiting,
            DependsOn = ["A"],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        var taskD = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "D",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Waiting,
            DependsOn = ["B", "C"],
            ScheduledAt = now.AddSeconds(-1),
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };

        _db.WorkflowTasks.AddRange(taskA, taskB, taskC, taskD);
        await AcceptLaunchAsync(_db);

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope1 = _serviceProvider.CreateScope();
        var queryDb1 = queryScope1.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var updatedB = await queryDb1.WorkflowTasks.FirstAsync(t => t.TaskId == taskB.TaskId);
        var updatedC = await queryDb1.WorkflowTasks.FirstAsync(t => t.TaskId == taskC.TaskId);
        var updatedD = await queryDb1.WorkflowTasks.FirstAsync(t => t.TaskId == taskD.TaskId);

        Assert.Equal(TaskStatus.Pending, updatedB.Status);
        Assert.Equal(TaskStatus.Pending, updatedC.Status);
        Assert.Equal(TaskStatus.Waiting, updatedD.Status);

        await _worker.ProcessPendingTasksAsync(_cts.Token);

        using var queryScope2 = _serviceProvider.CreateScope();
        var queryDb2 = queryScope2.ServiceProvider.GetRequiredService<RecipeDbContext>();
        updatedD = await queryDb2.WorkflowTasks.FirstAsync(t => t.TaskId == taskD.TaskId);
        Assert.Equal(TaskStatus.Pending, updatedD.Status);
    }

    [Fact]
    public async Task Worker_SlowSaturatedProcessor_DoesNotBlockOtherProcessors()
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
        var dbName = $"HeadOfLineTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts => opts.UseTestDatabase(dbName));

        var slowExtract = new BlockingProcessor("ExtractRecipe");
        var hero = new ConcurrencyTrackingProcessor("GenerateHero", expectedExecutions: 1);
        services.AddSingleton<IWorkflowProcessor>(slowExtract);
        services.AddSingleton<IWorkflowProcessor>(hero);
        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();
        await db.Database.EnsureCreatedAsync();

        using var testWorker = new WorkflowWorker(
            _clock,
            scopeFactory,
            loggerFactory.CreateLogger<WorkflowWorker>(),
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions { RetryScheduleMinutes = [1], MaxRetries = 10, QuietWindowStartHour = 1, QuietWindowEndHour = 5 }));

        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = "test", Status = WorkflowStatus.Processing };
        db.WorkflowInstances.Add(instance);
        for (var i = 0; i < 12; i++)
            db.WorkflowTasks.Add(NewPendingTask(instance, $"extract_{i}", "ExtractRecipe", _clock.UtcNow.AddSeconds(-60 + i)));
        db.WorkflowTasks.Add(NewPendingTask(instance, "hero", "GenerateHero", _clock.UtcNow.AddSeconds(-1)));
        await AcceptLaunchAsync(db);

        using var cts = new CancellationTokenSource();
        var workerTask = testWorker.StartAsync(cts.Token);
        try
        {
            await slowExtract.Entered.WaitAsync(TimeSpan.FromSeconds(10));
            await hero.AllCompleted.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.Equal(1, slowExtract.Started);
        }
        finally
        {
            slowExtract.Release();
            cts.Cancel();
            try { await workerTask; } catch (OperationCanceledException) { }
            await testWorker.StopAsync(CancellationToken.None);
        }
    }

    private WorkflowTask NewPendingTask(WorkflowInstance instance, string name, string processor, DateTimeOffset scheduledAt) => new()
    {
        TaskId = Guid.NewGuid(),
        InstanceId = instance.Id,
        TaskName = name,
        ProcessorName = processor,
        Status = TaskStatus.Pending,
        ScheduledAt = scheduledAt,
        Instance = instance,
        CreatedAt = _clock.UtcNow,
        UpdatedAt = _clock.UtcNow
    };

    private sealed class BlockingProcessor(string processorName) : IWorkflowProcessor
    {
        private readonly TaskCompletionSource _gate = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private readonly TaskCompletionSource _entered = new(TaskCreationOptions.RunContinuationsAsynchronously);
        private int _started;

        public string ProcessorName => processorName;
        public int Started => Volatile.Read(ref _started);
        public Task Entered => _entered.Task;

        public void Release() => _gate.TrySetResult();

        public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
        {
            Interlocked.Increment(ref _started);
            _entered.TrySetResult();
            await _gate.Task.WaitAsync(ct);
            return new { Message = $"Executed {processorName}" };
        }
    }

    private sealed class ConcurrencyTrackingProcessor(string processorName, int expectedExecutions) : IWorkflowProcessor
    {
        private int _activeCount;
        private int _maxConcurrent;
        private int _totalExecutions;
        private int _completedExecutions;
        private readonly TaskCompletionSource<bool> _allCompleted = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public string ProcessorName => processorName;
        public int MaxConcurrent => Volatile.Read(ref _maxConcurrent);
        public int TotalExecutions => Volatile.Read(ref _totalExecutions);
        public Task AllCompleted => _allCompleted.Task;

        public async Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct)
        {
            var current = Interlocked.Increment(ref _activeCount);
            Interlocked.Increment(ref _totalExecutions);
            int observedMax;
            do
            {
                observedMax = Volatile.Read(ref _maxConcurrent);
                if (current <= observedMax) break;
            } while (Interlocked.CompareExchange(ref _maxConcurrent, current, observedMax) != observedMax);

            try
            {
                await Task.Yield();
                return new { Message = $"Executed {processorName}" };
            }
            finally
            {
                Interlocked.Decrement(ref _activeCount);
                if (Interlocked.Increment(ref _completedExecutions) >= expectedExecutions)
                    _allCompleted.TrySetResult(true);
            }
        }
    }
}
