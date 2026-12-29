using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services;
using RecipeApi.Services.Workflow;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/workflows")]
public class WorkflowController(
    IClock clock,
    IWorkflowOrchestrator orchestrator,
    RecipeDbContext db,
    DemoModeOptions demoMode) : ControllerBase
{
    [HttpPost("{workflowId}/trigger")]
    [ProducesResponseType(typeof(DemoManagementUnavailableError), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> Trigger(string workflowId, [FromBody] WorkflowTriggerRequestDto request)
    {
        try
        {
            var parameters = new Dictionary<string, string>(request.Parameters, StringComparer.Ordinal);
            if (string.Equals(workflowId, "recipe-rebuild", StringComparison.Ordinal)
                && (!parameters.TryGetValue(CapturePace.ExecutionTierParameter, out var tier) || string.IsNullOrWhiteSpace(tier)))
            {
                parameters[CapturePace.ExecutionTierParameter] = CapturePace.Economy;
            }
            if (demoMode.Enabled && await ReferencesDemoManagementAsync(workflowId, parameters, []))
                return StatusCode(StatusCodes.Status403Forbidden, new DemoManagementUnavailableError());
            var instance = await orchestrator.TriggerAsync(workflowId, parameters);
            return Accepted(new WorkflowTriggerResponseDto { InstanceId = instance.Id });
        }
        catch (KeyNotFoundException ex)
        {
            return NotFound(new { message = ex.Message });
        }
    }

    [HttpGet("instances/{instanceId:guid}")]
    public async Task<IActionResult> GetInstance(Guid instanceId)
    {
        var instance = await db.WorkflowInstances
            .Include(i => i.Tasks)
            .FirstOrDefaultAsync(i => i.Id == instanceId);

        if (instance == null)
        {
            return NotFound(new { message = "Workflow instance not found." });
        }

        var detail = WorkflowInstanceDetailDto.FromModel(instance);
        return Ok(detail);
    }

    [HttpGet("active")]
    public async Task<IActionResult> GetActive()
    {
        var active = await db.WorkflowInstances
            .Include(i => i.Tasks)
            .Where(i => i.Status == WorkflowStatus.Processing || i.Status == WorkflowStatus.Paused)
            .OrderByDescending(i => i.UpdatedAt)
            .ToListAsync();

        var summaries = active.Select(WorkflowInstanceSummaryDto.FromModel).ToList();
        return Ok(summaries);
    }

    [HttpPost("resume-paused")]
    [DemoManagementAction]
    public async Task<IActionResult> ResumePaused([FromServices] WorkflowResumeService resume, CancellationToken ct) =>
        Accepted(await resume.ResumePausedAsync(ct));

    [HttpGet("tasks/{taskId:guid}/diagnostics")]
    public async Task<IActionResult> GetTaskDiagnostics(Guid taskId)
    {
        var task = await db.WorkflowTasks
            .Include(t => t.Instance)
            .FirstOrDefaultAsync(t => t.TaskId == taskId);
        if (task == null)
        {
            return NotFound(new { message = "Task not found." });
        }

        return Ok(WorkflowTaskDiagnosticsDto.FromModel(task));
    }

    [HttpPost("tasks/{taskId:guid}/reset")]
    [ProducesResponseType(typeof(DemoManagementUnavailableError), StatusCodes.Status403Forbidden)]
    public async Task<IActionResult> ResetTask(Guid taskId)
    {
        var ct = HttpContext?.RequestAborted ?? CancellationToken.None;
        var observed = await db.WorkflowTasks.AsNoTracking().Include(t => t.Instance)
            .SingleOrDefaultAsync(t => t.TaskId == taskId, ct);
        if (observed is null) return NotFound(new { message = "Task not found." });
        if (demoMode.Enabled && (IsDemoManagementWorkflow(observed.Instance?.WorkflowId)
            || IsDemoManagementProcessor(observed.ProcessorName)
            || await DispatchesDemoManagementAsync(observed.ProcessorName, observed.Payload, [], [])))
            return StatusCode(StatusCodes.Status403Forbidden, new DemoManagementUnavailableError());
        var recoveryProcessor = observed.ProcessorName is "CaptureDemoState" or "RestoreDemoState";
        await using var executionLease = await WorkflowExecutionLease.EnterAsync(db, taskId, wait: !recoveryProcessor, ct);
        if (executionLease is null)
        {
            if (HttpContext is not null) Response.Headers.RetryAfter = "5";
            return StatusCode(StatusCodes.Status503ServiceUnavailable,
                new { errorCode = "RECOVERY_BUSY", message = "Recovery task is executing; retry after recovery coordination." });
        }
        await using var transaction = await db.Database.BeginTransactionAsync();
        await WorkflowLifecycle.LockIdentityAsync(db, observed.InstanceId, ct);
        await db.Database.ExecuteSqlAsync($"SELECT task_id FROM workflow_tasks WHERE task_id = {taskId} FOR UPDATE");
        var task = await db.WorkflowTasks.FirstOrDefaultAsync(t => t.TaskId == taskId);
        if (task == null)
        {
            return NotFound(new { message = "Task not found." });
        }

        await db.Entry(task).ReloadAsync(ct);

        var instance = task.Instance ?? await db.WorkflowInstances.FirstOrDefaultAsync(i => i.Id == task.InstanceId);
        if (instance is not null) await db.Entry(instance).ReloadAsync(ct);
        if (demoMode.Enabled && (IsDemoManagementWorkflow(instance?.WorkflowId) || IsDemoManagementProcessor(task.ProcessorName)
            || await DispatchesDemoManagementAsync(task.ProcessorName, task.Payload, [], [])))
            return StatusCode(StatusCodes.Status403Forbidden, new DemoManagementUnavailableError());

        Guid resetId;
        try
        {
            resetId = await WorkflowReset.RecordAsync(db, task, instance!, clock.UtcNow, ct);
            await db.SaveChangesAsync(ct);
            if (transaction is not null) await transaction.CommitAsync(ct);
        }
        catch
        {
            if (transaction is not null) await transaction.DisposeAsync();
            await WorkflowReset.ReloadAsync(db, taskId, task.InstanceId, CancellationToken.None);
            throw;
        }
        if (transaction is not null) await transaction.DisposeAsync();
        await WorkflowReset.ApplyAsync(db, resetId, clock, ct);

        return Ok(new { message = "Task reset successfully." });
    }

    private static bool IsDemoManagementWorkflow(string? id) => id is "demo-capture" or "demo-restore" or "sync-from-disk" or "recipes-import";
    private static bool IsDemoManagementProcessor(string? processor) => processor is "CaptureDemoState" or "RestoreDemoState" or "SyncFromDisk" or "ImportRecipes";

    private async Task<bool> ReferencesDemoManagementAsync(string id, Dictionary<string, string> parameters, HashSet<string> visited)
    {
        if (IsDemoManagementWorkflow(id)) return true;
        var dispatch = id + ":" + JsonSerializer.Serialize(parameters.OrderBy(p => p.Key, StringComparer.Ordinal));
        if (!visited.Add(dispatch)) return false;
        var definition = await orchestrator.GetDefinitionAsync(id);
        if (definition is null) return false;
        foreach (var task in definition.Tasks)
            if (IsDemoManagementProcessor(task.Processor)
                || await DispatchesDemoManagementAsync(task.Processor, System.Text.Json.JsonSerializer.Serialize(task.Payload), parameters, visited))
                return true;
        return false;
    }

    private async Task<bool> DispatchesDemoManagementAsync(string processor, string? payload, Dictionary<string, string> parameters, HashSet<string> visited)
    {
        if (processor != "StartWorkflow") return false;
        using var document = System.Text.Json.JsonDocument.Parse(payload ?? "{}");
        if (!document.RootElement.TryGetProperty("workflowId", out var workflow)) return true;
        var id = System.Text.RegularExpressions.Regex.Replace(workflow.GetString() ?? "", @"\{\{(.*?)\}\}",
            match => parameters.GetValueOrDefault(match.Groups[1].Value.Trim(), match.Value));
        if (string.IsNullOrWhiteSpace(id) || id.Contains("{{", StringComparison.Ordinal)) return true;
        var childParameters = document.RootElement.TryGetProperty("parameters", out var values)
            ? values.Deserialize<Dictionary<string, string>>() ?? [] : new Dictionary<string, string>();
        return await ReferencesDemoManagementAsync(id, childParameters, visited);
    }
}
