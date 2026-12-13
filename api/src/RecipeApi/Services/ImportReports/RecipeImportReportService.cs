using RecipeApi.Services.Recipes;
using System.Collections.Concurrent;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;
using RecipeApi.Services.ImportReports;

namespace RecipeApi.Services;

public class RecipeImportReportService
{
    // This is intentionally in-process only; adding concurrent API replicas needs a new durability design.
    private static readonly ConcurrentDictionary<Guid, SemaphoreSlim> RecipeLocks = new();
    private static readonly HashSet<string> AllowedReasons = ["ingredients", "steps", "duplicate"];

    private readonly IClock _clock;
    private readonly RecipeDbContext _db;
    private readonly IWorkflowOrchestrator? _orchestrator;
    private readonly ILogger<RecipeImportReportService>? _logger;
    private readonly SuspectedDuplicateReportService _duplicateReports;
    private readonly RecipeImportReportLifecycleService _lifecycle;

    public RecipeImportReportService(IClock clock, RecipeDbContext db)
        : this(clock, db, null, null)
    {
    }

    public RecipeImportReportService(IClock clock, RecipeDbContext db, IWorkflowOrchestrator? orchestrator)
        : this(clock, db, orchestrator, null)
    {
    }

    public RecipeImportReportService(
        IClock clock,
        RecipeDbContext db,
        IWorkflowOrchestrator? orchestrator,
        ILogger<RecipeImportReportService>? logger)
        : this(
            clock,
            db,
            orchestrator,
            logger,
            new SuspectedDuplicateReportService(clock, db),
            new RecipeImportReportLifecycleService(clock, db))
    {
    }

    public RecipeImportReportService(
        IClock clock,
        RecipeDbContext db,
        IWorkflowOrchestrator? orchestrator,
        ILogger<RecipeImportReportService>? logger,
        SuspectedDuplicateReportService duplicateReports,
        RecipeImportReportLifecycleService lifecycle)
    {
        _clock = clock;
        _db = db;
        _orchestrator = orchestrator;
        _logger = logger;
        _duplicateReports = duplicateReports;
        _lifecycle = lifecycle;
    }

    internal static SemaphoreSlim GetRecipeLock(Guid recipeId) =>
        RecipeLocks.GetOrAdd(recipeId, _ => new SemaphoreSlim(1, 1));

