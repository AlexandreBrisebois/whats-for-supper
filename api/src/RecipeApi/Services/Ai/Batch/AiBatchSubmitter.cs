using System.Net;
using System.Runtime.CompilerServices;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Ai.Batch;

[method: ActivatorUtilitiesConstructor]
public sealed class AiBatchSubmitter(
    RecipeDbContext db,
    IClock clock,
    IGeminiBatchClient client,
    IRecipeStore recipeStore,
    ILogger<AiBatchSubmitter> logger,
    IAiCapabilityService aiCapability)
{
    public AiBatchSubmitter(
        RecipeDbContext db,
        IClock clock,
        IGeminiBatchClient client,
        IRecipeStore recipeStore,
        ILogger<AiBatchSubmitter> logger)
        : this(db, clock, client, recipeStore, logger, ActiveAiCapabilityService.Instance)
    {
    }
    private static readonly TimeSpan InterruptedAfter = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan RetryDelay = TimeSpan.FromMinutes(5);
    private static readonly TimeSpan GiveUpAfter = TimeSpan.FromHours(24);

    public async Task RecoverInterruptedAsync(CancellationToken ct)
    {
        var interruptedBefore = clock.UtcNow - InterruptedAfter;
        var interrupted = await db.AiBatchJobs.AsNoTracking()
            .Where(x => x.Status == AiBatchJobStatus.Submitting && x.ExternalJobName == null && x.UpdatedAt < interruptedBefore)
            .ToListAsync(ct);
        foreach (var job in interrupted)
        {
            logger.LogWarning("Batch job {BatchJobId} was interrupted while submitting; collecting it again", job.Id);
            await ReturnToCollectingAsync(job.Id, clock.UtcNow, "Submission was interrupted.", ct);
        }
    }

    public Task<List<AiBatchJob>> FindDueAsync(CancellationToken ct)
    {
        var now = clock.UtcNow;
        return db.AiBatchJobs.AsNoTracking()
            .Where(x => x.Status == AiBatchJobStatus.Collecting && x.FlushAfterUtc <= now)
            .OrderBy(x => x.FlushAfterUtc)
            .ToListAsync(ct);
    }

    public async Task<GeminiBatchJobState?> SubmitAsync(AiBatchJob job, CancellationToken ct)
    {
        if (!aiCapability.IsActive)
        {
            return null;
        }

        var started = clock.UtcNow;
        await db.AiBatchJobs.Where(x => x.Id == job.Id).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.Status, AiBatchJobStatus.Submitting)
            .SetProperty(j => j.UpdatedAt, started), ct);
        var items = await db.AiBatchJobItems.AsNoTracking()
            .Where(x => x.BatchJobId == job.Id && x.Status == AiBatchItemStatus.Queued)
            .OrderBy(x => x.CreatedAt).ThenBy(x => x.Id)
            .ToListAsync(ct);
        if (items.Count == 0)
        {
            await db.AiBatchJobs.Where(x => x.Id == job.Id).ExecuteUpdateAsync(x => x
                .SetProperty(j => j.Status, AiBatchJobStatus.Cancelled)
                .SetProperty(j => j.CompletedAt, started)
                .SetProperty(j => j.RemoteCleanedAt, started), ct);
            return null;
        }

        try
        {
            var externalJobName = await CreateRemoteJobAsync(job, items, ct);
            await MarkSubmittedAsync(job, items, externalJobName, ct);
            logger.LogInformation("Submitted batch job {BatchJobId} ({JobKind}) as {ExternalJobName} with {ItemCount} items",
                job.Id, job.JobKind, externalJobName, items.Count);
            return null;
        }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            await aiCapability.RecordExceptionAsync(ex, ct);
            if (!IsPermanent(ex) && clock.UtcNow - job.CreatedAt < GiveUpAfter)
            {
                logger.LogWarning(ex, "Batch job {BatchJobId} could not be submitted; retrying in {RetryDelay}", job.Id, RetryDelay);
                await ReturnToCollectingAsync(job.Id, clock.UtcNow + RetryDelay, ex.Message, ct);
                return null;
            }

            logger.LogError(ex, "Batch job {BatchJobId} was rejected", job.Id);
            await MarkSubmittedAsync(job, items, null, ct);
            return new(AiBatchJobStatus.Failed, ErrorMessage: ex.Message);
        }
    }

    private async Task<string> CreateRemoteJobAsync(AiBatchJob job, List<AiBatchJobItem> items, CancellationToken ct)
    {
        var displayName = job.Id.ToString("N");
        if (job.JobKind == AiBatchJobKind.Embeddings)
            return await client.CreateEmbeddingJobAsync(job.ModelId,
                items.Select(x => new GeminiBatchRequest(x.ItemKey, ReadPayload(x).Text)).ToList(), displayName, ct);

        var inputFileName = await client.UploadRequestsAsync(displayName, ReadContentRequestsAsync(job.JobKind, items, ct), ct);
        await db.AiBatchJobs.Where(x => x.Id == job.Id)
            .ExecuteUpdateAsync(x => x.SetProperty(j => j.InputFileName, inputFileName), ct);
        return await client.CreateContentJobAsync(job.ModelId, inputFileName, displayName, ct);
    }

    private async IAsyncEnumerable<GeminiBatchRequest> ReadContentRequestsAsync(
        string jobKind, List<AiBatchJobItem> items, [EnumeratorCancellation] CancellationToken ct)
    {
        var includeImageConfig = jobKind == AiBatchJobKind.HeroImage;
        foreach (var item in items)
        {
            var payload = ReadPayload(item);
            if (payload.OriginalImageIndex is not { } index)
            {
                yield return new(item.ItemKey, payload.Text, IncludeImageConfig: includeImageConfig);
                continue;
            }

            if (await recipeStore.ReadOriginalImageAsync(item.RecipeId, index, ct) is not { } image)
            {
                logger.LogWarning("Original image {ImageIndex} of recipe {RecipeId} is missing; batch item {BatchItemId} is not sent",
                    index, item.RecipeId, item.Id);
                continue;
            }

            await using var source = image.Stream;
            using var buffer = new MemoryStream();
            await source.CopyToAsync(buffer, ct);
            yield return new(item.ItemKey, payload.Text, buffer.ToArray(), image.ContentType, includeImageConfig);
        }
    }

    private async Task MarkSubmittedAsync(AiBatchJob job, List<AiBatchJobItem> items, string? externalJobName, CancellationToken ct)
    {
        var now = clock.UtcNow;
        var ids = items.Select(x => x.Id).ToArray();
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.AiBatchJobItems.Where(x => ids.Contains(x.Id) && x.Status == AiBatchItemStatus.Queued)
            .ExecuteUpdateAsync(x => x
                .SetProperty(i => i.Status, AiBatchItemStatus.Submitted)
                .SetProperty(i => i.UpdatedAt, now), ct);
        await db.AiBatchJobs.Where(x => x.Id == job.Id).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.Status, AiBatchJobStatus.Submitted)
            .SetProperty(j => j.ExternalJobName, externalJobName)
            .SetProperty(j => j.ItemCount, ids.Length)
            .SetProperty(j => j.SubmittedAt, now)
            .SetProperty(j => j.ErrorMessage, (string?)null)
            .SetProperty(j => j.UpdatedAt, now), ct);
        await transaction.CommitAsync(ct);
    }

    private async Task ReturnToCollectingAsync(Guid jobId, DateTimeOffset flushAfter, string reason, CancellationToken ct)
    {
        var orphan = await db.AiBatchJobs.Where(x => x.Id == jobId).Select(x => x.InputFileName).SingleAsync(ct);
        if (orphan is not null)
        {
            try { await client.DeleteFileAsync(orphan, ct); }
            catch (Exception ex) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(ex, "Could not delete orphaned batch input {InputFileName}; it expires after 48 hours", orphan);
            }
        }

        var now = clock.UtcNow;
        await db.AiBatchJobs.Where(x => x.Id == jobId).ExecuteUpdateAsync(x => x
            .SetProperty(j => j.Status, AiBatchJobStatus.Collecting)
            .SetProperty(j => j.FlushAfterUtc, flushAfter)
            .SetProperty(j => j.InputFileName, (string?)null)
            .SetProperty(j => j.ErrorMessage, reason)
            .SetProperty(j => j.UpdatedAt, now), ct);
    }

    private static bool IsPermanent(Exception ex) =>
        AiCapabilityService.IsHardFailure(ex)
        || ex is HttpRequestException { StatusCode: >= HttpStatusCode.BadRequest and < HttpStatusCode.InternalServerError and not (HttpStatusCode.RequestTimeout or HttpStatusCode.TooManyRequests) };

    private static AiBatchItemPayload ReadPayload(AiBatchJobItem item) =>
        JsonSerializer.Deserialize<AiBatchItemPayload>(item.RequestPayload, JsonDefaults.CamelCase)!;
}
