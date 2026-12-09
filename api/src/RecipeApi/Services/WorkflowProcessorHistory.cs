using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using RecipeApi.Services.Workflow;

namespace RecipeApi.Services;

// Observations of an invocation, never an instruction to replay it. Original
// launch/publication owners remain the authority for content, source and delivery.
internal static class WorkflowProcessorHistory
{
    // Enlists with the Pending -> Processing save. No processor runs until that
    // save is acknowledged. Unacknowledged admission remains an unresolved fact.
    public static WorkflowProcessorAttempt Begin(RecipeDbContext db, WorkflowTask task, WorkflowInstance parent, DateTimeOffset now)
    {
        var id = Guid.NewGuid();
        var (request, requestHash) = WorkflowProcessorHistoryFormatter.SerializeRequest(id, task, parent);
        var attempt = new WorkflowProcessorAttempt
        {
            Id = id,
            TaskId = task.TaskId,
            InstanceId = task.InstanceId,
            Request = request,
            RequestHash = requestHash,
            CreatedAt = now
        };
        db.WorkflowProcessorAttempts.Add(attempt);
        return attempt;
    }

    // Enlists with this task's completion/retry/failure save. The separately
    // returned value is explicit even when null; retained task.Result is not it.
    // These journal snapshots preserve original associations/receipts as observed,
    // without filling missing source/evidence/dictionary facts from today's recipe.
    public static async Task ObserveAsync(RecipeDbContext db, WorkflowProcessorAttempt attempt, WorkflowTask task,
        string disposition, bool processorReturned, string? returnedResult, DateTimeOffset now, CancellationToken ct)
    {
        if (attempt.Outcome is not null) throw new InvalidDataException("An observed processor outcome is immutable.");
        var child = await db.WorkflowTasks.AsNoTracking().Where(x => x.TaskId == task.TaskId)
            .Select(x => x.ChildLaunchIntentId).SingleAsync(ct);
        var childCommand = child is null ? null : await db.WorkflowChildIntents.AsNoTracking()
            .SingleAsync(x => x.Id == child, ct);
        var publications = await db.RecipeFilePublications.AsNoTracking().Where(x => x.OperationId == task.TaskId)
            .OrderBy(x => x.RecipeId).ToArrayAsync(ct);
        var operations = await db.StructuredRecipeOperations.AsNoTracking().Where(x => x.OperationId == task.TaskId)
            .OrderBy(x => x.RecipeId).ToArrayAsync(ct);
        var (outcome, outcomeHash) = WorkflowProcessorHistoryFormatter.SerializeOutcome(
            attempt.Id, attempt.RequestHash, disposition, processorReturned, returnedResult,
            task, child, publications, operations, childCommand);
        attempt.Outcome = outcome;
        attempt.OutcomeHash = outcomeHash;
        attempt.ObservedAt = now;
    }

    // Pure readback of the retained original. No destination/recipe/default or
    // provider lookup can turn absent historical observations into authority.
    public static void Validate(WorkflowProcessorAttempt attempt) =>
        WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt);

    internal static T ReadObservation<T>(string raw, JsonSerializerOptions? options = null) =>
        WorkflowProcessorHistoryFormatter.ReadObservation<T>(raw, options);

    internal static WorkflowTask RetainedTask(WorkflowProcessorAttempt attempt)
    {
        var (request, _) = WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt);
        return WorkflowProcessorHistoryFormatter.BuildRetainedTask(request);
    }

    internal static FoodVocabularyReference[] VocabularyReferences(WorkflowProcessorAttempt attempt)
    {
        var (request, outcome) = WorkflowProcessorHistoryFormatter.ValidateAttempt(attempt);
        return WorkflowProcessorHistoryFormatter.ExtractVocabularyReferences(request, outcome);
    }
}
