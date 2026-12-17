using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Captures;

internal static class CaptureBatchActivityProjector
{
    private const string QueuedStage = "queued_batch";
    private const string CollectingSubstate = "collecting";
    private const string SubmittedSubstate = "submitted";

    public static async Task<Dictionary<Guid, string>> ReadSubstatesAsync(RecipeDbContext db, IReadOnlyCollection<Guid> workflowInstanceIds, CancellationToken ct)
    {
        var open = await db.AiBatchJobItems.AsNoTracking()
            .Where(x => x.WorkflowInstanceId != null && workflowInstanceIds.Contains(x.WorkflowInstanceId.Value)
                && AiBatchItemStatus.Open.Contains(x.Status))
            .Select(x => new { InstanceId = x.WorkflowInstanceId!.Value, x.Status })
            .ToListAsync(ct);
        return open.GroupBy(x => x.InstanceId).ToDictionary(
            x => x.Key,
            x => x.Any(item => item.Status == AiBatchItemStatus.Queued) ? CollectingSubstate : SubmittedSubstate);
    }

    public static void Apply(CaptureActivityItemDto item, string substate)
    {
        item.Stage = QueuedStage;
        item.BatchSubstate = substate;
        item.CanProcessNow = true;
    }
}
