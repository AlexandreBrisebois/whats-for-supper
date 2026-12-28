using System.Collections.Concurrent;
using Microsoft.Extensions.AI;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Services.Ai;
using RecipeApi.Tests.Infrastructure;
using RecipeApi.Workflow;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services.Ai;

public class StructuredLoggingSlice2Tests
{
    [Fact]
    public async Task SynthesizeRecipeProcessor_OmitsDescriptionAtInformation_AndEmitsAtDebug()
    {
        const string secretDescription = "Grandma secret spiced lentil stew with preserved lemon";
        var recipeId = Guid.NewGuid();
        var infoLogger = new ScopedRecordingLogger<SynthesizeRecipeProcessor>(LogLevel.Information);
        var debugLogger = new ScopedRecordingLogger<SynthesizeRecipeProcessor>(LogLevel.Debug);

        await RunSynthesisAsync(recipeId, secretDescription, infoLogger);
        await RunSynthesisAsync(recipeId, secretDescription, debugLogger);

        Assert.DoesNotContain(infoLogger.Entries, e => e.Message.Contains(secretDescription, StringComparison.Ordinal));
        Assert.Contains(infoLogger.Entries, e => e.Level == LogLevel.Information && e.Message.Contains(recipeId.ToString(), StringComparison.Ordinal));
        Assert.Contains(debugLogger.Entries, e => e.Level == LogLevel.Debug && e.Message.Contains(secretDescription, StringComparison.Ordinal));
    }

    [Fact]
    public async Task ChatClientLoggingMiddleware_OmitsPromptAtInformation_AndEmitsAtTrace()
    {
        const string secretPrompt = "SUPER_SECRET_USER_PROMPT_PAYLOAD_123";
        using var infoProvider = new RecordingLoggerProvider(LogLevel.Information);
        using var traceProvider = new RecordingLoggerProvider(LogLevel.Trace);

        await InvokeLoggedChatAsync(secretPrompt, infoProvider);
        await InvokeLoggedChatAsync(secretPrompt, traceProvider);

        Assert.DoesNotContain(infoProvider.Entries, e => e.Message.Contains(secretPrompt, StringComparison.Ordinal));
        Assert.Contains(traceProvider.Entries, e => e.Level == LogLevel.Trace && e.Message.Contains(secretPrompt, StringComparison.Ordinal));
    }

    [Fact]
    public async Task WorkflowWorker_EmitsExecutionScopeAcrossTaskExecutionAndFailure()
    {
        var recipeId = Guid.NewGuid();
        var instanceId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var dbName = "scope-test-" + Guid.NewGuid();
        var logger = new ScopedRecordingLogger<WorkflowWorker>(LogLevel.Information);

        var services = new ServiceCollection();
        services.AddDbContext<RecipeDbContext>(opts => opts.UseTestDatabase(dbName));
        services.AddSingleton<IClock, SystemClock>();
        services.AddSingleton<IWorkflowProcessor>(new FailingTestProcessor("FailingScopedProcessor"));
        await using var sp = services.BuildServiceProvider();

        using (var seedScope = sp.CreateScope())
        {
            var db = seedScope.ServiceProvider.GetRequiredService<RecipeDbContext>();
            await db.Database.EnsureCreatedAsync();
            db.WorkflowInstances.Add(new WorkflowInstance
            {
                Id = instanceId,
                WorkflowId = "TestWorkflow",
                Status = WorkflowStatus.Processing
            });
            db.WorkflowTasks.Add(new WorkflowTask
            {
                TaskId = taskId,
                InstanceId = instanceId,
                TaskName = "Scoped task",
                ProcessorName = "FailingScopedProcessor",
                Payload = $$"""{"recipeId":"{{recipeId}}"}""",
                Status = TaskStatus.Pending
            });
            await db.SaveChangesAsync();
        }

        var retryOptions = Options.Create(new WorkflowRetryOptions { MaxRetries = 0 });
        var aiExceptionHandler = new AiExceptionHandler(new SystemClock(), new ScopedRecordingLogger<AiExceptionHandler>(LogLevel.Information));
        using var worker = new WorkflowWorker(
            new SystemClock(),
            sp.GetRequiredService<IServiceScopeFactory>(),
            logger,
            aiExceptionHandler,
            retryOptions);

        var picked = await worker.ProcessPendingTasksAsync(CancellationToken.None);

        Assert.Equal(1, picked);
        Assert.NotEmpty(logger.CapturedScopes);
        Assert.Contains(logger.CapturedScopes, scope =>
            scope.TryGetValue("WorkflowInstanceId", out var wf) && Equals(wf, instanceId) &&
            scope.TryGetValue("TaskId", out var tid) && Equals(tid, taskId) &&
            scope.TryGetValue("ProcessorName", out var proc) && Equals(proc, "FailingScopedProcessor") &&
            scope.TryGetValue("RecipeId", out var rid) && Equals(rid, recipeId.ToString()));
    }

