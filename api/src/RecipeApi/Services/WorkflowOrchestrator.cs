using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;
using WorkflowStatus = RecipeApi.Models.WorkflowStatus;

namespace RecipeApi.Services;

public class InvalidWorkflowException(string message) : Exception(message);

public class WorkflowOrchestrator(IClock clock, WorkflowRepository workflowRepository, RecipeDbContext dbContext) : IWorkflowOrchestrator
{
    private readonly RecipeDbContext _dbContext = dbContext;
    private readonly WorkflowDefinitionValidator _definitionValidator = new();
    private WorkflowLaunchIntentCoordinator? _launchCoordinator;
    private WorkflowChildIntentCoordinator? _childCoordinator;

    private WorkflowLaunchIntentCoordinator LaunchCoordinator =>
        _launchCoordinator ??= new(clock, _dbContext, GetDefinitionAsync, CommitAsync);

    private WorkflowChildIntentCoordinator ChildCoordinator =>
        _childCoordinator ??= new(clock, _dbContext, GetDefinitionAsync);

    public async Task<WorkflowDefinition> GetDefinitionAsync(string workflowId)
    {
        var yaml = await workflowRepository.GetWorkflowYamlAsync(workflowId);
        return _definitionValidator.DeserializeAndValidate(workflowId, yaml);
    }

    public async Task<WorkflowInstance> TriggerAsync(
        string workflowId,
        Dictionary<string, string> parameters,
        DateTimeOffset? scheduledAt = null)
        => await AcceptAsync(workflowId, parameters, scheduledAt);

    public async Task<WorkflowInstance> TriggerImportAsync(Guid instanceId, Guid recipeId,
        string workflowId, Dictionary<string, string> parameters)
    {
        if (instanceId == Guid.Empty || recipeId == Guid.Empty
            || workflowId is not ("url-import" or "recipe-import")
            || !parameters.TryGetValue("recipeId", out var recipe) || !Guid.TryParse(recipe, out var id) || id != recipeId)
            throw new ArgumentException("Import acceptance requires matching recipe and workflow identities.");
        return await AcceptAsync(workflowId, parameters, null, instanceId, recipeId, requireReportFeedback: false);
    }

    public async Task<WorkflowInstance> PrepareReportAsync(Guid instanceId, string workflowId, Dictionary<string, string> parameters)
    {
        var definition = await GetDefinitionAsync(workflowId);
        var instance = ConstructInstance(workflowId, definition, parameters, clock.UtcNow);
        instance.Id = instanceId;
        foreach (var task in instance.Tasks) task.InstanceId = instanceId;
        return instance;
    }

    public async Task<WorkflowInstance> TriggerReportAsync(Guid instanceId, Guid recipeId,
        string workflowId, Dictionary<string, string> parameters)
    {
        if (instanceId == Guid.Empty || recipeId == Guid.Empty)
            throw new ArgumentException("Report acceptance requires recipe and workflow identities.");
        return await AcceptAsync(workflowId, parameters, null, instanceId, recipeId);
    }

    public Task<int> ReconcileLaunchesAsync(CancellationToken ct = default)
        => LaunchCoordinator.ReconcileLaunchesAsync(ct);

    public Task<WorkflowInstance?> ResumeChildAsync(WorkflowTask parent, CancellationToken ct = default)
        => ChildCoordinator.ResumeChildAsync(parent, ct);

    public Task<WorkflowInstance> TriggerChildAsync(WorkflowTask parent, string workflowId,
        Dictionary<string, string> parameters, DateTimeOffset? scheduledAt = null, CancellationToken ct = default)
        => ChildCoordinator.TriggerChildAsync(parent, workflowId, parameters, scheduledAt, ct);

    public static FoodVocabularyReference[] VocabularyReferences(WorkflowLaunchIntent intent)
        => WorkflowLaunchIntentCoordinator.VocabularyReferences(intent);

    internal static WorkflowInstance ConstructInstance(string workflowId, WorkflowDefinition definition,
        Dictionary<string, string> parameters, DateTimeOffset now, DateTimeOffset? scheduledAt = null)
        => WorkflowDefinitionValidator.ConstructInstance(workflowId, definition, parameters, now, scheduledAt);

    internal static WorkflowInstance? ValidateOriginalChildCommand(WorkflowChildIntent intent, WorkflowTask parent)
        => WorkflowChildHistoryReader.ValidateOriginalChildCommand(intent, parent);

