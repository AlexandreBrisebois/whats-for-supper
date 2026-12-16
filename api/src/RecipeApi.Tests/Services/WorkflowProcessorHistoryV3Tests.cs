using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Agents;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;

public sealed class WorkflowProcessorHistoryV3Tests
{
    [Fact]
    public async Task ExtractAndSynthesizeTwoPassReceipts_RoundTripAndRejectLeakedNotes()
    {
        await using var db = TestDbContextFactory.Create();
        var now = DateTimeOffset.UtcNow;
        var recipeId = Guid.NewGuid();

        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipe-import",
            Parameters = JsonSerializer.Serialize(new { recipeId }),
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "extract-recipe",
            ProcessorName = "ExtractRecipe",
            Payload = JsonSerializer.Serialize(new { recipeId }),
            Status = TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        var attempt = WorkflowProcessorHistory.Begin(db, task, instance, now);
        await db.SaveChangesAsync();

        var validReceipt = JsonSerializer.Serialize(new
        {
            message = $"Published recipe candidate for {recipeId}",
            contentSchemaVersion = 3,
            twoPass = new
            {
                pass1LatencyMs = 150L,
                pass2LatencyMs = 90L,
                pass1InputTokens = 512,
                pass1OutputTokens = 200,
                pass2InputTokens = 300,
                pass2OutputTokens = 110,
                completenessRetries = 0,
                acceptedBindings = 2,
                rejectedReasons = Array.Empty<string>()
            }
        });

        task.Status = TaskStatus.Completed;
        task.Result = validReceipt;
        await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "succeeded", processorReturned: true, validReceipt, now.AddSeconds(1), CancellationToken.None);
        await db.SaveChangesAsync();

        WorkflowProcessorHistory.Validate(attempt);

        Assert.Throws<InvalidDataException>(() =>
            RecipeAgentSupport.ValidateExtractionOrSynthesisHistory(
                task.Payload,
                JsonSerializer.Serialize(new { message = "ok", contentSchemaVersion = 3, notes = "leaked household note" })));

        Assert.Throws<InvalidDataException>(() =>
            RecipeAgentSupport.ValidateExtractionOrSynthesisHistory(
                task.Payload,
                JsonSerializer.Serialize(new { message = "ok", contentSchemaVersion = 3, repairNote = "leaked repair note" })));
    }

    [Fact]
    public async Task ExportAndImportReceipts_ValidateMatchingExportId()
    {
        await using var db = TestDbContextFactory.Create();
        var now = DateTimeOffset.UtcNow;
        const string exportId = "v3-export-01";

        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "recipes-export",
            Parameters = JsonSerializer.Serialize(new { exportId }),
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "export-recipes",
            ProcessorName = "ExportRecipes",
            Payload = JsonSerializer.Serialize(new { exportId }),
            Status = TaskStatus.Pending,
            DependsOn = [],
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        var attempt = WorkflowProcessorHistory.Begin(db, task, instance, now);
        await db.SaveChangesAsync();

        var returned = JsonSerializer.Serialize(new { exportId, exportedRecipes = 1 });
        task.Status = TaskStatus.Completed;
        task.Result = returned;
        await WorkflowProcessorHistory.ObserveAsync(db, attempt, task, "succeeded", processorReturned: true, returned, now.AddSeconds(1), CancellationToken.None);
        await db.SaveChangesAsync();

        WorkflowProcessorHistory.Validate(attempt);
    }
}
