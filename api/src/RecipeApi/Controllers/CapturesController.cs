using Microsoft.AspNetCore.Mvc;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Services;
using RecipeApi.Services.Ai.Batch;

namespace RecipeApi.Controllers;

[ApiController]
[Route("api/captures")]
public class CapturesController(
    CaptureFailureService captureFailureService,
    AiBatchCoordinatorService batchCoordinator) : ControllerBase
{
    [HttpGet("activity")]
    public async Task<IActionResult> GetActivity(CancellationToken ct)
    {
        var items = await captureFailureService.GetActivityAsync(ct);
        return Ok(new { data = new { items } });
    }

    [HttpPost("{id:guid}/process-now")]
    [DemoAiAction]
    public async Task<IActionResult> ProcessNow(Guid id, CancellationToken ct)
    {
        var result = await batchCoordinator.PromoteRecipeToLiveAsync(id, ct);

        return result.Status switch
        {
            AiBatchPromotionStatus.Promoted => StatusCode(202, new
            {
                data = new CaptureProcessNowResponse { Promoted = true, WorkflowInstanceId = id, RecipeId = result.RecipeId },
            }),
            AiBatchPromotionStatus.NotPromotable => Conflict(new
            {
                errorCode = "NOT_QUEUED_BATCH",
                message = "This capture is not waiting in the overnight queue.",
            }),
            _ => NotFound(new { message = "Capture not found." }),
        };
    }

    [HttpPost("batch/flush")]
    [DemoAiAction]
    public async Task<IActionResult> FlushBatch(CancellationToken ct)
    {
        var result = await batchCoordinator.FlushCollectingBucketsAsync(ct);
        return StatusCode(202, new
        {
            data = new CaptureBatchFlushResponse { FlushedBuckets = result.FlushedBuckets, FlushedItems = result.FlushedItems },
        });
    }

    [HttpGet("failures")]
    public async Task<IActionResult> GetFailures(CancellationToken ct)
    {
        var items = await captureFailureService.GetActiveFailuresAsync(ct);
        return Ok(new { data = new { items } });
    }

    [HttpGet("failures/{id:guid}/details")]
    public async Task<IActionResult> GetFailureDetails(Guid id, CancellationToken ct)
    {
        var details = await captureFailureService.GetFailureDetailsAsync(id, ct);
        return details is null
            ? NotFound(new { message = "Capture failure not found." })
            : Ok(new { data = details });
    }

    [HttpPost("failures/{id:guid}/retry")]
    [DemoAiAction]
    public async Task<IActionResult> Retry(Guid id, CancellationToken ct)
    {
        var result = await captureFailureService.RetryAsync(id, ct);

        return result switch
        {
            CaptureFailureRetryResult.Queued => StatusCode(202, new { data = new { queued = true } }),
            CaptureFailureRetryResult.AlreadyRetrying => Conflict(new
            {
                errorCode = "ALREADY_RETRYING",
                message = "A retry is already in progress.",
            }),
            CaptureFailureRetryResult.NotFailedCapture => UnprocessableEntity(new
            {
                errorCode = "NOT_FAILED_CAPTURE",
                message = "This capture workflow is not in a failed state.",
            }),
            CaptureFailureRetryResult.NotFound => NotFound(new { message = "Capture failure not found." }),
            _ => StatusCode(500, new { message = "Unexpected result." }),
        };
    }

    [HttpDelete("failures/{id:guid}")]
    public async Task<IActionResult> Clear(Guid id, CancellationToken ct)
    {
        var result = await captureFailureService.ClearAsync(id, ct: ct);

        return result.Kind switch
        {
            CaptureFailureClearResultKind.Cleared => StatusCode(202, new
            {
                data = new CaptureFailureClearResponseDto
                {
                    Cleared = true,
                    CleanupCommandId = result.CleanupCommandId!.Value,
                },
            }),
            CaptureFailureClearResultKind.NotFound => NotFound(new { message = "Capture failure not found." }),
            CaptureFailureClearResultKind.NotFailedCapture => Conflict(new
            {
                errorCode = "NOT_FAILED_CAPTURE",
                message = "This capture workflow is not in a clearable failed state.",
            }),
            _ => StatusCode(500, new { message = "Unexpected result." }),
        };
    }
}
