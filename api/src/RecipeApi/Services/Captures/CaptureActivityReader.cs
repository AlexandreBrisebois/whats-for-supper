using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.Ai;

namespace RecipeApi.Services.Captures;

[method: ActivatorUtilitiesConstructor]
public sealed class CaptureActivityReader(RecipeDbContext db, IAiCapabilityService aiCapability)
{
    public CaptureActivityReader(RecipeDbContext db)
        : this(db, ActiveAiCapabilityService.Instance)
    {
    }
    internal static readonly HashSet<string> CaptureWorkflowIds =
        new(StringComparer.OrdinalIgnoreCase) { "url-import", "recipe-import", "goto-synthesis" };

    public async Task<List<CaptureFailureDto>> GetActiveFailuresAsync(CancellationToken ct = default)
    {
        var instances = await db.WorkflowInstances
            .AsNoTracking()
            .Include(i => i.Tasks)
            .Where(i => (i.Status == WorkflowStatus.Paused || i.Status == WorkflowStatus.Failed)
                        && CaptureWorkflowIds.Contains(i.WorkflowId)
                        && i.Tasks.Any(t => t.Status == Models.TaskStatus.Failed))
            .OrderByDescending(i => i.UpdatedAt)
            .ToListAsync(ct);

        var recipeIds = instances
            .Select(i => TryGetRecipeId(i.Parameters))
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .Distinct()
            .ToList();

        var recipes = await db.Recipes
            .AsNoTracking()
            .IgnoreQueryFilters()
            .Where(r => recipeIds.Contains(r.Id))
            .ToDictionaryAsync(r => r.Id, ct);

        return instances.Select(instance =>
        {
            var failedTask = GetFailedTask(instance);
            var recipeId = TryGetRecipeId(instance.Parameters);
            recipes.TryGetValue(recipeId ?? Guid.Empty, out var recipe);

            return new CaptureFailureDto
            {
                Id = instance.Id,
                WorkflowInstanceId = instance.Id,
                RecipeId = recipeId,
                FamilyMemberId = recipe?.AddedBy,
                SourceWorkflowId = instance.WorkflowId,
                SourceType = ResolveSourceType(instance.WorkflowId),
                PreviewText = ResolvePreviewText(instance.WorkflowId, instance.Parameters, recipe),
                FriendlyReason = ResolveFriendlyReason(instance, failedTask),
                FailureCode = ResolveFailureCode(instance, failedTask),
                FailedStep = failedTask?.TaskName,
                Status = "failed",
                RetryCount = failedTask?.RetryCount ?? 0,
                IsReady = recipe?.IsReady ?? false,
                CreatedAt = instance.CreatedAt,
                LastFailedAt = failedTask?.UpdatedAt ?? instance.UpdatedAt,
            };
        }).ToList();
    }

    public async Task<CaptureFailureDetailsDto?> GetFailureDetailsAsync(Guid workflowInstanceId, CancellationToken ct = default)
    {
        var instance = await db.WorkflowInstances
            .AsNoTracking()
            .Include(i => i.Tasks)
            .FirstOrDefaultAsync(i => i.Id == workflowInstanceId, ct);

        if (instance is null || !IsFailedCapture(instance))
            return null;

        var failedTask = GetFailedTask(instance);
        return new CaptureFailureDetailsDto
        {
            WorkflowInstanceId = instance.Id,
            RecipeId = TryGetRecipeId(instance.Parameters),
            SourceWorkflowId = instance.WorkflowId,
            SourceType = ResolveSourceType(instance.WorkflowId),
            FailedStep = failedTask?.TaskName,
            FriendlyReason = ResolveFriendlyReason(instance, failedTask),
            ErrorMessage = failedTask?.ErrorMessage,
            StackTrace = failedTask?.StackTrace,
            RetryCount = failedTask?.RetryCount ?? 0,
            LastFailedAt = failedTask?.UpdatedAt ?? instance.UpdatedAt,
        };
    }