    public async Task<RecipeImportReportSubmissionResponseDto> SubmitAsync(
        Guid recipeId,
        Guid familyMemberId,
        RecipeImportIssueRequest request)
    {
        var (recipe, reasons, note) = await ValidateAsync(recipeId, familyMemberId, request);
        var recipeLock = GetRecipeLock(recipeId);
        await recipeLock.WaitAsync();
        try
        {
            var report = await _db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == recipeId);
            var priorWorkflow = report?.LastWorkflowInstanceId is Guid priorWorkflowId
                ? await _db.WorkflowInstances.SingleOrDefaultAsync(workflow => workflow.Id == priorWorkflowId)
                : null;
            var active = priorWorkflow is not null && RecipeImportReportMapper.IsActive(priorWorkflow.Status);
            var matchingPriorFeedback = priorWorkflow is not null && RecipeImportReportMapper.MatchesSnapshot(priorWorkflow, reasons, note);
            var materiallyChanged = report is not null && (!report.Reasons.SequenceEqual(reasons, StringComparer.Ordinal)
                || !string.Equals(report.Note, note, StringComparison.Ordinal));

            if (active && (!matchingPriorFeedback || materiallyChanged))
                throw new RecipeImportReportActiveException("This report cannot change while re-import is active.");

            // Unchanged feedback cannot invent a repair command. Existing captured
            // commands still use their original retry/reconciliation path below.
            if (report is not null && !materiallyChanged && !active &&
                (report.Status == RecipeImportReportStatus.ReadyToReview && report.RepairIntentId is null
                    || !RecipeImportReportMapper.IsEligible(recipe, reasons, note)))
                return await ToSubmissionResponseAsync(recipe, report, false, null, false);

            RecipeRepairIntent? intent = null;
            if (RecipeImportReportMapper.IsEligible(recipe, reasons, note) && !active && !matchingPriorFeedback)
            {
                if (!materiallyChanged && report?.RepairIntentId is Guid savedId)
                    intent = await _db.RecipeRepairIntents.AsNoTracking().SingleOrDefaultAsync(x => x.Id == savedId)
                        ?? throw new InvalidDataException("Saved repair intent is missing.");
                else
                {
                    var id = Guid.NewGuid();
                    var workflowId = RecipeImportReportMapper.WorkflowIdFor(recipe);
                    var parameters = RecipeImportReportMapper.WorkflowParameters(recipe, reasons, note);
                    WorkflowInstance? prepared = null;
                    try
                    {
                        if (report is not null && !materiallyChanged)
                            throw new InvalidDataException("Historical feedback has no original repair capture.");
                        prepared = await (_orchestrator ?? throw new InvalidOperationException("Workflow orchestration is unavailable."))
                            .PrepareReportAsync(id, workflowId, parameters);
                        intent = RecipeReportRepairIntent.Create(id, recipeId, workflowId, parameters, prepared, _clock.UtcNow);
                    }
                    catch (Exception)
                    {
                        // Capture failure is retained explicitly as a non-executable
                        // command. An unchanged retry must never recapture today's state.
                        intent = RecipeReportRepairIntent.Create(id, recipeId, workflowId, parameters, null, _clock.UtcNow);
                    }
                    _db.RecipeRepairIntents.Add(intent);
                }
            }
            await PersistAsync(recipeId, familyMemberId, reasons, note, intent?.Id);
            report = await _db.RecipeImportReports.SingleAsync(entry => entry.RecipeId == recipeId);

            if (!RecipeImportReportMapper.IsEligible(recipe, reasons, note))
                return await ToSubmissionResponseAsync(recipe, report, false, null, false);

            if (active && matchingPriorFeedback)
                return await ToSubmissionResponseAsync(recipe, report, true, priorWorkflow!.Id, false);

            if (matchingPriorFeedback)
                return await ToSubmissionResponseAsync(recipe, report, false, null, false);

            return await LaunchSavedAsync(recipe, report, intent ?? throw new InvalidDataException("Original repair intent is missing."), reasons, note);
        }
        finally
        {
            recipeLock.Release();
        }
    }

    private async Task<RecipeImportReportSubmissionResponseDto> LaunchSavedAsync(Recipe recipe,
        RecipeImportReport report, RecipeRepairIntent intent, string[] reasons, string? note)
    {
        // Reuse the identity saved with feedback so a lost acknowledgement
        // can be reconciled without deleting accepted work.
        var command = RecipeReportRepairIntent.Read(intent);
        var instanceId = command.Id;
        try
        {
            var created = await (_orchestrator ?? throw new InvalidOperationException("Workflow orchestration is unavailable."))
                .TriggerReportAsync(instanceId, recipe.Id, command.WorkflowId, command.Parameters);
            return await ToSubmissionResponseAsync(recipe, report, true, created.Id, false);
        }
        catch (Exception)
        {
            var committed = await _db.WorkflowInstances.AsNoTracking().Include(x => x.Tasks).SingleOrDefaultAsync(x => x.Id == instanceId);
            var committedReport = await _db.RecipeImportReports.AsNoTracking().SingleAsync(x => x.RecipeId == recipe.Id);
            if (committed is not null || committedReport.LastWorkflowInstanceId == instanceId)
            {
                // An unavailable/inconsistent read is not evidence of rollback.
                // Do not compensate by removing an independently running child.
                if (committed is null || committedReport.LastWorkflowInstanceId != instanceId
                    || !RecipeImportReportMapper.MatchesSnapshot(committed, reasons, note))
                    throw new InvalidDataException("Report acceptance has an inconsistent committed association.");
                RecipeReportRepairIntent.ValidateAccepted(intent, committed);
                return await ToSubmissionResponseAsync(recipe, committedReport, true, instanceId, false);
            }

            // Rollback can leave the request context tracking the attempted
            // child and report update. Do not accidentally save either again.
            foreach (var entry in _db.ChangeTracker.Entries<WorkflowTask>().Where(x => x.Entity.InstanceId == instanceId).ToList())
                entry.State = EntityState.Detached;
            foreach (var entry in _db.ChangeTracker.Entries<WorkflowInstance>().Where(x => x.Entity.Id == instanceId).ToList())
                entry.State = EntityState.Detached;
            await _db.Entry(report).ReloadAsync();
            // Association and launch roll back together. There is nothing
            // to clear, and a different accepted attempt must stay intact.
            return await ToSubmissionResponseAsync(recipe, report, false, null, true);
        }
    }

    public async Task<int> ReconcilePendingAsync(CancellationToken ct = default)
    {
        var candidates = await _db.RecipeImportReports.AsNoTracking()
            .Where(x => x.RepairIntentId != null && x.LastWorkflowInstanceId == null && x.Status == RecipeImportReportStatus.Reported)
            .Select(x => x.RecipeId).ToListAsync(ct);
        var accepted = 0;
        foreach (var recipeId in candidates)
        {
            ct.ThrowIfCancellationRequested();
            var gate = GetRecipeLock(recipeId);
            await gate.WaitAsync(ct);
            try
            {
                var report = await _db.RecipeImportReports.SingleOrDefaultAsync(x => x.RecipeId == recipeId, ct);
                if (report is null) continue;
                await _db.Entry(report).ReloadAsync(ct);
                if (report.RepairIntentId is not Guid intentId || report.LastWorkflowInstanceId is not null
                    || report.Status != RecipeImportReportStatus.Reported) continue;
                var intent = await _db.RecipeRepairIntents.AsNoTracking().SingleOrDefaultAsync(x => x.Id == intentId, ct);
                if (intent is null || RecipeReportRepairIntent.Read(intent).Prepared is null) continue;
                var recipe = await _db.Recipes.AsNoTracking().SingleOrDefaultAsync(x => x.Id == recipeId, ct);
                if (recipe is null) continue;
                var response = await LaunchSavedAsync(recipe, report, intent, report.Reasons, report.Note);
                if (response.ReimportStarted && ++accepted == 10) break;
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested) { throw; }
            catch (Exception ex)
            {
                // Missing/divergent authority is retained for reconciliation;
                // it cannot be repaired by recapturing current recipe/files.
                _logger?.LogWarning(ex, "Could not reconcile original repair intent for recipe {RecipeId}", recipeId);
            }
            finally { gate.Release(); }
        }
        return accepted;
    }

    public async Task<RecipeDetailResponseDto> DeleteAsync(Guid recipeId, Guid familyMemberId)
    {
        var recipe = await RequireRecipeAndMemberAsync(recipeId, familyMemberId);
        var recipeLock = GetRecipeLock(recipeId);
        await recipeLock.WaitAsync();
        try
        {
            var report = await _db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == recipeId);
            if (report?.LastWorkflowInstanceId is Guid workflowId)
            {
                var workflow = await _db.WorkflowInstances.SingleOrDefaultAsync(entry => entry.Id == workflowId);
                if (workflow is not null && RecipeImportReportMapper.IsActive(workflow.Status))
                    throw new RecipeImportReportActiveException("This report cannot be resolved while re-import is active.");
            }
            if (report is not null)
            {
                _db.RecipeImportReports.Remove(report);
                await _db.SaveChangesAsync();
            }

            return ToDetailResponse(recipe, null);
        }
        finally
        {
            recipeLock.Release();
        }
    }

    public Task<bool> FlagSuspectedDuplicateIfNoneAsync(Guid recipeId, CancellationToken ct = default) =>
        _duplicateReports.FlagSuspectedDuplicateIfNoneAsync(recipeId, ct);

    public static RecipeImportIssueDto? ToPublicDto(RecipeImportReport? report, Guid? suspectedDuplicateRecipeId = null) =>
        RecipeImportReportMapper.ToPublicDto(report, suspectedDuplicateRecipeId);

    public Task MarkAttemptStartedAsync(Guid recipeId, Guid workflowInstanceId) =>
        _lifecycle.MarkAttemptStartedAsync(recipeId, workflowInstanceId);

    internal static void AssociateLaunch(RecipeImportReport report, WorkflowInstance instance, DateTimeOffset now) =>
        RecipeImportReportLifecycleService.AssociateLaunch(report, instance, now);

    internal static void AssociateManualImport(RecipeImportReport report, Guid instanceId, DateTimeOffset now) =>
        RecipeImportReportLifecycleService.AssociateManualImport(report, instanceId, now);

    public Task MarkSucceededAsync(Guid recipeId, Guid workflowInstanceId) =>
        _lifecycle.MarkSucceededAsync(recipeId, workflowInstanceId);

    public Task MarkFailedAsync(
        Guid recipeId,
        Guid workflowInstanceId,
        string failedStep,
        string errorSummary,
        IReadOnlyList<string>? contentReviewReasons = null) =>
        _lifecycle.MarkFailedAsync(recipeId, workflowInstanceId, failedStep, errorSummary, contentReviewReasons);

    private async Task<(Recipe Recipe, string[] Reasons, string? Note)> ValidateAsync(
        Guid recipeId,
        Guid familyMemberId,
        RecipeImportIssueRequest request)
    {
        var recipe = await RequireRecipeAndMemberAsync(recipeId, familyMemberId);
        var reasons = request.Reasons
            .Select(reason => reason?.Trim().ToLowerInvariant() ?? string.Empty)
            .Order(StringComparer.Ordinal)
            .ToArray();
        if (reasons.Length == 0)
            throw new ArgumentException("At least one import issue reason is required.");
        if (reasons.Any(reason => !AllowedReasons.Contains(reason)))
            throw new ArgumentException("Issue reasons must be ingredients, steps, or duplicate.");
        if (reasons.Distinct(StringComparer.Ordinal).Count() != reasons.Length)
            throw new ArgumentException("Import issue reasons must be unique.");
        var hasContentReason = reasons.Contains("ingredients") || reasons.Contains("steps");
        if (hasContentReason && !reasons.Contains("duplicate") && !RecipeMapper.CanReimport(recipe))
        {
            throw new RecipeImportReportIneligibleException(
                "Ingredient and step issues can only be reported for recipes that can be re-imported.");
        }

        var note = string.IsNullOrWhiteSpace(request.Note) ? null : request.Note.Trim();
        if (note?.Length > 500)
            throw new ArgumentException("Import issue note must be 500 characters or fewer.");

        return (recipe, reasons, note);
    }

    private async Task<Recipe> RequireRecipeAndMemberAsync(Guid recipeId, Guid familyMemberId)
    {
        if (!await _db.FamilyMembers.AnyAsync(member => member.Id == familyMemberId))
            throw new KeyNotFoundException($"Family member {familyMemberId} not found.");

        return await _db.Recipes.SingleOrDefaultAsync(recipe => recipe.Id == recipeId)
            ?? throw new KeyNotFoundException($"Recipe {recipeId} not found.");
    }

    private async Task PersistAsync(
        Guid recipeId,
        Guid familyMemberId,
        string[] reasons,
        string? note,
        Guid? repairIntentId)
    {
        var now = _clock.UtcNow;
        var report = await _db.RecipeImportReports.SingleOrDefaultAsync(r => r.RecipeId == recipeId);
        if (report is null)
        {
            _db.RecipeImportReports.Add(new RecipeImportReport
            {
                RecipeId = recipeId,
                RepairIntentId = repairIntentId,
                Reasons = reasons,
                Note = note,
                ReportedBy = familyMemberId,
                UpdatedBy = familyMemberId,
                CreatedAt = now,
                UpdatedAt = now
            });
        }
        else
        {
            var materiallyChanged = !report.Reasons.SequenceEqual(reasons, StringComparer.Ordinal)
                || !string.Equals(report.Note, note, StringComparison.Ordinal);
            if (repairIntentId is not null || materiallyChanged) report.RepairIntentId = repairIntentId;
            report.Reasons = reasons;
            report.Note = note;
            report.UpdatedBy = familyMemberId;
            report.UpdatedAt = now;
            if (materiallyChanged)
            {
                report.Status = RecipeImportReportStatus.Reported;
                report.LastWorkflowInstanceId = null;
                report.LastAttemptAt = null;
                report.ReimportedAt = null;
                report.LastError = null;
            }
        }

        await _db.SaveChangesAsync();
    }

    private async Task<RecipeDetailResponseDto> ToDetailResponseAsync(Recipe recipe, RecipeImportReport? report)
    {
        var suspectedDuplicateId = await _duplicateReports.ResolveSuspectedDuplicateIdAsync(recipe, report);
        return RecipeImportReportMapper.ToDetailResponse(recipe, report, _clock.UtcNow, suspectedDuplicateId);
    }

    private RecipeDetailResponseDto ToDetailResponse(Recipe recipe, RecipeImportReport? report) =>
        RecipeImportReportMapper.ToDetailResponse(recipe, report, _clock.UtcNow);

    private async Task<RecipeImportReportSubmissionResponseDto> ToSubmissionResponseAsync(
        Recipe recipe,
        RecipeImportReport report,
        bool reimportStarted,
        Guid? importId,
        bool reimportLaunchFailed)
    {
        var detail = await ToDetailResponseAsync(recipe, report);
        return RecipeImportReportMapper.ToSubmissionResponse(detail, reimportStarted, importId, reimportLaunchFailed);
    }
}

public sealed class RecipeImportReportIneligibleException(string message) : InvalidOperationException(message);
public sealed class RecipeImportReportActiveException(string message) : InvalidOperationException(message);