    internal static FoodVocabularyReference[] VocabularyReferences(WorkflowChildIntent intent,
        IReadOnlyList<WorkflowTask> parentObservations)
        => WorkflowChildHistoryReader.VocabularyReferences(intent, parentObservations);

    private async Task<WorkflowInstance> AcceptAsync(string workflowId, Dictionary<string, string> parameters,
        DateTimeOffset? scheduledAt, Guid? instanceId = null, Guid? reportRecipeId = null, bool requireReportFeedback = true)
    {
        parameters = new(parameters);
        if (instanceId is { } savedId)
            await WorkflowLifecycle.RequireActiveIdentityAsync(_dbContext, savedId);
        if (reportRecipeId is not null && requireReportFeedback)
        {
            var intent = await _dbContext.RecipeRepairIntents.AsNoTracking().SingleOrDefaultAsync(x => x.Id == instanceId)
                ?? throw new InvalidDataException("Original repair intent is missing.");
            if (intent.RecipeId != reportRecipeId) throw new InvalidDataException("Repair recipe differs.");
            var original = RecipeReportRepairIntent.Initialize(intent, workflowId, parameters);
            return await CommitAsync(original, reportRecipeId, requireReportFeedback);
        }
        return await LaunchCoordinator.AcceptOriginalLaunchAsync(instanceId ?? Guid.NewGuid(), workflowId, parameters,
            scheduledAt, reportRecipeId);
    }

    private async Task<WorkflowInstance> CommitAsync(WorkflowInstance instance, Guid? reportRecipeId, bool requireReportFeedback,
        WorkflowLaunchIntent? launch = null)
    {
        await using var transaction = await _dbContext.Database.BeginTransactionAsync();
        try
        {
            await WorkflowLifecycle.LockIdentityAsync(_dbContext, instance.Id);
            await WorkflowLifecycle.RequireActiveIdentityAsync(_dbContext, instance.Id);
            if (launch is not null)
            {
                await _dbContext.Entry(launch).ReloadAsync();
                await LaunchCoordinator.RequireLaunchRecoveryOperationAsync(launch);
                WorkflowLaunchIntentCoordinator.ValidateOriginalLaunch(launch, instance);
                var actual = await _dbContext.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
                    .SingleOrDefaultAsync(x => x.Id == instance.Id);
                if (actual is not null)
                {
                    await LaunchCoordinator.RequireLaunchRecoveryOperationAsync(launch);
                    WorkflowLaunchIntentCoordinator.ValidateOriginalLaunch(launch, actual);
                    if (launch.AcceptedAt is null) throw new InvalidDataException("Launch has no acceptance receipt.");
                    await transaction.CommitAsync();
                    return actual;
                }
                if (launch.AcceptedAt is not null) throw new InvalidDataException("Accepted launch history is absent; it cannot execute again.");
                launch.AcceptedAt = clock.UtcNow;
            }
            if (reportRecipeId is { } recipeId)
            {
                // Link the exact persisted feedback before the child can become
                // visible to a worker. Reload after the lock, never a stale tracked report.
                if (_dbContext.Database.IsNpgsql())
                    await _dbContext.Database.ExecuteSqlAsync($"SELECT recipe_id FROM recipe_import_reports WHERE recipe_id = {recipeId} FOR UPDATE");
                var report = await _dbContext.RecipeImportReports.SingleOrDefaultAsync(x => x.RecipeId == recipeId);
                if (report is not null) await _dbContext.Entry(report).ReloadAsync();
                if (requireReportFeedback)
                {
                    if (report?.RepairIntentId != instance.Id) throw new InvalidDataException("Repair intent is no longer selected by this report.");
                    RecipeImportReportService.AssociateLaunch(report, instance, clock.UtcNow);
                }
                else if (report is not null)
                    RecipeImportReportService.AssociateManualImport(report, instance.Id, clock.UtcNow);
            }
            _dbContext.WorkflowInstances.Add(instance);
            await _dbContext.SaveChangesAsync();
            await transaction.CommitAsync();
        }
        catch
        {
            // Dispose before independent readback, including a lost commit reply.
            await transaction.DisposeAsync();
            if (launch is not null)
            {
                await LaunchCoordinator.ReloadLaunchAttemptAsync(instance, launch, reportRecipeId);
                var actual = await _dbContext.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
                    .SingleOrDefaultAsync(x => x.Id == instance.Id);
                if (actual is not null)
                {
                    WorkflowLaunchIntentCoordinator.ValidateOriginalLaunch(launch, actual);
                    if (launch.AcceptedAt is not null) return actual;
                }
            }
            throw;
        }

        return instance;
    }

