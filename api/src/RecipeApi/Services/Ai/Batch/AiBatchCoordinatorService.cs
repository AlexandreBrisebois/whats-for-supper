using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Captures;
using TaskStatus = RecipeApi.Models.TaskStatus;

namespace RecipeApi.Services.Ai.Batch;

public sealed class AiBatchCoordinatorService(
    RecipeDbContext db,
    IClock clock,
    IRecipeStore recipeStore,
    DemoModeOptions demoMode,
    AiBatchSignal signal,
    ILogger<AiBatchCoordinatorService> logger)
{
    private const int MaxBucketItems = 100;
    private const long MaxBucketBytes = 40L * 1024 * 1024;
    private static readonly TimeSpan BulkQuietWindow = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan DeferredQuietWindow = TimeSpan.FromMinutes(10);
    private static readonly TimeSpan MaximumWindow = TimeSpan.FromMinutes(30);

    public async Task<BatchDeferredResult?> EnqueueAsync(AiBatchEnqueueRequest request, CancellationToken ct = default)
    {
        demoMode.EnsureAiAvailable();
        var payload = new AiBatchItemPayload(request.Text, request.OriginalImageIndex, await EstimateBytesAsync(request, ct));

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await AiBatchLocks.LockRecipeAsync(db, request.RecipeId, ct);
        if (request.WorkflowInstanceId is { } instanceId && await IsLiveAsync(instanceId, ct)) return null;

        var open = await db.AiBatchJobItems.AsNoTracking()
            .Where(x => x.RecipeId == request.RecipeId && x.WorkflowTaskId == request.WorkflowTaskId
                && x.BatchJob.JobKind == request.JobKind && AiBatchItemStatus.Open.Contains(x.Status))
            .ToListAsync(ct);
        var repeated = open.FirstOrDefault(x => x.SourceFingerprint == request.SourceFingerprint);
        if (repeated is not null) return new BatchDeferredResult(repeated.Id);

        var now = clock.UtcNow;
        var outdated = open.Where(x => x.Status == AiBatchItemStatus.Queued).Select(x => x.Id).ToArray();
        await db.AiBatchJobItems.Where(x => outdated.Contains(x.Id) && x.Status == AiBatchItemStatus.Queued)
            .ExecuteUpdateAsync(x => x.SetProperty(i => i.Status, AiBatchItemStatus.Superseded).SetProperty(i => i.UpdatedAt, now), ct);

        await AiBatchLocks.LockBucketAsync(db, request.JobKind, request.ModelId, request.CoalescingProfile, ct);
        var existing = await FindCollectingBucketAsync(request, now, ct);
        var bucket = existing ?? OpenBucket(request, now);
        var item = new AiBatchJobItem
        {
            Id = Guid.NewGuid(),
            BatchJobId = bucket.Id,
            RecipeId = request.RecipeId,
            WorkflowInstanceId = request.WorkflowInstanceId,
            WorkflowTaskId = request.WorkflowTaskId,
            SourceFingerprint = request.SourceFingerprint,
            RequestPayload = JsonSerializer.Serialize(payload, JsonDefaults.CamelCase),
            CreatedAt = now,
            UpdatedAt = now
        };
        item.ItemKey = item.Id.ToString("N");
        db.AiBatchJobItems.Add(item);
        await db.SaveChangesAsync(ct);

        var itemCount = bucket.ItemCount + 1;
        var isFull = itemCount >= MaxBucketItems || await BucketBytesAsync(bucket.Id, ct) >= MaxBucketBytes;
        var flushAfter = isFull ? now : NextFlush(request.CoalescingProfile, bucket.CreatedAt, now);
        await db.AiBatchJobs.Where(x => x.Id == bucket.Id).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.ItemCount, itemCount)
            .SetProperty(j => j.FlushAfterUtc, flushAfter)
            .SetProperty(j => j.UpdatedAt, now), ct);
        await transaction.CommitAsync(ct);

        logger.LogInformation(
            "Queued batch item {BatchItemId} for recipe {RecipeId} in {JobKind}/{Profile} job {BatchJobId} ({ItemCount} items, flush after {FlushAfterUtc})",
            item.Id, request.RecipeId, request.JobKind, request.CoalescingProfile, bucket.Id, itemCount, flushAfter);
        if (existing is null || isFull) signal.Notify();
        return new BatchDeferredResult(item.Id);
    }

    public async Task<AiBatchFlushResult> FlushCollectingBucketsAsync(CancellationToken ct = default)
    {
        var now = clock.UtcNow;
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var waiting = (await db.AiBatchJobs.FromSql($"""
            SELECT * FROM ai_batch_jobs
            WHERE status = {AiBatchJobStatus.Collecting} AND flush_after_utc > {now}
            ORDER BY id FOR UPDATE
            """).AsNoTracking().ToListAsync(ct)).Select(x => x.Id).ToArray();
        var queued = await db.AiBatchJobItems
            .Where(x => waiting.Contains(x.BatchJobId) && x.Status == AiBatchItemStatus.Queued)
            .GroupBy(x => x.BatchJobId)
            .Select(x => new { JobId = x.Key, Count = x.Count() })
            .ToListAsync(ct);
        var sealedIds = queued.Select(x => x.JobId).ToArray();
        await db.AiBatchJobs.Where(x => sealedIds.Contains(x.Id)).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.FlushAfterUtc, now)
            .SetProperty(j => j.UpdatedAt, now), ct);
        await transaction.CommitAsync(ct);

        var result = new AiBatchFlushResult(queued.Count, queued.Sum(x => x.Count));
        logger.LogInformation("Sealed {BucketCount} collecting batch buckets holding {ItemCount} items",
            result.FlushedBuckets, result.FlushedItems);
        if (result.FlushedBuckets > 0) signal.Notify();
        return result;
    }

    public async Task<AiBatchPromotionResult> PromoteRecipeToLiveAsync(Guid workflowInstanceId, CancellationToken ct = default)
    {
        var capture = await db.WorkflowInstances.AsNoTracking().SingleOrDefaultAsync(x => x.Id == workflowInstanceId, ct);
        if (capture is null || !CaptureActivityReader.CaptureWorkflowIds.Contains(capture.WorkflowId))
            return new(AiBatchPromotionStatus.NotFound);
        if (CaptureActivityReader.TryGetRecipeId(capture.Parameters) is not { } recipeId)
            return new(AiBatchPromotionStatus.NotPromotable);

        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await AiBatchLocks.LockRecipeAsync(db, recipeId, ct);
        var instance = await WorkflowLifecycle.LoadLockedAsync(db, workflowInstanceId, ct);
        if (instance is null) return new(AiBatchPromotionStatus.NotFound);

        var taskIds = instance.Tasks.Select(x => x.TaskId).ToArray();
        if (instance.Status is not (WorkflowStatus.Pending or WorkflowStatus.Processing)
            || await db.WorkflowResetIntents.AnyAsync(x => taskIds.Contains(x.TaskId) && x.AppliedAt == null, ct))
            return new(AiBatchPromotionStatus.NotPromotable, recipeId);

        var now = clock.UtcNow;
        var promoted = await db.AiBatchJobItems
            .Where(x => x.WorkflowInstanceId == workflowInstanceId && AiBatchItemStatus.Open.Contains(x.Status))
            .ExecuteUpdateAsync(x => x
                .SetProperty(i => i.Status, AiBatchItemStatus.PromotedLive)
                .SetProperty(i => i.UpdatedAt, now), ct);
        if (promoted == 0) return new(AiBatchPromotionStatus.NotPromotable, recipeId);

        var parameters = JsonNode.Parse(instance.Parameters!)!.AsObject();
        parameters[CapturePace.ExecutionTierParameter] = CapturePace.Fast;
        instance.Parameters = parameters.ToJsonString();
        instance.UpdatedAt = now;
        foreach (var task in instance.Tasks.Where(x => x.Status == TaskStatus.WaitingForBatch))
        {
            task.Status = TaskStatus.Pending;
            task.ScheduledAt = null;
            task.UpdatedAt = now;
        }
        await db.SaveChangesAsync(ct);
        await transaction.CommitAsync(ct);

        logger.LogInformation("Promoted {ItemCount} batch items of capture {WorkflowInstanceId} for recipe {RecipeId} to live processing",
            promoted, workflowInstanceId, recipeId);
        return new(AiBatchPromotionStatus.Promoted, recipeId);
    }

    private async Task<long> EstimateBytesAsync(AiBatchEnqueueRequest request, CancellationToken ct)
    {
        var textBytes = Encoding.UTF8.GetByteCount(request.Text);
        if (request.OriginalImageIndex is not { } index) return textBytes;

        var image = await recipeStore.ReadOriginalImageAsync(request.RecipeId, index, ct)
            ?? throw new InvalidDataException($"Original image {index} is missing for recipe {request.RecipeId}.");
        await using (image.Stream) return textBytes + image.Stream.Length;
    }

    private async Task<bool> IsLiveAsync(Guid instanceId, CancellationToken ct)
    {
        var parameters = await db.WorkflowInstances.Where(x => x.Id == instanceId).Select(x => x.Parameters).SingleAsync(ct);
        return parameters is not null
            && JsonNode.Parse(parameters)?[CapturePace.ExecutionTierParameter]?.GetValue<string>() == CapturePace.Fast;
    }

    private async Task<AiBatchJob?> FindCollectingBucketAsync(AiBatchEnqueueRequest request, DateTimeOffset now, CancellationToken ct) =>
        (await db.AiBatchJobs.FromSql($"""
            SELECT * FROM ai_batch_jobs
            WHERE status = {AiBatchJobStatus.Collecting} AND job_kind = {request.JobKind} AND model_id = {request.ModelId}
              AND coalescing_profile = {request.CoalescingProfile} AND flush_after_utc > {now}
            ORDER BY created_at LIMIT 1 FOR UPDATE
            """).AsNoTracking().ToListAsync(ct)).SingleOrDefault();

    private AiBatchJob OpenBucket(AiBatchEnqueueRequest request, DateTimeOffset now)
    {
        var bucket = new AiBatchJob
        {
            Id = Guid.NewGuid(),
            JobKind = request.JobKind,
            CoalescingProfile = request.CoalescingProfile,
            ModelId = request.ModelId,
            FlushAfterUtc = now,
            CreatedAt = now,
            UpdatedAt = now
        };
        db.AiBatchJobs.Add(bucket);
        return bucket;
    }

    private Task<long> BucketBytesAsync(Guid bucketId, CancellationToken ct) =>
        db.Database.SqlQuery<long>($"""
            SELECT coalesce(sum((request_payload->>'estimatedBytes')::bigint), 0)::bigint AS "Value"
            FROM ai_batch_job_items WHERE batch_job_id = {bucketId} AND status = {AiBatchItemStatus.Queued}
            """).SingleAsync(ct);

    private static DateTimeOffset NextFlush(string coalescingProfile, DateTimeOffset createdAt, DateTimeOffset now)
    {
        var quiet = now + (coalescingProfile == AiBatchCoalescingProfile.Bulk ? BulkQuietWindow : DeferredQuietWindow);
        var latest = createdAt + MaximumWindow;
        return quiet < latest ? quiet : latest;
    }
}
