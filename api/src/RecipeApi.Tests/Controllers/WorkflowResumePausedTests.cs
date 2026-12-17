using System.Net;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Controllers;

public class WorkflowResumePausedTests
{
    private const string Path = "/api/workflows/resume-paused";

    [Fact]
    public async Task Resumes_every_paused_workflow_with_a_fresh_retry_budget_and_keeps_completed_work()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var import = Instance("recipe-import", WorkflowStatus.Paused,
            ("ConvertPdf", TaskStatus.Completed), ("ExtractRecipe", TaskStatus.Failed), ("GenerateHero", TaskStatus.Waiting));
        var parallel = Instance("custom-parallel", WorkflowStatus.Paused,
            ("First", TaskStatus.Failed), ("Second", TaskStatus.Failed));
        await SaveAsync(app, import, parallel);

        var result = await ResumeAsync(app);

        Assert.Equal(2, result.GetProperty("resumedWorkflows").GetInt32());
        Assert.Equal(3, result.GetProperty("resumedTasks").GetInt32());
        Assert.Empty(result.GetProperty("skipped").EnumerateArray());
        var savedImport = await LoadAsync(app, import.Id);
        Assert.Equal(WorkflowStatus.Processing, savedImport.Status);
        Assert.Equal(TaskStatus.Completed, Task(savedImport, "ConvertPdf").Status);
        Assert.Equal(TaskStatus.Waiting, Task(savedImport, "GenerateHero").Status);
        var retried = Task(savedImport, "ExtractRecipe");
        Assert.Equal(TaskStatus.Pending, retried.Status);
        Assert.Equal(0, retried.RetryCount);
        Assert.Null(retried.ErrorMessage);
        var savedParallel = await LoadAsync(app, parallel.Id);
        Assert.Equal(WorkflowStatus.Processing, savedParallel.Status);
        Assert.All(savedParallel.Tasks, task => Assert.Equal(TaskStatus.Pending, task.Status));
    }

    [Fact]
    public async Task Leaves_workflows_that_are_not_paused_untouched()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var failed = Instance("recipe-import", WorkflowStatus.Failed, ("ExtractRecipe", TaskStatus.Failed));
        await SaveAsync(app, failed);

        var result = await ResumeAsync(app);

        Assert.Equal(0, result.GetProperty("resumedWorkflows").GetInt32());
        Assert.Empty(result.GetProperty("skipped").EnumerateArray());
        await AssertUntouchedAsync(app, failed.Id, WorkflowStatus.Failed);
    }

    [Theory]
    [InlineData("db-restore", "RestoreDatabase")]
    [InlineData("db-disaster-recovery", "Anything")]
    [InlineData("demo-restore", "RestoreDemoState")]
    [InlineData("demo-capture", "CaptureDemoState")]
    [InlineData("recipes-import", "ImportRecipes")]
    [InlineData("sync-from-disk", "SyncFromDisk")]
    [InlineData("custom-wrapper", "SyncFromDisk")]
    public async Task Never_resumes_a_workflow_that_overwrites_data(string workflowId, string processor)
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var restore = Instance(workflowId, WorkflowStatus.Paused, (processor, TaskStatus.Failed));
        var index = Instance("index-recipe-search", WorkflowStatus.Paused, ("IndexRecipeSearch", TaskStatus.Failed));
        await SaveAsync(app, restore, index);

        var result = await ResumeAsync(app);

        Assert.Equal(1, result.GetProperty("resumedWorkflows").GetInt32());
        AssertSkipped(result, restore.Id, workflowId, "overwrites_data");
        await AssertUntouchedAsync(app, restore.Id, WorkflowStatus.Paused);
    }

    [Fact]
    public async Task Initializes_captures_that_never_started_instead_of_requeuing_their_placeholder()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var capture = Instance("url-import", WorkflowStatus.Paused, ("UrlCaptureInitialization", TaskStatus.Failed));
        capture.Tasks.Single().TaskName = "initialize_url_import";
        var followup = Instance("goto-synthesis", WorkflowStatus.Paused, ("RecipeFollowupInitialization", TaskStatus.Failed));
        followup.Tasks.Single().TaskName = "initialize_recipe_followup";
        await SaveAsync(app, capture, followup);
        app.WorkflowOrchestratorMock.Setup(o => o.InitializeUrlCaptureAsync(capture.Id, It.IsAny<CancellationToken>()))
            .ReturnsAsync(Instance("url-import", WorkflowStatus.Pending, ("FetchUrlContent", TaskStatus.Pending)));
        app.WorkflowOrchestratorMock.Setup(o => o.InitializeRecipeFollowupAsync(followup.Id, It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidWorkflowException("definition is unavailable"));

        var result = await ResumeAsync(app);

        Assert.Equal(1, result.GetProperty("resumedWorkflows").GetInt32());
        AssertSkipped(result, followup.Id, "goto-synthesis", "not_resumable");
        await AssertUntouchedAsync(app, capture.Id, WorkflowStatus.Paused);
        await AssertUntouchedAsync(app, followup.Id, WorkflowStatus.Paused);
    }

    [Fact]
    public async Task Reports_a_paused_workflow_without_a_failed_task()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        var waiting = Instance("custom", WorkflowStatus.Paused, ("Probe", TaskStatus.Waiting));
        await SaveAsync(app, waiting);

        var result = await ResumeAsync(app);

        AssertSkipped(result, waiting.Id, "custom", "no_failed_task");
    }

    [Fact]
    public async Task A_second_call_has_nothing_left_to_resume()
    {
        await using var app = await TestWebApplicationFactory.CreateWithAuthAsync();
        await SaveAsync(app, Instance("index-recipe-search", WorkflowStatus.Paused, ("IndexRecipeSearch", TaskStatus.Failed)));

        Assert.Equal(1, (await ResumeAsync(app)).GetProperty("resumedTasks").GetInt32());
        Assert.Equal(0, (await ResumeAsync(app)).GetProperty("resumedTasks").GetInt32());
    }

    [Fact]
    public async Task Demo_mode_refuses_without_changing_paused_work()
    {
        await using var app = await TestWebApplicationFactory.CreateAsync(new Dictionary<string, string?> { ["DEMO_MODE"] = "true" });
        var paused = Instance("index-recipe-search", WorkflowStatus.Paused, ("IndexRecipeSearch", TaskStatus.Failed));
        await SaveAsync(app, paused);
        using var client = app.CreateClient();

        var response = await client.PostAsync(Path, null);

        Assert.Equal(HttpStatusCode.Forbidden, response.StatusCode);
        await AssertUntouchedAsync(app, paused.Id, WorkflowStatus.Paused);
    }

    private static WorkflowInstance Instance(string workflowId, WorkflowStatus status, params (string Processor, TaskStatus Status)[] tasks)
    {
        var instance = new WorkflowInstance { Id = Guid.NewGuid(), WorkflowId = workflowId, Status = status, Parameters = "{}" };
        foreach (var (processor, taskStatus) in tasks)
        {
            instance.Tasks.Add(new WorkflowTask
            {
                TaskId = Guid.NewGuid(),
                InstanceId = instance.Id,
                TaskName = processor,
                ProcessorName = processor,
                Payload = "{}",
                Status = taskStatus,
                RetryCount = taskStatus == TaskStatus.Failed ? 10 : 0,
                ErrorMessage = taskStatus == TaskStatus.Failed ? "credits exhausted" : null
            });
        }
        return instance;
    }

    private static async Task SaveAsync(TestWebApplicationFactory app, params WorkflowInstance[] instances)
    {
        using var scope = app.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        db.WorkflowInstances.AddRange(instances);
        await db.SaveChangesAsync();
    }

    private static async Task<WorkflowInstance> LoadAsync(TestWebApplicationFactory app, Guid id)
    {
        using var scope = app.Services.CreateScope();
        return await scope.ServiceProvider.GetRequiredService<RecipeDbContext>().WorkflowInstances
            .AsNoTracking().Include(x => x.Tasks).SingleAsync(x => x.Id == id);
    }

    private static async Task<JsonElement> ResumeAsync(TestWebApplicationFactory app)
    {
        using var client = app.CreateAuthenticatedClient();
        var response = await client.PostAsync(Path, null);
        Assert.Equal(HttpStatusCode.Accepted, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("data");
    }

    private static async Task AssertUntouchedAsync(TestWebApplicationFactory app, Guid id, WorkflowStatus status)
    {
        var saved = await LoadAsync(app, id);
        Assert.Equal(status, saved.Status);
        var task = Assert.Single(saved.Tasks);
        Assert.Equal(TaskStatus.Failed, task.Status);
        Assert.Equal(10, task.RetryCount);
        Assert.Equal("credits exhausted", task.ErrorMessage);
    }

    private static void AssertSkipped(JsonElement result, Guid id, string workflowId, string reason)
    {
        var skipped = Assert.Single(result.GetProperty("skipped").EnumerateArray());
        Assert.Equal(id, skipped.GetProperty("instanceId").GetGuid());
        Assert.Equal(workflowId, skipped.GetProperty("workflowId").GetString());
        Assert.Equal(reason, skipped.GetProperty("reason").GetString());
    }

    private static WorkflowTask Task(WorkflowInstance instance, string name) => instance.Tasks.Single(x => x.TaskName == name);
}