    public async Task<WorkflowInstance?> InitializeUrlCaptureAsync(Guid instanceId, CancellationToken ct = default)
    {
        var pending = await _dbContext.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
            .SingleOrDefaultAsync(x => x.Id == instanceId, ct);
        WorkflowInstance? prepared = null;
        if (pending is not null && UrlCaptureInitialization.IsPending(pending))
        {
            var definition = await GetDefinitionAsync(pending.WorkflowId);
            var parameters = JsonSerializer.Deserialize<Dictionary<string, string>>(pending.Parameters!)!;
            prepared = ConstructInstance(pending.WorkflowId, definition, parameters, clock.UtcNow);
            prepared.Id = instanceId;
            foreach (var task in prepared.Tasks) task.InstanceId = instanceId;
        }
        await using var transaction = await _dbContext.Database.BeginTransactionAsync(ct);
        var instance = await UrlCaptureInitialization.LoadLockedAsync(_dbContext, instanceId, ct);
        if (instance is null || !UrlCaptureInitialization.IsPending(instance))
        {
            await transaction.CommitAsync(ct);
            return instance;
        }

        if (prepared is null) throw new InvalidWorkflowException("URL initialization is unavailable.");
        if (prepared.Tasks.Count == 0)
            throw new InvalidWorkflowException("URL import must contain acquisition work.");
        _dbContext.WorkflowTasks.RemoveRange(instance.Tasks);
        instance.Tasks.Clear();
        var now = clock.UtcNow;
        if (StructuredRecipeContentStore.NormalizeJson(instance.Parameters) != StructuredRecipeContentStore.NormalizeJson(pending!.Parameters))
            throw new InvalidWorkflowException("URL initialization inputs changed during capture.");
        foreach (var task in prepared.Tasks) instance.Tasks.Add(task);
        _dbContext.WorkflowTasks.AddRange(instance.Tasks);
        instance.Status = WorkflowStatus.Pending;
        instance.UpdatedAt = now;
        await _dbContext.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return instance;
    }

    public async Task<WorkflowInstance?> InitializeRecipeFollowupAsync(Guid instanceId, CancellationToken ct = default)
    {
        var pending = await _dbContext.WorkflowInstances.AsNoTracking().Include(x => x.Tasks)
            .SingleOrDefaultAsync(x => x.Id == instanceId, ct);
        WorkflowInstance? prepared = null;
        if (pending is not null && RecipeFollowupInitialization.IsPending(pending))
        {
            var definition = await GetDefinitionAsync(pending.WorkflowId);
            var parameters = JsonSerializer.Deserialize<Dictionary<string, string>>(pending.Parameters!)!;
            prepared = ConstructInstance(pending.WorkflowId, definition, parameters, clock.UtcNow);
            prepared.Id = instanceId;
            foreach (var task in prepared.Tasks) task.InstanceId = instanceId;
        }
        await using var transaction = await _dbContext.Database.BeginTransactionAsync(ct);
        var instance = await UrlCaptureInitialization.LoadLockedAsync(_dbContext, instanceId, ct);
        if (instance is null || !RecipeFollowupInitialization.IsPending(instance))
        {
            await transaction.CommitAsync(ct);
            return instance;
        }

        if (prepared is null) throw new InvalidWorkflowException("Recipe follow-up initialization is unavailable.");
        if (prepared.Tasks.Count == 0)
            throw new InvalidWorkflowException("Recipe follow-up must contain work.");
        _dbContext.WorkflowTasks.RemoveRange(instance.Tasks);
        instance.Tasks.Clear();
        var now = clock.UtcNow;
        if (StructuredRecipeContentStore.NormalizeJson(instance.Parameters) != StructuredRecipeContentStore.NormalizeJson(pending!.Parameters))
            throw new InvalidWorkflowException("Recipe follow-up initialization inputs changed during capture.");
        foreach (var task in prepared.Tasks) instance.Tasks.Add(task);
        _dbContext.WorkflowTasks.AddRange(instance.Tasks);
        instance.Status = WorkflowStatus.Pending;
        instance.UpdatedAt = now;
        await _dbContext.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);
        return instance;
    }
}