    private static async Task RunSynthesisAsync(Guid recipeId, string description, ILogger<SynthesizeRecipeProcessor> logger)
    {
        var storage = new InMemoryStorageProvider();
        var repo = new RecipeRepository(storage);
        var promptRepo = new Mock<IPromptRepository>();
        promptRepo.Setup(p => p.GetPrompt(It.IsAny<PromptType>())).Returns("Prompt");
        var configMock = new Mock<IConfiguration>();
        var sectionMock = new Mock<IConfigurationSection>();
        configMock.Setup(c => c.GetSection(It.IsAny<string>())).Returns(sectionMock.Object);
        sectionMock.Setup(s => s.GetSection(It.IsAny<string>())).Returns(sectionMock.Object);

        var chatMock = new Mock<IChatClient>();
        chatMock.Setup(c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, """
                {
                  "@context": "https://schema.org/",
                  "@type": "Recipe",
                  "name": "Lentil Stew",
                  "description": "Warm spiced stew",
                  "recipeIngredient": ["1 cup lentils"],
                  "recipeInstructions": [{ "@type": "HowToSection", "name": "Cook", "itemListElement": [{ "@type": "HowToStep", "text": "Simmer 1 cup lentils." }] }]
                }
                """)));

        var processor = new SynthesizeRecipeProcessor(
            chatMock.Object,
            promptRepo.Object,
            configMock.Object,
            logger,
            db: null,
            recipeStore: null,
            recipeRepository: repo,
            vocabulary: null,
            clock: new SystemClock());

        await processor.DoSynthesizeRecipeAsync(recipeId, description, CancellationToken.None);
    }

    private static async Task InvokeLoggedChatAsync(string prompt, ILoggerProvider provider)
    {
        using var loggerFactory = LoggerFactory.Create(b => b.SetMinimumLevel(LogLevel.Trace).AddProvider(provider));
        var inner = new Mock<IChatClient>();
        inner.Setup(c => c.GetResponseAsync(It.IsAny<IEnumerable<ChatMessage>>(), It.IsAny<ChatOptions>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new ChatResponse(new ChatMessage(ChatRole.Assistant, "ok")));
        var logged = inner.Object.AsBuilder().UseLogging(loggerFactory).Build();
        await logged.GetResponseAsync([new ChatMessage(ChatRole.User, prompt)]);
    }

    private sealed class FailingTestProcessor(string name) : IWorkflowProcessor
    {
        public string ProcessorName => name;
        public Task<object?> ExecuteAsync(WorkflowTask task, CancellationToken ct) =>
            throw new InvalidOperationException("Simulated processor failure");
    }

    private sealed record RecordedEntry(LogLevel Level, string Message);

    private sealed class RecordingLoggerProvider(LogLevel minLevel) : ILoggerProvider
    {
        public ConcurrentQueue<RecordedEntry> Entries { get; } = new();
        public ILogger CreateLogger(string categoryName) => new LevelFilteringLogger(minLevel, Entries);
        public void Dispose() { }
    }

    private sealed class LevelFilteringLogger(LogLevel minLevel, ConcurrentQueue<RecordedEntry> entries) : ILogger
    {
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => logLevel >= minLevel;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (IsEnabled(logLevel))
            {
                entries.Enqueue(new RecordedEntry(logLevel, formatter(state, exception)));
            }
        }
    }

    private sealed class ScopedRecordingLogger<T>(LogLevel minLevel) : ILogger<T>
    {
        public ConcurrentQueue<RecordedEntry> Entries { get; } = new();
        public ConcurrentQueue<IReadOnlyDictionary<string, object?>> CapturedScopes { get; } = new();

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull
        {
            if (state is IReadOnlyDictionary<string, object?> dict)
            {
                CapturedScopes.Enqueue(dict);
            }
            return null;
        }

        public bool IsEnabled(LogLevel logLevel) => logLevel >= minLevel;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
        {
            if (IsEnabled(logLevel))
            {
                Entries.Enqueue(new RecordedEntry(logLevel, formatter(state, exception)));
            }
        }
    }
}