    public async Task<List<CaptureActivityItemDto>> GetActivityAsync(CancellationToken ct = default)
    {
        var instances = await db.WorkflowInstances
            .AsNoTracking()
            .Where(i => CaptureWorkflowIds.Contains(i.WorkflowId)
                        && i.Status != WorkflowStatus.Completed)
            .OrderByDescending(i => i.UpdatedAt)
            .Select(i => new ActivityInstanceProjection(
                i.Id,
                i.WorkflowId,
                i.Status,
                i.Parameters,
                i.UpdatedAt,
                i.Tasks.Select(t => new ActivityTaskProjection(
                    t.TaskName,
                    t.ProcessorName,
                    t.Status,
                    t.RetryCount,
                    t.ErrorMessage,
                    t.CreatedAt,
                    t.UpdatedAt)).ToList()))
            .ToListAsync(ct);

        var workflowRecipeIds = instances
            .Select(i => TryGetRecipeId(i.Parameters))
            .Where(id => id.HasValue)
            .Select(id => id!.Value)
            .ToHashSet();

        var searchDocs = await db.RecipeSearchDocuments
            .AsNoTracking()
            .Where(d => d.Recipe != null
                        && d.Recipe.DeletedAt == null
                        && d.Recipe.IsReady
                        && (d.IndexStatus != "ready" || d.EmbeddingStatus != "ready"))
            .OrderByDescending(d => d.Recipe!.UpdatedAt)
            .Select(d => new ActivitySearchDocProjection(
                d.RecipeId,
                d.IndexStatus,
                d.EmbeddingStatus,
                d.LastIndexedAt,
                d.Recipe!.Name,
                d.Recipe.SourceUrl,
                d.Recipe.ImageCount,
                d.Recipe.UpdatedAt))
            .ToListAsync(ct);

        var allRecipeIds = workflowRecipeIds
            .Concat(searchDocs.Select(d => d.RecipeId))
            .Distinct()
            .ToList();

        var recipes = workflowRecipeIds.Count == 0
            ? new Dictionary<Guid, ActivityRecipeProjection>()
            : await db.Recipes
                .AsNoTracking()
                .Where(r => workflowRecipeIds.Contains(r.Id) && r.DeletedAt == null)
                .Select(r => new ActivityRecipeProjection(r.Id, r.Name, r.SourceUrl, r.IsReady, r.ImageCount))
                .ToDictionaryAsync(r => r.Id, ct);

        var searchDocByRecipeId = searchDocs.ToDictionary(d => d.RecipeId);

        var duplicateRecipeIds = allRecipeIds.Count == 0
            ? []
            : (await db.RecipeImportReports
                .AsNoTracking()
                .Where(r => allRecipeIds.Contains(r.RecipeId))
                .Select(r => new { r.RecipeId, r.Reasons })
                .ToListAsync(ct))
                .Where(r => r.Reasons.Contains("duplicate"))
                .Select(r => r.RecipeId)
                .ToHashSet();

        var batchSubstates = await CaptureBatchActivityProjector.ReadSubstatesAsync(db, instances.Select(i => i.Id).ToList(), ct);

        var items = new List<CaptureActivityItemDto>();
        var coveredRecipeIds = new HashSet<Guid>();

        foreach (var instance in instances)
        {
            var recipeId = TryGetRecipeId(instance.Parameters);
            ActivityRecipeProjection? recipe = null;
            if (recipeId.HasValue)
                recipes.TryGetValue(recipeId.Value, out recipe);

            var previewText = ResolvePreviewText(instance.WorkflowId, instance.Parameters, recipe?.Name, recipe?.SourceUrl);
            var isReady = recipe?.IsReady ?? false;
            var isDuplicate = recipeId.HasValue && duplicateRecipeIds.Contains(recipeId.Value);

            if (IsFailedCapture(instance))
            {
                var failedTask = GetFailedTask(instance);
                if (recipeId.HasValue) coveredRecipeIds.Add(recipeId.Value);
                items.Add(new CaptureActivityItemDto
                {
                    Id = instance.Id,
                    WorkflowInstanceId = instance.Id,
                    RecipeId = recipeId,
                    Stage = "failed",
                    ImageCount = recipe?.ImageCount ?? 0,
                    Title = ResolveTitle(recipe is not null, recipe?.Name, isReady, previewText),
                    SourceWorkflowId = instance.WorkflowId,
                    SourceType = ResolveSourceType(instance.WorkflowId),
                    StepName = failedTask?.TaskName,
                    StepLabel = CaptureFailureReasonMapper.ToStepLabel(failedTask?.TaskName),
                    PreviewText = previewText,
                    FriendlyReason = ResolveFriendlyReason(instance, failedTask),
                    RetryCount = failedTask?.RetryCount ?? 0,
                    IsReady = isReady,
                    IsSuspectedDuplicate = isDuplicate,
                    UpdatedAt = failedTask?.UpdatedAt ?? instance.UpdatedAt,
                });
                continue;
            }

            if (instance.Status is WorkflowStatus.Pending or WorkflowStatus.Processing or WorkflowStatus.Paused)
            {
                var activeTask = GetActiveTask(instance);
                searchDocByRecipeId.TryGetValue(recipeId ?? Guid.Empty, out var doc);
                var stage = ResolveActiveStage(isReady, doc, aiCapability.IsActive);
                if (recipeId.HasValue) coveredRecipeIds.Add(recipeId.Value);
                var item = new CaptureActivityItemDto
                {
                    Id = instance.Id,
                    WorkflowInstanceId = instance.Id,
                    RecipeId = recipeId,
                    Stage = stage,
                    ImageCount = recipe?.ImageCount ?? 0,
                    Title = ResolveTitle(recipe is not null, recipe?.Name, isReady, previewText),
                    SourceWorkflowId = instance.WorkflowId,
                    SourceType = ResolveSourceType(instance.WorkflowId),
                    StepName = activeTask?.TaskName,
                    StepLabel = CaptureFailureReasonMapper.ToStepLabel(activeTask?.TaskName),
                    PreviewText = previewText,
                    FriendlyReason = null,
                    RetryCount = activeTask?.RetryCount ?? 0,
                    IsReady = isReady,
                    IsSuspectedDuplicate = isDuplicate,
                    UpdatedAt = instance.UpdatedAt,
                };
                if (instance.Status != WorkflowStatus.Paused && batchSubstates.TryGetValue(instance.Id, out var substate))
                    CaptureBatchActivityProjector.Apply(item, substate);
                items.Add(item);
            }
        }

        foreach (var doc in searchDocs)
        {
            if (coveredRecipeIds.Contains(doc.RecipeId))
                continue;

            var stage = ResolveSearchDocumentStage(doc.IndexStatus, doc.EmbeddingStatus, aiCapability.IsActive);
            if (stage is null)
                continue;

            items.Add(new CaptureActivityItemDto
            {
                Id = doc.RecipeId,
                WorkflowInstanceId = null,
                RecipeId = doc.RecipeId,
                Stage = stage,
                ImageCount = doc.ImageCount,
                Title = doc.RecipeName ?? string.Empty,
                SourceWorkflowId = null,
                SourceType = !string.IsNullOrWhiteSpace(doc.SourceUrl)
                    ? "url"
                    : doc.ImageCount > 0 ? "photos" : "description",
                StepName = null,
                StepLabel = null,
                PreviewText = doc.SourceUrl,
                FriendlyReason = stage == "enrichment_paused"
                    ? "Your recipe is saved and keyword-searchable, but smart search enrichment paused."
                    : null,
                RetryCount = 0,
                IsReady = true,
                IsSuspectedDuplicate = duplicateRecipeIds.Contains(doc.RecipeId),
                UpdatedAt = doc.LastIndexedAt ?? doc.RecipeUpdatedAt,
            });
        }

        return items
            .OrderBy(i => GetStagePriority(i.Stage))
            .ThenByDescending(i => i.UpdatedAt)
            .ToList();
    }

