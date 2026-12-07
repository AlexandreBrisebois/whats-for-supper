using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Moq;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services;

namespace RecipeApi.Tests.Infrastructure;

internal static class TestWorkflowOrchestratorFactory
{
    public static Mock<IWorkflowOrchestrator> Create(
        Func<IServiceProvider> getServices,
        IReadOnlyDictionary<string, string?> configurationOverrides)
    {
        var orchestratorMock = new Mock<IWorkflowOrchestrator>();

        orchestratorMock.Setup(o => o.TriggerAsync(
                It.IsAny<string>(),
                It.IsAny<Dictionary<string, string>>(),
                It.IsAny<DateTimeOffset?>()))
            .ReturnsAsync((string workflowId, Dictionary<string, string> parameters, DateTimeOffset? scheduledAt) =>
            {
                var (taskName, processorName) = ResolveTaskIdentity(workflowId, configurationOverrides);
                var instance = new WorkflowInstance
                {
                    Id = Guid.NewGuid(),
                    WorkflowId = workflowId,
                    Status = WorkflowStatus.Processing,
                    Parameters = JsonSerializer.Serialize(parameters),
                    CreatedAt = DateTimeOffset.UtcNow,
                    UpdatedAt = DateTimeOffset.UtcNow
                };

                // Use a scope to access the DB from the singleton orchestrator mock
                using (var scope = getServices().CreateScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                    db.WorkflowInstances.Add(instance);
                    db.WorkflowTasks.Add(new WorkflowTask
                    {
                        TaskId = Guid.NewGuid(),
                        InstanceId = instance.Id,
                        TaskName = taskName,
                        ProcessorName = processorName,
                        Payload = JsonSerializer.Serialize(parameters),
                        Status = RecipeApi.Models.TaskStatus.Pending,
                        ScheduledAt = scheduledAt,
                        CreatedAt = DateTimeOffset.UtcNow,
                        UpdatedAt = DateTimeOffset.UtcNow
                    });
                    db.SaveChanges();
                }

                return instance;
            });

        orchestratorMock.Setup(o => o.TriggerReportAsync(
                It.IsAny<Guid>(),
                It.IsAny<Guid>(),
                It.IsAny<string>(),
                It.IsAny<Dictionary<string, string>>()))
            .ReturnsAsync((Guid instanceId, Guid recipeId, string workflowId, Dictionary<string, string> parameters) =>
            {
                using var scope = getServices().CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var now = DateTimeOffset.UtcNow;
                var instance = new WorkflowInstance
                {
                    Id = instanceId,
                    WorkflowId = workflowId,
                    Status = WorkflowStatus.Processing,
                    Parameters = JsonSerializer.Serialize(parameters),
                    CreatedAt = now,
                    UpdatedAt = now
                };
                instance.Tasks.Add(new WorkflowTask
                {
                    TaskId = Guid.NewGuid(),
                    InstanceId = instanceId,
                    TaskName = "mock",
                    ProcessorName = "Mock",
                    Payload = JsonSerializer.Serialize(parameters),
                    Status = RecipeApi.Models.TaskStatus.Pending,
                    CreatedAt = now,
                    UpdatedAt = now
                });
                var report = db.RecipeImportReports.Single(x => x.RecipeId == recipeId);
                report.Status = RecipeImportReportStatus.Reimporting;
                report.LastWorkflowInstanceId = instanceId;
                report.LastAttemptAt = now;
                report.ReimportedAt = null;
                report.LastError = null;
                report.UpdatedAt = now;
                db.WorkflowInstances.Add(instance);
                db.SaveChanges();
                return instance;
            });

        orchestratorMock.Setup(o => o.InitializeUrlCaptureAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, CancellationToken ct) =>
                ResumePausedWorkflow(getServices, id, "mock", "Mock"));

        orchestratorMock.Setup(o => o.InitializeRecipeFollowupAsync(It.IsAny<Guid>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync((Guid id, CancellationToken ct) =>
            {
                using var scope = getServices().CreateScope();
                var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
                var instance = db.WorkflowInstances.Include(w => w.Tasks).Single(w => w.Id == id);
                if (instance.Status != WorkflowStatus.Paused)
                {
                    return instance;
                }

                var (taskName, processorName) = ResolveTaskIdentity(instance.WorkflowId, configurationOverrides);
                ReplaceTasksAndResume(db, instance, taskName, processorName);
                return instance;
            });

        return orchestratorMock;
    }

    private static WorkflowInstance ResumePausedWorkflow(
        Func<IServiceProvider> getServices,
        Guid id,
        string taskName,
        string processorName)
    {
        using var scope = getServices().CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<RecipeDbContext>();
        var instance = db.WorkflowInstances.Include(w => w.Tasks).Single(w => w.Id == id);
        if (instance.Status != WorkflowStatus.Paused)
        {
            return instance;
        }

        ReplaceTasksAndResume(db, instance, taskName, processorName);
        return instance;
    }

    private static void ReplaceTasksAndResume(
        RecipeDbContext db,
        WorkflowInstance instance,
        string taskName,
        string processorName)
    {
        db.WorkflowTasks.RemoveRange(instance.Tasks);
        instance.Tasks.Clear();
        instance.Tasks.Add(new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = taskName,
            ProcessorName = processorName,
            Payload = instance.Parameters,
            Status = RecipeApi.Models.TaskStatus.Pending,
            CreatedAt = DateTimeOffset.UtcNow,
            UpdatedAt = DateTimeOffset.UtcNow
        });
        db.WorkflowTasks.AddRange(instance.Tasks);
        instance.Status = WorkflowStatus.Processing;
        db.SaveChanges();
    }

    private static (string TaskName, string ProcessorName) ResolveTaskIdentity(
        string workflowId,
        IReadOnlyDictionary<string, string?> configurationOverrides)
    {
        var usePdfWorkflow =
            configurationOverrides.GetValueOrDefault("Tests:PdfWorkflow") == "true" &&
            workflowId == "recipe-import";
        return usePdfWorkflow ? ("convert_pdf", "ConvertPdf") : ("mock", "Mock");
    }
}
