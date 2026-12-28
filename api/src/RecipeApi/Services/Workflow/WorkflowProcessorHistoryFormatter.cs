using System.Diagnostics.CodeAnalysis;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using RecipeApi.Models;

namespace RecipeApi.Services.Workflow;

internal static class WorkflowProcessorHistoryFormatter
{
    internal static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web)
    {
        PropertyNameCaseInsensitive = false,
        RespectRequiredConstructorParameters = true,
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow
    };

    internal sealed record TaskFacts(Guid TaskId, Guid InstanceId, string TaskName, string ProcessorName,
        string? Payload, Models.TaskStatus Status, string[] DependsOn, int RetryCount,
        DateTimeOffset? ScheduledAt, string? ErrorMessage, string? StackTrace, string? Result,
        Guid? ChildLaunchIntentId, Guid? ResetIntentId, DateTimeOffset CreatedAt, DateTimeOffset UpdatedAt);

    internal sealed record Request(int Version, Guid Id, string WorkflowId, string? Parameters,
        string? Capture, WorkflowStatus ParentStatus, TaskFacts Task);

    internal sealed record ChildFacts(Guid Id, Guid ParentTaskId, string Request, string RequestHash,
        string? Prepared, string? PreparedHash, DateTimeOffset? AcceptedAt, DateTimeOffset CreatedAt)
    {
        public WorkflowChildIntent Restore() => new()
        {
            Id = Id,
            ParentTaskId = ParentTaskId,
            Request = Request,
            RequestHash = RequestHash,
            Prepared = Prepared,
            PreparedHash = PreparedHash,
            AcceptedAt = AcceptedAt,
            CreatedAt = CreatedAt
        };
    }

    internal sealed record Outcome(int Version, Guid Id, string RequestHash, string Disposition,
        bool ProcessorReturned, string? ReturnedResult, TaskFacts Task, Guid? SelectedChildLaunchIntentId,
        RecipeFilePublication[] Publications,
        [property: JsonPropertyName("canonicalOperations")] StructuredRecipeOperation[] StructuredOperations,
        ChildFacts? ChildCommand = null);

    internal static TaskFacts Observe(WorkflowTask task) => new(task.TaskId, task.InstanceId, task.TaskName,
        task.ProcessorName, task.Payload, task.Status, task.DependsOn, task.RetryCount, task.ScheduledAt,
        task.ErrorMessage, task.StackTrace, task.Result, task.ChildLaunchIntentId, task.ResetIntentId, task.CreatedAt, task.UpdatedAt);

    internal static ChildFacts Observe(WorkflowChildIntent child) => new(child.Id, child.ParentTaskId,
        child.Request, child.RequestHash, child.Prepared, child.PreparedHash, child.AcceptedAt, child.CreatedAt);

    internal static string Hash(string value) => Convert.ToHexString(SHA256.HashData(
        Encoding.UTF8.GetBytes(StructuredRecipeContentStore.NormalizeJson(value))));

    internal static (string RequestJson, string RequestHash) SerializeRequest(
        Guid id, WorkflowTask task, WorkflowInstance parent)
    {
        var request = JsonSerializer.Serialize(new Request(1, id, parent.WorkflowId, parent.Parameters,
            parent.RecipePublicationCapture, parent.Status, Observe(task)), Json);
        return (request, Hash(request));
    }

    internal static (string OutcomeJson, string OutcomeHash) SerializeOutcome(
        Guid attemptId,
        string requestHash,
        string disposition,
        bool processorReturned,
        string? returnedResult,
        WorkflowTask task,
        Guid? childLaunchIntentId,
        RecipeFilePublication[] publications,
        StructuredRecipeOperation[] operations,
        WorkflowChildIntent? childCommand)
    {
        var outcome = JsonSerializer.Serialize(new Outcome(
            task.ProcessorName == "SyncRecipe" ? 3 : 2,
            attemptId,
            requestHash,
            disposition,
            processorReturned,
            returnedResult,
            Observe(task),
            childLaunchIntentId,
            publications,
            operations,
            childCommand is null ? null : Observe(childCommand)), Json);
        return (outcome, Hash(outcome));
    }

    internal static T ReadObservation<T>(string raw, JsonSerializerOptions? options = null)
    {
        using var document = JsonDocument.Parse(raw);
        ValidateUniqueProperties(document.RootElement);
        return document.RootElement.Deserialize<T>(options ?? Json)
            ?? throw new InvalidDataException("Original processor observation is absent.");
    }

    private static void ValidateUniqueProperties(JsonElement value)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            var names = new HashSet<string>(StringComparer.Ordinal);
            foreach (var property in value.EnumerateObject())
            {
                if (!names.Add(property.Name)) throw new InvalidDataException("Duplicate processor observation.");
                ValidateUniqueProperties(property.Value);
            }
        }
        else if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray()) ValidateUniqueProperties(item);
        }
    }

    internal static (Request Request, Outcome? Outcome) ValidateAttempt(WorkflowProcessorAttempt attempt)
    {
        var request = ValidateRequest(attempt);
        if (attempt.Outcome is null)
        {
            Require(attempt.OutcomeHash is null && attempt.ObservedAt is null);
            return (request, null);
        }

        var outcome = ValidateOutcome(attempt, request);
        ValidateChildCommand(attempt.Outcome, request, outcome);
        ValidatePublications(attempt, request, outcome);
        ValidateProcessorReceipt(request, outcome);
        ValidateStructuredOperations(attempt, request, outcome);
        return (request, outcome);
    }

    internal static WorkflowTask BuildRetainedTask(Request request)
    {
        var task = request.Task;
        return new()
        {
            TaskId = task.TaskId,
            InstanceId = task.InstanceId,
            TaskName = task.TaskName,
            ProcessorName = task.ProcessorName,
            Payload = task.Payload,
            DependsOn = task.DependsOn,
            ResetIntentId = task.ResetIntentId,
            ChildLaunchIntentId = task.ChildLaunchIntentId
        };
    }

    internal static FoodVocabularyReference[] ExtractVocabularyReferences(Request request, Outcome? outcome)
    {
        if (outcome is null) return [];

        var references = new List<FoodVocabularyReference>();
        references.AddRange(outcome.StructuredOperations.SelectMany(StructuredRecipeContentStore.VocabularyReferences));
        if (outcome.ChildCommand is { } child)
            references.AddRange(WorkflowOrchestrator.VocabularyReferences(child.Restore(), [BuildRetainedTask(request)]));
        return references.Distinct().ToArray();
    }

    private static void Require([DoesNotReturnIf(false)] bool condition)
    {
        if (!condition) throw new InvalidDataException("Processor history is inconsistent.");
    }

    private static Request ValidateRequest(WorkflowProcessorAttempt attempt)
    {
        var request = ReadObservation<Request>(attempt.Request);
        Require(request.Version == 1 && request.Id != Guid.Empty && request.Id == attempt.Id
            && request.Task is not null && request.Task.TaskId == attempt.TaskId && request.Task.InstanceId == attempt.InstanceId
            && attempt.TaskId != Guid.Empty && attempt.InstanceId != Guid.Empty && attempt.CreatedAt != default
            && !string.IsNullOrWhiteSpace(request.WorkflowId) && request.Task.DependsOn is not null
            && request.Task.Status == Models.TaskStatus.Pending && request.Task.RetryCount >= 0
            && !string.IsNullOrWhiteSpace(request.Task.ProcessorName) && attempt.RequestHash == Hash(attempt.Request));
        return request;
    }

    private static Outcome ValidateOutcome(WorkflowProcessorAttempt attempt, Request request)
    {
        var outcome = ReadObservation<Outcome>(attempt.Outcome!);
        Require(outcome.Version is 1 or 2 or 3 && (outcome.Version != 3 || request.Task.ProcessorName == "SyncRecipe")
            && outcome.Id == attempt.Id && outcome.RequestHash == attempt.RequestHash
            && outcome.Task is not null && outcome.Task.TaskId == request.Task.TaskId
            && outcome.Task.InstanceId == request.Task.InstanceId && outcome.Task.TaskName == request.Task.TaskName
            && outcome.Task.ProcessorName == request.Task.ProcessorName && outcome.Task.Payload == request.Task.Payload
            && outcome.Task.ResetIntentId == request.Task.ResetIntentId && outcome.Task.CreatedAt == request.Task.CreatedAt
            && outcome.Task.DependsOn is not null && outcome.Task.DependsOn.SequenceEqual(request.Task.DependsOn)
            && outcome.Publications is not null && outcome.StructuredOperations is not null
            && attempt.OutcomeHash == Hash(attempt.Outcome!) && attempt.ObservedAt is not null);
        Require(outcome.Disposition switch
        {
            "succeeded" => outcome.ProcessorReturned && outcome.Task.Status == Models.TaskStatus.Completed
                && outcome.Task.RetryCount == request.Task.RetryCount,
            "retry" => !outcome.ProcessorReturned && outcome.Task.Status == Models.TaskStatus.Pending
                && outcome.Task.RetryCount == request.Task.RetryCount + 1,
            "failed" => !outcome.ProcessorReturned && outcome.Task.Status == Models.TaskStatus.Failed
                && outcome.Task.RetryCount == request.Task.RetryCount,
            "deferred" => !outcome.ProcessorReturned
                && (outcome.Task.Status is Models.TaskStatus.WaitingForBatch or Models.TaskStatus.Pending)
                && outcome.Task.RetryCount == request.Task.RetryCount,
            _ => false
        });
        Require((outcome.ProcessorReturned || outcome.ReturnedResult is null)
            && outcome.Task.Result == (outcome.ReturnedResult ?? request.Task.Result));
        return outcome;
    }

    private static void ValidateChildCommand(string rawOutcome, Request request, Outcome outcome)
    {
        if (outcome.Version == 1)
        {
            Require(outcome.ChildCommand is null);
            return;
        }

        using var raw = JsonDocument.Parse(rawOutcome);
        Require(raw.RootElement.TryGetProperty("childCommand", out _)
            && (outcome.SelectedChildLaunchIntentId is null) == (outcome.ChildCommand is null)
            && (request.Task.ChildLaunchIntentId is null
                || request.Task.ChildLaunchIntentId == outcome.SelectedChildLaunchIntentId));
        WorkflowInstance? originalChild = null;
        if (outcome.ChildCommand is { } command)
        {
            Require(command.Id == outcome.SelectedChildLaunchIntentId);
            originalChild = WorkflowOrchestrator.ValidateOriginalChildCommand(command.Restore(), new WorkflowTask
            {
                TaskId = request.Task.TaskId,
                InstanceId = request.Task.InstanceId,
                ProcessorName = request.Task.ProcessorName,
                Payload = request.Task.Payload,
                ResetIntentId = request.Task.ResetIntentId
            });
        }
        if (outcome.ProcessorReturned && request.Task.ProcessorName is "StartWorkflow" or "QueueRecipeSearchIndex")
        {
            Require(outcome.ChildCommand is null || outcome.ChildCommand.AcceptedAt is not null);
            if (request.Task.ProcessorName == "StartWorkflow")
                Processors.WorkflowProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult, originalChild);
            else
                Processors.QueueRecipeSearchIndexProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult, originalChild);
        }
    }

    private static void ValidatePublications(WorkflowProcessorAttempt attempt, Request request, Outcome outcome)
    {
        var publications = new HashSet<Guid>();
        foreach (var publication in outcome.Publications)
        {
            Require(publication is not null && publication.OperationId == attempt.TaskId
                && publication.RecipeId != Guid.Empty && publications.Add(publication.RecipeId)
                && publication.CreatedAt != default);
            ValidateRecipeAssociation(request, publication.RecipeId);
        }
    }

    private static void ValidateProcessorReceipt(Request request, Outcome outcome)
    {
        if (!outcome.ProcessorReturned) return;

        Guid? recipeId = request.Task.ProcessorName switch
        {
            "ConvertPdf" => Processors.PdfConversionProcessor.ValidateOriginalHistory(request.Task.Payload),
            "RecipeReady" => Processors.RecipeReadyProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult),
            "FetchUrlContent" => Agents.WebAcquisitionAgent.ValidateOriginalHistory(request.Task.Payload),
            "ExtractRecipe" or "SynthesizeRecipe" => Agents.RecipeAgentSupport.ValidateExtractionOrSynthesisHistory(request.Task.Payload, outcome.ReturnedResult),
            "GenerateDescription" => Agents.RecipeAgentSupport.ValidateOriginalHistory(request.Task.Payload),
            "GenerateHero" => Agents.RecipeHeroAgent.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult),
            "CompleteRecipeImportReport" => Processors.CompleteRecipeImportReportProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult, request.Task.InstanceId),
            "CategorizeIngredients" => Processors.CategorizeIngredientsProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult),
            "CategorizeRecipe" => Processors.CategorizeRecipeProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult),
            "ClassifyRecipeVegetarian" => ValidateClassifyVegetarianHistory(request.Task.Payload, outcome.ReturnedResult),
            "SyncRecipe" => Processors.SyncRecipeProcessor.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult),
            "IndexRecipeSearch" => SearchIndexWorkflow.ValidateOriginalHistory(request.Task.Payload, outcome.ReturnedResult, request.Parameters),
            _ => null
        };

        if (request.Task.ProcessorName is "ExportRecipes" or "ImportRecipes")
            ValidatePortabilityReceipt(request.Task.Payload, outcome.ReturnedResult);

        if (recipeId is { } id)
            ValidateRecipeAssociation(request, id);
    }

    private static Guid ValidateClassifyVegetarianHistory(string? payload, string? returned)
    {
        var payloadElement = ReadObservation<JsonElement>(payload ?? "null");
        if (payloadElement.ValueKind != JsonValueKind.Object
            || !payloadElement.TryGetProperty("recipeId", out var payloadRecipe)
            || payloadRecipe.ValueKind != JsonValueKind.String
            || !payloadRecipe.TryGetGuid(out var recipeId)
            || recipeId == Guid.Empty)
            throw new InvalidDataException("Original vegetarian classification invocation does not contain recipeId.");

        var result = ReadObservation<JsonElement>(returned ?? "null");
        if (result.ValueKind != JsonValueKind.Object
            || !result.TryGetProperty("recipeId", out var recipe) || recipe.ValueKind != JsonValueKind.String
            || !recipe.TryGetGuid(out var observedRecipe) || observedRecipe != recipeId
            || !result.TryGetProperty("outcome", out var outcome) || outcome.ValueKind != JsonValueKind.String)
            throw new InvalidDataException("Original vegetarian classification receipt differs from its invocation.");

        var hasFact = result.TryGetProperty("isVegetarian", out var fact);
        var valid = outcome.GetString() switch
        {
            "classified" => hasFact && fact.ValueKind is JsonValueKind.True or JsonValueKind.False,
            "not-found" or "unknown-no-ingredients" or "unknown-insufficient-ingredients" => !hasFact,
            _ => false
        };
        if (!valid) throw new InvalidDataException("Original vegetarian classification outcome is inconsistent.");
        return recipeId;
    }

    private static void ValidatePortabilityReceipt(string? payload, string? returnedResult)
    {
        Require(!string.IsNullOrWhiteSpace(payload));
        using var payloadDoc = JsonDocument.Parse(payload!);
        Require(payloadDoc.RootElement.TryGetProperty("exportId", out var exportProp)
            && exportProp.ValueKind == JsonValueKind.String
            && Management.RecipeLibraryExportService.IsValidExportId(exportProp.GetString()));
        var exportId = exportProp.GetString()!;

        if (!string.IsNullOrWhiteSpace(returnedResult))
        {
            using var resultDoc = JsonDocument.Parse(returnedResult);
            Require(resultDoc.RootElement.ValueKind == JsonValueKind.Object);
            if (resultDoc.RootElement.TryGetProperty("exportId", out var retExport))
                Require(retExport.ValueKind == JsonValueKind.String && string.Equals(retExport.GetString(), exportId, StringComparison.Ordinal));
        }
    }

    private static void ValidateStructuredOperations(WorkflowProcessorAttempt attempt, Request request, Outcome outcome)
    {
        var operations = new HashSet<Guid>();
        foreach (var operation in outcome.StructuredOperations)
        {
            Require(operation is not null && operation.OperationId == attempt.TaskId
                && operation.RecipeId != Guid.Empty && operations.Add(operation.RecipeId)
                && operation.CreatedAt != default && operation.InputHash is { Length: 64 }
                && operation.InputHash.All(Uri.IsHexDigit));
            ValidateRecipeAssociation(request, operation.RecipeId);
            var result = StructuredRecipeContentStore.ReadValidatedRetainedResult(operation);
            Require(result.Content is not null && result.CreatedIds is not null);
            StructuredRecipeContentStore.ValidateContent(result.Content);
            var ids = result.Content.IngredientLines.Select(x => x.Id)
                .Concat(result.Content.InstructionSections.Select(x => x.Id))
                .Concat(result.Content.InstructionSections.SelectMany(x => x.Steps).Select(x => x.Id)).ToHashSet();
            Require(result.CreatedIds.All(x => !string.IsNullOrWhiteSpace(x.Key) && ids.Contains(x.Value))
                && result.CreatedIds.Values.Distinct().Count() == result.CreatedIds.Count);
        }
    }

    private static void ValidateRecipeAssociation(Request request, Guid recipeId)
    {
        var parameters = ReadObservation<Dictionary<string, string>>(request.Parameters ?? "null");
        if (!parameters.TryGetValue("recipeId", out var recipe)
            || !Guid.TryParse(recipe, out var declared) || declared != recipeId)
            throw new InvalidDataException("Original processor recipe association differs from its journal.");
    }
}
