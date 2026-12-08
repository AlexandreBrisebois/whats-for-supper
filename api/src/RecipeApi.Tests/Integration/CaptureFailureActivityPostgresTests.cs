using System.Data.Common;
using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Moq;
using Npgsql;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using PostgresFact = RecipeApi.Tests.Integration.RecipeImportReportPostgresTests.PostgresFactAttribute;

namespace RecipeApi.Tests.Integration;

public sealed class CaptureFailureActivityPostgresTests : IAsyncLifetime, IDisposable
{
    private readonly string _database = "wfs_capture_activity_test_" + Guid.NewGuid().ToString("N");
    private NpgsqlConnection? _admin;
    private string _connection = string.Empty;

    public async Task InitializeAsync()
    {
        var rawConnection = Environment.GetEnvironmentVariable("WFS_TEST_POSTGRES_CONNECTION");
        if (string.IsNullOrWhiteSpace(rawConnection))
            return;

        var settings = new NpgsqlConnectionStringBuilder(rawConnection) { Pooling = false };
        _admin = new NpgsqlConnection(settings.ConnectionString);
        await _admin.OpenAsync();
        await PostgresScript.CreateDatabaseAsync(_admin, _database);
        settings.Database = _database;
        _connection = settings.ConnectionString;

        await using var sql = new NpgsqlConnection(_connection);
        await sql.OpenAsync();
        await PostgresScript.ExecuteAsync(sql, await File.ReadAllTextAsync(FindSchemaSqlPath()));
    }

    public async Task DisposeAsync()
    {
        if (_admin is not null)
        {
            if (_admin.State == System.Data.ConnectionState.Open)
                await PostgresScript.DropDatabaseAsync(_admin, _database);
            await _admin.DisposeAsync();
            _admin = null;
        }
    }

    public void Dispose() => _admin?.Dispose();

