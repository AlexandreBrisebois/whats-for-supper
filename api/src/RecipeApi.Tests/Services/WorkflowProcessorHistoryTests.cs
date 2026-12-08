using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Tests.Infrastructure;
using Xunit;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Tests.Services;

public sealed class WorkflowProcessorHistoryTests
{
    [Fact]
    public async Task Begin_ObserveAsync_And_Validate_RoundTrip_Succeeds()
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
            TaskName = "categorize-recipe",
            ProcessorName = "CategorizeRecipe",
            Payload = JsonSerializer.Serialize(new { recipeId }),
            Status = TaskStatus.Pending,
            DependsOn = [],
            RetryCount = 0,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        var attempt = WorkflowProcessorHistory.Begin(db, task, instance, now);
        await db.SaveChangesAsync();

        var returned = JsonSerializer.Serialize(new { message = $"CategorizeRecipe completed for recipe {recipeId}." });
        task.Status = TaskStatus.Completed;
        task.Result = returned;
        task.UpdatedAt = now.AddSeconds(1);

        await WorkflowProcessorHistory.ObserveAsync(
            db, attempt, task, "succeeded", processorReturned: true, returned, now.AddSeconds(1), CancellationToken.None);
        await db.SaveChangesAsync();

        WorkflowProcessorHistory.Validate(attempt);

        var retained = WorkflowProcessorHistory.RetainedTask(attempt);
        Assert.Equal(task.TaskId, retained.TaskId);
        Assert.Equal(task.ProcessorName, retained.ProcessorName);
        Assert.Equal(task.Payload, retained.Payload);

        var refs = WorkflowProcessorHistory.VocabularyReferences(attempt);
        Assert.Empty(refs);
    }

    [Fact]
    public void ReadObservation_RejectsDuplicateJsonProperties()
    {
        const string duplicateJson = """{"a":1,"a":2}""";
        Assert.Throws<InvalidDataException>(() =>
            WorkflowProcessorHistory.ReadObservation<JsonElement>(duplicateJson));
    }

    [Fact]
    public async Task Validate_RejectsTamperedOutcomeHash()
    {
        await using var db = TestDbContextFactory.Create();
        var now = DateTimeOffset.UtcNow;
        var instance = new WorkflowInstance
        {
            Id = Guid.NewGuid(),
            WorkflowId = "test-workflow",
            Status = WorkflowStatus.Processing,
            CreatedAt = now,
            UpdatedAt = now
        };
        var task = new WorkflowTask
        {
            TaskId = Guid.NewGuid(),
            InstanceId = instance.Id,
            TaskName = "step",
            ProcessorName = "UnknownProcessor",
            Status = TaskStatus.Pending,
            DependsOn = [],
            RetryCount = 0,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.WorkflowInstances.Add(instance);
        db.WorkflowTasks.Add(task);
        await db.SaveChangesAsync();

        var attempt = WorkflowProcessorHistory.Begin(db, task, instance, now);
        task.Status = TaskStatus.Completed;
        await WorkflowProcessorHistory.ObserveAsync(
            db, attempt, task, "succeeded", processorReturned: true, null, now.AddSeconds(1), CancellationToken.None);

        attempt.OutcomeHash = new string('0', 64);
        Assert.Throws<InvalidDataException>(() => WorkflowProcessorHistory.Validate(attempt));
    }
}