    internal static Guid? TryGetRecipeId(string? parameters)
    {
        if (string.IsNullOrWhiteSpace(parameters)) return null;

        try
        {
            using var doc = JsonDocument.Parse(parameters);
            if (doc.RootElement.TryGetProperty("recipeId", out var recipeId) ||
                doc.RootElement.TryGetProperty("RecipeId", out recipeId))
            {
                return recipeId.ValueKind == JsonValueKind.String
                    ? Guid.Parse(recipeId.GetString()!)
                    : recipeId.GetGuid();
            }
        }
        catch
        {
            return null;
        }

        return null;
    }

    private static string? TryGetStringParameter(string? parameters, string name)
    {
        if (string.IsNullOrWhiteSpace(parameters)) return null;

        try
        {
            using var doc = JsonDocument.Parse(parameters);
            return doc.RootElement.TryGetProperty(name, out var value) ? value.GetString() : null;
        }
        catch
        {
            return null;
        }
    }

    internal static bool IsFailedCapture(WorkflowInstance instance) =>
        IsFailedCapture(instance.WorkflowId, instance.Status, instance.Tasks.Any(t => t.Status == Models.TaskStatus.Failed));

    private static bool IsFailedCapture(ActivityInstanceProjection instance) =>
        IsFailedCapture(instance.WorkflowId, instance.Status, instance.Tasks.Any(t => t.Status == Models.TaskStatus.Failed));