    [PostgresFact]
    public async Task GetActivityAsync_ReturnsAccurateMetadataAcrossConcurrentCaptures_WithoutProjectingTaskBlobs()
    {
        var baseTime = DateTimeOffset.Parse("2026-10-15T12:00:00Z");
        var hugeResultBlob = JsonSerializer.Serialize(new { largeText = new string('R', 4096) });
        var hugeStackTraceBlob = "at ExtractRecipeProcessor.ExecuteAsync()\n" + new string('S', 4096);

        var activeRecipeId = Guid.NewGuid();
        var failedRecipeId = Guid.NewGuid();
        var pendingInitRecipeId = Guid.NewGuid();
        var gotoFailedRecipeId = Guid.NewGuid();
        var enrichingRecipeId = Guid.NewGuid();
        var completedRecipeId = Guid.NewGuid();

        var activeInstanceId = Guid.NewGuid();
        var failedInstanceId = Guid.NewGuid();
        var pendingInitInstanceId = Guid.NewGuid();
        var gotoFailedInstanceId = Guid.NewGuid();
        var completedInstanceId = Guid.NewGuid();

        await using (var seedDb = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(_connection).Options))
        {
            seedDb.Recipes.AddRange(
                new Recipe
                {
                    Id = activeRecipeId,
                    Name = "Captured Recipe",
                    SourceUrl = "https://example.com/active-chili",
                    IsReady = false,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime,
                },
                new Recipe
                {
                    Id = failedRecipeId,
                    Name = "Captured Recipe",
                    SourceUrl = "https://example.com/failed-soup",
                    IsReady = false,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime,
                },
                new Recipe
                {
                    Id = pendingInitRecipeId,
                    Name = "Captured Recipe",
                    SourceUrl = "https://example.com/pending-init",
                    IsReady = false,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime,
                },
                new Recipe
                {
                    Id = gotoFailedRecipeId,
                    Name = "Captured Recipe",
                    IsReady = false,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime,
                },
                new Recipe
                {
                    Id = enrichingRecipeId,
                    Name = "Ready Enriching Pasta",
                    SourceUrl = "https://example.com/enriching-pasta",
                    IsReady = true,
                    ImageCount = 1,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(4),
                },
                new Recipe
                {
                    Id = completedRecipeId,
                    Name = "Already Completed Dish",
                    SourceUrl = "https://example.com/completed",
                    IsReady = true,
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime,
                });

            seedDb.RecipeSearchDocuments.Add(new RecipeSearchDocument
            {
                RecipeId = enrichingRecipeId,
                DocumentText = "ready enriching pasta",
                SearchMetadata = "{}",
                IndexStatus = "ready",
                EmbeddingStatus = "indexing",
                LastIndexedAt = baseTime.AddMinutes(4),
            });

            seedDb.RecipeImportReports.Add(new RecipeImportReport
            {
                RecipeId = activeRecipeId,
                Reasons = ["duplicate"],
            });

            seedDb.WorkflowInstances.AddRange(
                new WorkflowInstance
                {
                    Id = activeInstanceId,
                    WorkflowId = "url-import",
                    Status = WorkflowStatus.Processing,
                    Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["recipeId"] = activeRecipeId.ToString(),
                        ["url"] = "https://example.com/active-chili",
                    }),
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(5),
                    Tasks =
                    [
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = activeInstanceId,
                            TaskName = "fetch_url",
                            ProcessorName = "FetchUrl",
                            Status = RecipeApi.Models.TaskStatus.Completed,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime,
                            UpdatedAt = baseTime.AddMinutes(1),
                        },
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = activeInstanceId,
                            TaskName = "extract_recipe",
                            ProcessorName = "ExtractRecipe",
                            Status = RecipeApi.Models.TaskStatus.Processing,
                            RetryCount = 1,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime.AddMinutes(1),
                            UpdatedAt = baseTime.AddMinutes(5),
                        },
                    ],
                },
                new WorkflowInstance
                {
                    Id = failedInstanceId,
                    WorkflowId = "recipe-import",
                    Status = WorkflowStatus.Paused,
                    Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["recipeId"] = failedRecipeId.ToString(),
                        ["url"] = "https://example.com/failed-soup",
                    }),
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(2),
                    Tasks =
                    [
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = failedInstanceId,
                            TaskName = "extract_recipe",
                            ProcessorName = "ExtractRecipe",
                            Status = RecipeApi.Models.TaskStatus.Failed,
                            RetryCount = 2,
                            ErrorMessage = "Actual value was content_filter: RECITATION",
                            StackTrace = hugeStackTraceBlob,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime,
                            UpdatedAt = baseTime.AddMinutes(6),
                        },
                    ],
                },
                new WorkflowInstance
                {
                    Id = pendingInitInstanceId,
                    WorkflowId = "url-import",
                    Status = WorkflowStatus.Paused,
                    Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["recipeId"] = pendingInitRecipeId.ToString(),
                        ["url"] = "https://example.com/pending-init",
                    }),
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(1),
                    Tasks =
                    [
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = pendingInitInstanceId,
                            TaskName = "initialize_url_import",
                            ProcessorName = "UrlCaptureInitialization",
                            Status = RecipeApi.Models.TaskStatus.Failed,
                            StackTrace = hugeStackTraceBlob,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime,
                            UpdatedAt = baseTime.AddMinutes(1),
                        },
                    ],
                },
                new WorkflowInstance
                {
                    Id = gotoFailedInstanceId,
                    WorkflowId = "goto-synthesis",
                    Status = WorkflowStatus.Failed,
                    Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["recipeId"] = gotoFailedRecipeId.ToString(),
                        ["description"] = "Weeknight lemon risotto",
                    }),
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(3),
                    Tasks =
                    [
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = gotoFailedInstanceId,
                            TaskName = "synthesize_recipe",
                            ProcessorName = "SynthesizeRecipe",
                            Status = RecipeApi.Models.TaskStatus.Failed,
                            RetryCount = 1,
                            ErrorMessage = "Gateway timeout",
                            StackTrace = hugeStackTraceBlob,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime,
                            UpdatedAt = baseTime.AddMinutes(3),
                        },
                    ],
                },
                new WorkflowInstance
                {
                    Id = completedInstanceId,
                    WorkflowId = "url-import",
                    Status = WorkflowStatus.Completed,
                    Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                    {
                        ["recipeId"] = completedRecipeId.ToString(),
                        ["url"] = "https://example.com/completed",
                    }),
                    CreatedAt = baseTime,
                    UpdatedAt = baseTime.AddMinutes(10),
                    Tasks =
                    [
                        new WorkflowTask
                        {
                            TaskId = Guid.NewGuid(),
                            InstanceId = completedInstanceId,
                            TaskName = "recipe_ready",
                            ProcessorName = "RecipeReady",
                            Status = RecipeApi.Models.TaskStatus.Completed,
                            Result = hugeResultBlob,
                            CreatedAt = baseTime,
                            UpdatedAt = baseTime.AddMinutes(10),
                        },
                    ],
                });

            await seedDb.SaveChangesAsync();
        }

        var sqlRecorder = new SqlCommandRecorder();
        await using var queryDb = new RecipeDbContext(
            new DbContextOptionsBuilder<RecipeDbContext>()
                .UseNpgsql(_connection)
                .AddInterceptors(sqlRecorder)
                .Options);

        var service = new CaptureFailureService(queryDb, new SystemClock(), Mock.Of<IWorkflowOrchestrator>());
        var items = await service.GetActivityAsync();

        var taskQueries = sqlRecorder.Commands
            .Where(sql => sql.Contains("workflow_tasks", StringComparison.OrdinalIgnoreCase))
            .ToList();
        Assert.NotEmpty(taskQueries);

        foreach (var sql in taskQueries)
        {
            Assert.DoesNotContain("stack_trace", sql, StringComparison.OrdinalIgnoreCase);
            Assert.False(
                Regex.IsMatch(sql, @"\bresult\b", RegexOptions.IgnoreCase),
                $"Expected GetActivityAsync SQL to omit WorkflowTask.Result, but saw: {sql}");
            Assert.False(
                Regex.IsMatch(sql, @"\bpayload\b", RegexOptions.IgnoreCase),
                $"Expected GetActivityAsync SQL to omit WorkflowTask.Payload, but saw: {sql}");
        }

        Assert.Equal(5, items.Count);
        Assert.DoesNotContain(items, i => i.WorkflowInstanceId == completedInstanceId);

        // Priority: failed (sorted desc by task/instance UpdatedAt) -> preparing -> enriching
        Assert.Equal(failedInstanceId, items[0].WorkflowInstanceId);
        Assert.Equal("failed", items[0].Stage);
        Assert.Equal("extract_recipe", items[0].StepName);
        Assert.Equal("Extracting recipe", items[0].StepLabel);
        Assert.Equal(2, items[0].RetryCount);
        Assert.Contains("copyrighted", items[0].FriendlyReason!, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(baseTime.AddMinutes(6), items[0].UpdatedAt);

        Assert.Equal(gotoFailedInstanceId, items[1].WorkflowInstanceId);
        Assert.Equal("failed", items[1].Stage);
        Assert.Equal("synthesize_recipe", items[1].StepName);
        Assert.Equal("Writing recipe", items[1].StepLabel);
        Assert.Equal("Weeknight lemon risotto", items[1].PreviewText);
        Assert.Equal(1, items[1].RetryCount);

        Assert.Equal(pendingInitInstanceId, items[2].WorkflowInstanceId);
        Assert.Equal("failed", items[2].Stage);
        Assert.Equal("initialize_url_import", items[2].StepName);
        Assert.Contains("has not started", items[2].FriendlyReason!, StringComparison.OrdinalIgnoreCase);

        Assert.Equal(activeInstanceId, items[3].WorkflowInstanceId);
        Assert.Equal("preparing", items[3].Stage);
        Assert.Equal("extract_recipe", items[3].StepName);
        Assert.Equal("Extracting recipe", items[3].StepLabel);
        Assert.Equal(1, items[3].RetryCount);
        Assert.True(items[3].IsSuspectedDuplicate);

        Assert.Equal(enrichingRecipeId, items[4].RecipeId);
        Assert.Equal("enriching", items[4].Stage);
        Assert.True(items[4].IsReady);
    }

    [PostgresFact]
    public async Task GetActivityEndpoint_WithPostgres_ReturnsProjectedItems()
    {
        var recipeId = Guid.NewGuid();
        var instanceId = Guid.NewGuid();
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync(
            configurationOverrides: new() { ["Tests:PostgresConnectionString"] = _connection });

        await using (var seedDb = new RecipeDbContext(new DbContextOptionsBuilder<RecipeDbContext>().UseNpgsql(_connection).Options))
        {
            seedDb.Recipes.Add(new Recipe
            {
                Id = recipeId,
                Name = "Captured Recipe",
                SourceUrl = "https://example.com/endpoint-test",
                IsReady = false,
            });
            seedDb.WorkflowInstances.Add(new WorkflowInstance
            {
                Id = instanceId,
                WorkflowId = "url-import",
                Status = WorkflowStatus.Processing,
                Parameters = JsonSerializer.Serialize(new Dictionary<string, string>
                {
                    ["recipeId"] = recipeId.ToString(),
                    ["url"] = "https://example.com/endpoint-test",
                }),
                Tasks =
                [
                    new WorkflowTask
                    {
                        TaskId = Guid.NewGuid(),
                        InstanceId = instanceId,
                        TaskName = "extract_recipe",
                        ProcessorName = "ExtractRecipe",
                        Status = RecipeApi.Models.TaskStatus.Processing,
                        Result = "{\"big\":true}",
                        StackTrace = "huge trace",
                    },
                ],
            });
            await seedDb.SaveChangesAsync();
        }

        using var client = app.CreateAuthenticatedClient();
        var response = await client.GetAsync("/api/captures/activity");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);

        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var item = Assert.Single(doc.RootElement.GetProperty("data").GetProperty("items").EnumerateArray());
        Assert.Equal(instanceId, item.GetProperty("workflowInstanceId").GetGuid());
        Assert.Equal("preparing", item.GetProperty("stage").GetString());
        Assert.Equal("extract_recipe", item.GetProperty("stepName").GetString());
        Assert.Equal("Extracting recipe", item.GetProperty("stepLabel").GetString());
    }

    private static string FindSchemaSqlPath()
    {
        var root = new DirectoryInfo(AppContext.BaseDirectory);
        while (root is not null && !File.Exists(Path.Combine(root.FullName, "database", "schema.sql")))
            root = root.Parent;
        return Path.Combine(root?.FullName ?? throw new DirectoryNotFoundException("schema.sql not found."), "database", "schema.sql");
    }

    private sealed class SqlCommandRecorder : DbCommandInterceptor
    {
        public List<string> Commands { get; } = [];

        public override InterceptionResult<DbDataReader> ReaderExecuting(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result)
        {
            Commands.Add(command.CommandText);
            return base.ReaderExecuting(command, eventData, result);
        }

        public override ValueTask<InterceptionResult<DbDataReader>> ReaderExecutingAsync(
            DbCommand command,
            CommandEventData eventData,
            InterceptionResult<DbDataReader> result,
            CancellationToken cancellationToken = default)
        {
            Commands.Add(command.CommandText);
            return base.ReaderExecutingAsync(command, eventData, result, cancellationToken);
        }
    }
}
