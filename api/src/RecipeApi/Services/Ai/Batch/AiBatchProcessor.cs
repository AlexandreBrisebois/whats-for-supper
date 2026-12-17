using System.Net;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services.Ai.Batch;

public sealed class AiBatchProcessor(
    RecipeDbContext db,
    IClock clock,
    IGeminiBatchClient client,
    AiBatchSubmitter submitter,
    AiBatchResultIngestor ingestor,
    RecoveryBoundary recovery,
    ILogger<AiBatchProcessor> logger)
{
    private static readonly TimeSpan RemoteFileLifetime = TimeSpan.FromHours(48);

    public async Task<bool> RunOnceAsync(CancellationToken ct)
    {
        if (recovery.Enabled) return false;
        await using var recoveryLease = await recovery.EnterAsync(RecoveryAccess.Write, ct);
        await using var lease = await AiBatchPollerLease.TryEnterAsync(db, ct);
        if (lease is null) return false;

        await submitter.RecoverInterruptedAsync(ct);
        var sent = await db.AiBatchJobs.AsNoTracking()
            .Where(x => x.Status == AiBatchJobStatus.Submitted || x.Status == AiBatchJobStatus.Running)
            .OrderBy(x => x.SubmittedAt).ToListAsync(ct);
        foreach (var job in sent) await GuardAsync("poll", job, () => PollAsync(job, ct), ct);

        foreach (var job in await submitter.FindDueAsync(ct)) await GuardAsync("submit", job, () => SubmitAsync(job, ct), ct);

        var closed = await db.AiBatchJobs.AsNoTracking()
            .Where(x => !AiBatchJobStatus.Open.Contains(x.Status) && x.RemoteCleanedAt == null).ToListAsync(ct);
        foreach (var job in closed) await GuardAsync("clean up", job, () => CleanUpAsync(job, ct), ct);

        return await db.AiBatchJobs.AnyAsync(x => AiBatchJobStatus.Open.Contains(x.Status) || x.RemoteCleanedAt == null, ct);
    }

    private async Task GuardAsync(string step, AiBatchJob job, Func<Task> run, CancellationToken ct)
    {
        try { await run(); }
        catch (Exception ex) when (!ct.IsCancellationRequested)
        {
            logger.LogWarning(ex, "Could not {Step} batch job {BatchJobId} ({ExternalJobName}); retrying on the next poll", step, job.Id, job.ExternalJobName);
        }
    }

    private async Task SubmitAsync(AiBatchJob job, CancellationToken ct)
    {
        if (await submitter.SubmitAsync(job, ct) is { } rejection)
            await ingestor.IngestAsync(job, rejection, AsyncEnumerable.Empty<GeminiBatchResult>(), ct);
    }

    private async Task PollAsync(AiBatchJob job, CancellationToken ct)
    {
        var state = HasExpired(job) || job.ExternalJobName is null ? Expired : await GetStateAsync(job.ExternalJobName, ct);
        if (AiBatchJobStatus.Open.Contains(state.Status))
        {
            await db.AiBatchJobs.Where(x => x.Id == job.Id && x.Status != state.Status)
                .ExecuteUpdateAsync(x => x.SetProperty(j => j.Status, state.Status), ct);
            return;
        }

        await ingestor.IngestAsync(job, state, ReadResults(job, state, ct), ct);
    }

    private async Task<GeminiBatchJobState> GetStateAsync(string externalJobName, CancellationToken ct)
    {
        try { return await client.GetJobAsync(externalJobName, ct); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.NotFound) { return Expired; }
    }

    private IAsyncEnumerable<GeminiBatchResult> ReadResults(AiBatchJob job, GeminiBatchJobState state, CancellationToken ct)
    {
        if (state.Status is not (AiBatchJobStatus.Succeeded or AiBatchJobStatus.PartiallySucceeded))
            return AsyncEnumerable.Empty<GeminiBatchResult>();
        return job.JobKind == AiBatchJobKind.Embeddings
            ? client.ReadEmbeddingResultsAsync(job.ExternalJobName!, ct)
            : client.ReadContentResultsAsync(
                state.OutputFileName ?? throw new InvalidDataException("Gemini finished the batch job without an output file."), ct);
    }

    private async Task CleanUpAsync(AiBatchJob job, CancellationToken ct)
    {
        if (!HasExpired(job))
        {
            if (job.InputFileName is not null) await client.DeleteFileAsync(job.InputFileName, ct);
            if (job.ExternalJobName is not null) await client.DeleteJobAsync(job.ExternalJobName, ct);
        }

        var now = clock.UtcNow;
        await db.AiBatchJobs.Where(x => x.Id == job.Id).ExecuteUpdateAsync(x => x.SetProperty(j => j.RemoteCleanedAt, now), ct);
    }

    private bool HasExpired(AiBatchJob job) => clock.UtcNow - job.SubmittedAt >= RemoteFileLifetime;

    private static GeminiBatchJobState Expired => new(AiBatchJobStatus.Expired);
}