    private static bool IsFailedCapture(string workflowId, WorkflowStatus status, bool hasFailedTask) =>
        (status == WorkflowStatus.Paused || status == WorkflowStatus.Failed)
        && CaptureWorkflowIds.Contains(workflowId)
        && hasFailedTask;

    internal static WorkflowTask? GetFailedTask(WorkflowInstance instance) =>
        instance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Failed)
            .OrderByDescending(t => t.UpdatedAt)
            .FirstOrDefault();

    private static ActivityTaskProjection? GetFailedTask(ActivityInstanceProjection instance) =>
        instance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Failed)
            .OrderByDescending(t => t.UpdatedAt)
            .FirstOrDefault();

    private static ActivityTaskProjection? GetActiveTask(ActivityInstanceProjection instance) =>
        instance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Processing)
            .OrderByDescending(t => t.UpdatedAt)
            .FirstOrDefault()
        ?? instance.Tasks
            .Where(t => t.Status == Models.TaskStatus.Pending)
            .OrderBy(t => t.CreatedAt)
            .FirstOrDefault()
        ?? instance.Tasks.FirstOrDefault(t => t.Status == Models.TaskStatus.WaitingForBatch);

    private static bool IsPendingInitialization(ActivityInstanceProjection instance) =>
        instance.Status == WorkflowStatus.Paused
        && instance.Tasks.Count == 1
        && instance.Tasks[0] is var task
        && task.Status == Models.TaskStatus.Failed
        && ((instance.WorkflowId == "url-import"
             && task.TaskName == UrlCaptureInitialization.TaskName
             && task.ProcessorName == UrlCaptureInitialization.ProcessorName)
            || (task.TaskName == RecipeFollowupInitialization.TaskName
                && task.ProcessorName == RecipeFollowupInitialization.ProcessorName));

    private static string ResolveSourceType(string workflowId) =>
        workflowId.Equals("url-import", StringComparison.OrdinalIgnoreCase)
            ? "url"
            : workflowId.Equals("goto-synthesis", StringComparison.OrdinalIgnoreCase)
                ? "description"
                : "photos";

    private static string? ResolvePreviewText(string workflowId, string? parameters, Recipe? recipe) =>
        ResolvePreviewText(workflowId, parameters, recipe?.Name, recipe?.SourceUrl);

    private static string? ResolvePreviewText(string workflowId, string? parameters, string? recipeName, string? recipeSourceUrl)
    {
        if (workflowId.Equals("goto-synthesis", StringComparison.OrdinalIgnoreCase))
        {
            return TryGetStringParameter(parameters, "description")
                   ?? (!IsPlaceholderRecipeName(recipeName) ? recipeName : null);
        }

        if (workflowId.Equals("url-import", StringComparison.OrdinalIgnoreCase))
            return TryGetStringParameter(parameters, "url") ?? recipeSourceUrl;

        return (!IsPlaceholderRecipeName(recipeName) ? recipeName : null)
               ?? TryGetStringParameter(parameters, "url")
               ?? recipeSourceUrl;
    }

    private static string ResolveTitle(bool hasRecipe, string? recipeName, bool isReady, string? previewText)
    {
        if (hasRecipe && (isReady || !IsPlaceholderRecipeName(recipeName)))
            return recipeName!;

        return previewText ?? recipeName ?? string.Empty;
    }

    private static bool IsPlaceholderRecipeName(string? name) =>
        string.IsNullOrWhiteSpace(name)
        || name.Equals("Captured Recipe", StringComparison.OrdinalIgnoreCase)
        || name.Equals("Importing Recipe", StringComparison.OrdinalIgnoreCase)
        || name.Equals("Creating Recipe...", StringComparison.OrdinalIgnoreCase);

    private static string? ResolveFailureCode(WorkflowInstance instance, WorkflowTask? failedTask) =>
        (UrlCaptureInitialization.IsPending(instance) || RecipeFollowupInitialization.IsPending(instance))
            ? null
            : CaptureFailureReasonMapper.InferFailureCode(failedTask?.ErrorMessage);

    private static string ResolveFriendlyReason(WorkflowInstance instance, WorkflowTask? failedTask) =>
        ResolveFriendlyReason(
            UrlCaptureInitialization.IsPending(instance) || RecipeFollowupInitialization.IsPending(instance),
            instance.WorkflowId,
            failedTask?.TaskName,
            failedTask?.ErrorMessage);

    private static string ResolveFriendlyReason(ActivityInstanceProjection instance, ActivityTaskProjection? failedTask) =>
        ResolveFriendlyReason(
            IsPendingInitialization(instance),
            instance.WorkflowId,
            failedTask?.TaskName,
            failedTask?.ErrorMessage);

    private static string ResolveFriendlyReason(
        bool isPendingInitialization,
        string workflowId,
        string? failedTaskName,
        string? failedErrorMessage) =>
        isPendingInitialization
            ? "Your recipe was saved, but its import has not started. Retry to start importing it."
            : CaptureFailureReasonMapper.ToFriendlyReason(
                CaptureFailureReasonMapper.InferFailureCode(failedErrorMessage),
                failedTaskName,
                workflowId);

    private static string ResolveActiveStage(bool isReady, ActivitySearchDocProjection? doc, bool aiActive)
    {
        if (!isReady) return "preparing";
        if (doc is not null)
        {
            return ResolveSearchDocumentStage(doc.IndexStatus, doc.EmbeddingStatus, aiActive) ?? "indexing";
        }
        return "indexing";
    }

    internal static string? ResolveSearchDocumentStage(string indexStatus, string embeddingStatus, bool aiActive)
    {
        if (indexStatus == "ready")
        {
            if (!aiActive) return null;
            if (embeddingStatus == "failed") return "enrichment_paused";
            if (embeddingStatus is "pending" or "indexing") return "enriching";
            return null;
        }
        if (indexStatus is "pending" or "indexing")
            return "indexing";

        return null;
    }

    private sealed record ActivityInstanceProjection(
        Guid Id,
        string WorkflowId,
        WorkflowStatus Status,
        string? Parameters,
        DateTimeOffset UpdatedAt,
        List<ActivityTaskProjection> Tasks);

    private sealed record ActivityTaskProjection(
        string TaskName,
        string ProcessorName,
        Models.TaskStatus Status,
        int RetryCount,
        string? ErrorMessage,
        DateTimeOffset CreatedAt,
        DateTimeOffset UpdatedAt);

    private sealed record ActivitySearchDocProjection(
        Guid RecipeId,
        string IndexStatus,
        string EmbeddingStatus,
        DateTimeOffset? LastIndexedAt,
        string? RecipeName,
        string? SourceUrl,
        int ImageCount,
        DateTimeOffset RecipeUpdatedAt);

    private sealed record ActivityRecipeProjection(
        Guid Id,
        string? Name,
        string? SourceUrl,
        bool IsReady,
        int ImageCount);

    private static int GetStagePriority(string stage) => stage switch
    {
        "failed" => 0,
        "preparing" => 1,
        "indexing" => 2,
        "enriching" => 3,
        "enrichment_paused" => 4,
        _ => 5,
    };
}
