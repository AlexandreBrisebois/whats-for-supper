using System.Text.Json;
using RecipeApi.Models;
using RecipeApi.Services.Workflow;
using Xunit;

namespace RecipeApi.Tests.Services.Workflow;

public sealed class WorkflowProcessorHistoryFormatterTests
{
    private static readonly DateTimeOffset FixedNow = DateTimeOffset.Parse("2026-12-27T12:00:00Z");

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void ValidateAttempt_AcceptsClassifiedHistoricalVegetarianReceipt(bool isVegetarian)
    {
        var recipeId = Guid.NewGuid();
        var returned = JsonSerializer.Serialize(new { recipeId, outcome = "classified", isVegetarian });
        var attempt = BuildAttempt(recipeId, returned);

        var (request, outcome) = WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt);

        Assert.Equal("ClassifyRecipeVegetarian", request.Task.ProcessorName);
        Assert.NotNull(outcome);
        Assert.Equal(returned, outcome!.ReturnedResult);
    }

    [Theory]
    [InlineData("not-found")]
    [InlineData("unknown-no-ingredients")]
    [InlineData("unknown-insufficient-ingredients")]
    public void ValidateAttempt_AcceptsNonClassifiedHistoricalVegetarianOutcomes(string outcomeName)
    {
        var recipeId = Guid.NewGuid();
        var returned = JsonSerializer.Serialize(new { recipeId, outcome = outcomeName });
        var attempt = BuildAttempt(recipeId, returned);

        var (request, outcome) = WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt);

        Assert.Equal("ClassifyRecipeVegetarian", request.Task.ProcessorName);
        Assert.NotNull(outcome);
        Assert.Equal(returned, outcome!.ReturnedResult);
    }

    [Theory]
    [InlineData("""{"recipeId":"__ID__","outcome":"classified"}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"classified","isVegetarian":null}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"classified","isVegetarian":"yes"}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"not-found","isVegetarian":true}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"not-found","isVegetarian":null}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"unknown-no-ingredients","isVegetarian":false}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"unknown-insufficient-ingredients","isVegetarian":null}""")]
    [InlineData("""{"recipeId":"__ID__","outcome":"skipped"}""")]
    public void ValidateAttempt_RejectsInconsistentHistoricalVegetarianReceipts(string returnedTemplate)
    {
        var recipeId = Guid.NewGuid();
        var returned = returnedTemplate.Replace("__ID__", recipeId.ToString(), StringComparison.Ordinal);
        var attempt = BuildAttempt(recipeId, returned);

        Assert.Throws<InvalidDataException>(() => WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt));
    }

    [Fact]
    public void ValidateAttempt_RejectsMismatchedRecipeIdInHistoricalVegetarianReceipt()
    {
        var recipeId = Guid.NewGuid();
        var otherRecipeId = Guid.NewGuid();
        var returned = JsonSerializer.Serialize(new { recipeId = otherRecipeId, outcome = "classified", isVegetarian = true });
        var attempt = BuildAttempt(recipeId, returned);

        Assert.Throws<InvalidDataException>(() => WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt));
    }

    private static WorkflowProcessorAttempt BuildAttempt(Guid recipeId, string returnedResult)
    {
        var attemptId = Guid.NewGuid();
        var instanceId = Guid.NewGuid();
        var taskId = Guid.NewGuid();
        var payload = JsonSerializer.Serialize(new { recipeId });
        var task = new WorkflowTask
        {
            TaskId = taskId,
            InstanceId = instanceId,
            TaskName = "classify_vegetarian",
            ProcessorName = "ClassifyRecipeVegetarian",
            Payload = payload,
            Status = RecipeApi.Models.TaskStatus.Pending,
            DependsOn = [],
            RetryCount = 0,
            CreatedAt = FixedNow,
            UpdatedAt = FixedNow
        };
        var parent = new WorkflowInstance
        {
            Id = instanceId,
            WorkflowId = "recipe-rebuild",
            Parameters = JsonSerializer.Serialize(new Dictionary<string, string> { ["recipeId"] = recipeId.ToString() }),
            Status = WorkflowStatus.Processing
        };

        var (requestJson, requestHash) = WorkflowProcessorHistoryFormatter.SerializeRequest(attemptId, task, parent);

        task.Status = RecipeApi.Models.TaskStatus.Completed;
        task.Result = returnedResult;
        task.UpdatedAt = FixedNow;

        var (outcomeJson, outcomeHash) = WorkflowProcessorHistoryFormatter.SerializeOutcome(
            attemptId,
            requestHash,
            "succeeded",
            processorReturned: true,
            returnedResult,
            task,
            childLaunchIntentId: null,
            publications: [],
            operations: [],
            childCommand: null);

        return new WorkflowProcessorAttempt
        {
            Id = attemptId,
            TaskId = taskId,
            InstanceId = instanceId,
            Request = requestJson,
            RequestHash = requestHash,
            Outcome = outcomeJson,
            OutcomeHash = outcomeHash,
            CreatedAt = FixedNow,
            ObservedAt = FixedNow
        };
    }
}
