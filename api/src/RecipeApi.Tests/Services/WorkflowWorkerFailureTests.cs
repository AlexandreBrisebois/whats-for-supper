using System.Net;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Ai;
using RecipeApi.Workflow;
using RecipeApi.Workflow.Exceptions;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;


public class WorkflowWorkerFailureTests : WorkflowWorkerTestBase
{
    [Fact]
    public async Task Worker_ArgumentException_StillFails()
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

        var dbName = $"ArgumentExceptionPreservationTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        // Message deliberately contains no "429" or "high demand" text
        var argEx = new ArgumentException("bad input");
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", argEx));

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
            WorkflowId = "argex-preservation",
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

        // Assert: task is Failed immediately, instance is Paused — no retry
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Failed, updatedTask.Status);
        Assert.Equal(0, updatedTask.RetryCount); // RetryCount must NOT be incremented
        Assert.NotNull(updatedTask.ErrorMessage);
        Assert.Contains("bad input", updatedTask.ErrorMessage);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Paused, updatedInstance.Status);

        // Cleanup handled by using declarations.
    }
    /// <summary>
    /// Fatal import failures publish recipe_failed and remain retryable in Settings.
    /// An independent indexing failure retains its failed state without reporting
    /// that the recipe import failed or changing its import report.
    /// </summary>
    [Theory]
    [InlineData("recipe-import", "ExtractRecipe", "extract_recipe", true, true, false)]
    [InlineData("url-import", "ExtractRecipe", "extract_recipe", true, true, false)]
    [InlineData("index-recipe-search", "IndexRecipeSearch", "index_job", false, true, false)]
    [InlineData("url-import", "ExtractRecipe", "extract_recipe", true, false, true)]
    [InlineData("url-import", "GenerateHero", "generate_hero", true, false, false)]
    [InlineData("url-import", "ExtractRecipe", "extract_recipe", true, false, false)]
    public async Task WorkflowFatalFailure_IndexingDoesNotReportAnImportFailure(
        string workflowId, string processorName, string taskName, bool importFailed, bool existingReport, bool contentReview)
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

        var dbName = $"FatalPublishesRecipeFailedTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));
        services.AddScoped<RecipeImportReportService>();
        services.AddSingleton<IClock>(_clock);

        // Fatal exception — not transient, not 429 — exhausts retries immediately
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor(processorName, contentReview ? new RecipeContentReviewException("AI pipeline exploded", ["steps"]) : new InvalidOperationException("AI pipeline exploded")));

        // Capture published events via a mock publisher
        var publishedEvents = new List<(Guid RecipeId, string ErrorMessage, string FailedStep, object? PartialData)>();
        var mockPublisher = new CapturingEventPublisher(publishedEvents);
        services.AddScoped<IScheduleEventPublisher>(_ => mockPublisher);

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
        var recipeId = Guid.NewGuid();

        // Seed a Recipe row so partialData can be populated
        var recipe = new Recipe
        {
            Id = recipeId,
            Name = "Spaghetti Bolognese",
            ImageCount = 0,
            Ingredients = contentReview ? "[\"Salt\"]" : null,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.Recipes.Add(recipe);
        // Instance with Parameters containing the recipeId (matches production TriggerAsync pattern)
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = workflowId,
            Status = WorkflowStatus.Processing,
            Parameters = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
            {
                ["recipeId"] = recipeId.ToString()
            }),
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        if (existingReport) db.RecipeImportReports.Add(new RecipeImportReport
        {
            RecipeId = recipeId,
            Reasons = ["ingredients"],
            Note = "Original private feedback",
            Status = RecipeImportReportStatus.Reimporting,
            LastWorkflowInstanceId = instance.Id,
            LastAttemptAt = now
        });

        // Task with RetryCount already at max — next failure is fatal
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = taskName,
            ProcessorName = processorName,
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 10, // = _maxRetries — budget exhausted
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: instance is Paused (fatal path in ProcessTaskAsync sets Paused)
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var failedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instance.Id);
        Assert.Equal(WorkflowStatus.Paused, failedInstance.Status);
        var failedTask = await queryDb.WorkflowTasks.SingleAsync(t => t.TaskId == task.TaskId);
        Assert.Equal(TaskStatus.Failed, failedTask.Status);
        Assert.Contains("AI pipeline exploded", failedTask.ErrorMessage);

        var failures = await new CaptureFailureService(queryDb, _clock, Mock.Of<IWorkflowOrchestrator>()).GetActiveFailuresAsync();
        var report = await queryDb.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == recipeId);
        if (!existingReport)
        {
            if (contentReview)
            {
                Assert.NotNull(report);
                Assert.Equal(RecipeImportReportStatus.ReadyToReview, report.Status);
                Assert.Equal(["steps"], report.Reasons);
                Assert.Contains("cooking steps", report.Note);
                Assert.Null(report.RepairIntentId);
            }
            else Assert.Null(report);
            Assert.Single(failures);
            Assert.Single(publishedEvents);
            return;
        }
        Assert.NotNull(report);
        Assert.Equal("Original private feedback", report.Note);
        if (!importFailed)
        {
            Assert.Empty(publishedEvents);
            Assert.Empty(failures);
            Assert.Equal(RecipeImportReportStatus.Reimporting, report.Status);
            Assert.Null(report.LastError);
            return;
        }
        Assert.Single(failures);

        // Assert: recipe_failed SSE event was published
        Assert.Single(publishedEvents);
        var evt = publishedEvents[0];
        Assert.Equal(recipeId, evt.RecipeId);
        Assert.Contains("AI pipeline exploded", evt.ErrorMessage);
        Assert.Equal(taskName, evt.FailedStep);
        Assert.NotNull(evt.PartialData);

        Assert.Equal(RecipeImportReportStatus.ReimportFailed, report.Status);
        Assert.Contains(taskName, report.LastError);
        Assert.Contains("AI pipeline exploded", report.LastError);

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Task 25 — WorkflowTransientFailure_DoesNotPublishRecipeFailedEvent
    /// When a task fails transiently (retries remaining), the worker MUST NOT publish
    /// a recipe_failed SSE event. The event is only for fatal instance-level failure.
    /// </summary>
    [Fact]
    public async Task WorkflowTransientFailure_DoesNotPublishRecipeFailedEvent()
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

        var dbName = $"TransientNoPublishTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        // Transient exception — retries remaining (RetryCount=0 < MaxRetries=3)
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe",
                new TransientWorkflowException("Temporary network blip")));

        // Capture published events — should remain empty
        var publishedEvents = new List<(Guid RecipeId, string ErrorMessage, string FailedStep, object? PartialData)>();
        var mockPublisher = new CapturingEventPublisher(publishedEvents);
        services.AddScoped<IScheduleEventPublisher>(_ => mockPublisher);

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
        var recipeId = Guid.NewGuid();

        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-import",
            Status = WorkflowStatus.Processing,
            Parameters = System.Text.Json.JsonSerializer.Serialize(new Dictionary<string, string>
            {
                ["recipeId"] = recipeId.ToString()
            }),
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "ExtractRecipe",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 0, // retries remaining — transient path
            Instance = instance,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowTasks.Add(task);
        await AcceptLaunchAsync(db);

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task rescheduled as Pending (transient retry path)
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var rescheduledTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == task.TaskId);
        Assert.Equal(TaskStatus.Pending, rescheduledTask.Status);
        Assert.Equal(1, rescheduledTask.RetryCount);

        // Assert: NO recipe_failed SSE event published
        Assert.Empty(publishedEvents);

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Requirements 2.4
    /// Confirms the unified catch block handles both failure types identically:
    /// an HttpRequestException with status TooManyRequests and RetryCount=0
    /// should produce the same ScheduledAt as a TransientWorkflowException at the same retry index.
    /// </summary>
    [Fact]
    public async Task Worker_429Error_RetriesWithSameScheduleAsTransient()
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

        var dbName = $"429SameScheduleAsTransientTest_{Guid.NewGuid():N}";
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

        var retryOpts = Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        });
        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), retryOpts);

        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "429-same-schedule",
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

        // Act
        using var cts = new CancellationTokenSource();
        await testWorker.ProcessPendingTasksAsync(cts.Token);

        // Assert: task is Pending, RetryCount=1, ScheduledAt ≈ now + 1 min (index 0 of schedule)
        // Same as the transient path — confirms unified catch block
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Pending, updatedTask.Status);
        Assert.Equal(1, updatedTask.RetryCount);
        Assert.NotNull(updatedTask.ScheduledAt);
        var expectedSchedule = now.AddMinutes(1); // index 0 of [1,5,20,60,300]
        Assert.True(Math.Abs((updatedTask.ScheduledAt!.Value - expectedSchedule).TotalMinutes) < 0.5,
            $"ScheduledAt {updatedTask.ScheduledAt} not within 0.5 min of {expectedSchedule}");

        // Cleanup handled by using declarations.
    }

    /// <summary>
    /// Validates: Requirements 2.3
    /// When RetryCount is already at MaxRetries, the next failure must permanently fail
    /// the task (status=Failed) and pause the workflow instance (status=Paused).
    /// </summary>
    [Fact]
    public async Task Worker_ExhaustedRetries_MarksTaskFailed()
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

        var dbName = $"ExhaustedRetriesTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts =>
            opts.UseInMemoryDatabase(dbName));

        var transientEx = new TransientWorkflowException("Persistent failure");
        services.AddScoped<IWorkflowProcessor>(sp =>
            new ThrowingWorkflowProcessor("ExtractRecipe", transientEx));

        services.AddLogging(opts => opts.SetMinimumLevel(LogLevel.Debug));

        await using var serviceProvider = services.BuildServiceProvider();
        await using var db = serviceProvider.GetRequiredService<RecipeDbContext>();
        var loggerFactory = serviceProvider.GetRequiredService<ILoggerFactory>();
        var scopeFactory = serviceProvider.GetRequiredService<IServiceScopeFactory>();

        await db.Database.EnsureCreatedAsync();

        var retryOpts = Options.Create(new WorkflowRetryOptions
        {
            RetryScheduleMinutes = [1, 5, 20, 60, 300],
            MaxRetries = 10,
            QuietWindowStartHour = 1,
            QuietWindowEndHour = 5
        });
        using var testWorker = new WorkflowWorker(_clock, scopeFactory, loggerFactory.CreateLogger<WorkflowWorker>(), new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object), retryOpts);

        using var initCts = new CancellationTokenSource();
        var initTask = testWorker.StartAsync(initCts.Token);
        await Task.Delay(200);
        initCts.Cancel();
        try { await initTask; } catch (OperationCanceledException) { }

        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "exhausted-retries",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);

        // RetryCount = MaxRetries = 10 — budget is exhausted
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract",
            ProcessorName = "ExtractRecipe",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddSeconds(-1),
            RetryCount = 10, // = MaxRetries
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

        // Assert: task is Failed, instance is Paused
        using var queryScope = serviceProvider.CreateScope();
        var queryDb = queryScope.ServiceProvider.GetRequiredService<RecipeDbContext>();

        var updatedTask = await queryDb.WorkflowTasks.FirstAsync(t => t.TaskId == taskId);
        Assert.Equal(TaskStatus.Failed, updatedTask.Status);
        Assert.NotNull(updatedTask.ErrorMessage);
        Assert.Contains("Persistent failure", updatedTask.ErrorMessage);

        var updatedInstance = await queryDb.WorkflowInstances.FirstAsync(i => i.Id == instanceId);
        Assert.Equal(WorkflowStatus.Paused, updatedInstance.Status);

        // Cleanup handled by using declarations.
    }

    [Fact]
    public async Task ProcessPendingTasks_AdmitsDuePendingTask_WhenRecipePublicationCaptureIsNull()
    {
        var executed = new List<string>();
        var services = new ServiceCollection();
        var dbName = $"UncapturedTaskTest_{Guid.NewGuid():N}";
        services.AddDbContext<RecipeDbContext>(opts => opts.UseInMemoryDatabase(dbName));
        services.AddSingleton<IConfiguration>(new ConfigurationBuilder().Build());
        services.AddScoped<IWorkflowProcessor>(_ => new MockWorkflowProcessor("MockNoCapture", executed));
        services.AddLogging();

        using var sp = services.BuildServiceProvider();
        var db = sp.GetRequiredService<RecipeDbContext>();
        var now = _clock.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "legacy-v0140-workflow",
            Status = WorkflowStatus.Pending,
            RecipePublicationCapture = null,
            CreatedAt = now,
            UpdatedAt = now
        };
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "step1",
            ProcessorName = "MockNoCapture",
            Status = TaskStatus.Pending,
            ScheduledAt = now.AddMinutes(-1),
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        using var worker = new WorkflowWorker(
            _clock,
            sp.GetRequiredService<IServiceScopeFactory>(),
            new Mock<ILogger<WorkflowWorker>>().Object,
            new AiExceptionHandler(_clock, new Mock<ILogger<AiExceptionHandler>>().Object),
            Options.Create(new WorkflowRetryOptions { RetryScheduleMinutes = [1], MaxRetries = 3 }));

        var count = await worker.ProcessPendingTasksAsync(CancellationToken.None);

        Assert.Equal(1, count);
        Assert.Single(executed);
        using var verifyScope = sp.CreateScope();
        var verifyDb = verifyScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var completed = await verifyDb.WorkflowTasks.SingleAsync(x => x.TaskId == task.TaskId);
        Assert.Equal(TaskStatus.Completed, completed.Status);
    }
}
