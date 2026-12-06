using System.Data;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Models;

namespace RecipeApi.Services;

public sealed record HostingCommitPlan<T>(T Result, bool BumpRevision, long? Revision = null);

public sealed class HostingPlusOneLimiter
{
    private static readonly TimeSpan Window = TimeSpan.FromMinutes(1);
    private const int MaxPerMinute = 12;
    private readonly Lock _gate = new();
    private readonly Dictionary<(Guid OccasionId, Guid OwnerParticipantId), Queue<DateTimeOffset>> _buckets = [];

    public bool TryCheckAllowed(Guid occasionId, Guid ownerParticipantId, DateTimeOffset now, out int retryAfterSeconds)
    {
        lock (_gate)
        {
            var key = (occasionId, ownerParticipantId);
            if (!_buckets.TryGetValue(key, out var queue))
            {
                retryAfterSeconds = 0;
                return true;
            }

            var cutoff = now - Window;
            while (queue.Count > 0 && queue.Peek() <= cutoff)
                queue.Dequeue();

            if (queue.Count == 0)
            {
                _buckets.Remove(key);
                retryAfterSeconds = 0;
                return true;
            }

            if (queue.Count >= MaxPerMinute)
            {
                var oldest = queue.Peek();
                retryAfterSeconds = Math.Max(1, (int)Math.Ceiling((oldest + Window - now).TotalSeconds));
                return false;
            }

            retryAfterSeconds = 0;
            return true;
        }
    }

    public void Record(Guid occasionId, Guid ownerParticipantId, DateTimeOffset now)
    {
        lock (_gate)
        {
            var key = (occasionId, ownerParticipantId);
            if (!_buckets.TryGetValue(key, out var queue))
            {
                queue = new Queue<DateTimeOffset>();
                _buckets[key] = queue;
            }

            var cutoff = now - Window;
            while (queue.Count > 0 && queue.Peek() <= cutoff)
                queue.Dequeue();

            queue.Enqueue(now);
        }
    }
}

public sealed class HostingWriteCoordinator
{
    private static readonly SemaphoreSlim InMemoryLock = new(1, 1);

    public HostingPlusOneLimiter PlusOneLimiter { get; } = new();

    public Task<(T Result, long? Revision)> ExecuteScheduleWriteAsync<T>(
        RecipeDbContext db,
        Guid? occasionId,
        Func<RecipeDbContext, HostingOccasion?, Task<HostingCommitPlan<T>>> action,
        CancellationToken ct = default)
        => ExecuteCoreAsync(db, scheduleLock: true, occasionId, lockOccasionById: occasionId is not null, resolveOccasion: null, action, ct);

    public Task<(T Result, long? Revision)> ExecuteScheduleWriteByTokenAsync<T>(
        RecipeDbContext db,
        string tokenSha256,
        Func<RecipeDbContext, HostingOccasion?, Task<HostingCommitPlan<T>>> action,
        CancellationToken ct = default)
        => ExecuteCoreAsync(
            db,
            scheduleLock: true,
            occasionId: null,
            lockOccasionById: false,
            resolveOccasion: async ctxDb =>
            {
                var tokenRow = await ctxDb.HostingGuestTokens.AsNoTracking()
                    .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha256, ct);
                return tokenRow is null ? null : await LockOccasionAsync(ctxDb, tokenRow.OccasionId, ct);
            },
            action,
            ct);

    public Task<(T Result, long? Revision)> ExecuteOccasionWriteAsync<T>(
        RecipeDbContext db,
        Guid occasionId,
        Func<RecipeDbContext, HostingOccasion?, Task<HostingCommitPlan<T>>> action,
        CancellationToken ct = default)
        => ExecuteCoreAsync(db, scheduleLock: false, occasionId, lockOccasionById: true, resolveOccasion: null, action, ct);

    public Task<(T Result, long? Revision)> ExecuteOccasionWriteByTokenAsync<T>(
        RecipeDbContext db,
        string tokenSha256,
        Func<RecipeDbContext, HostingOccasion?, Task<HostingCommitPlan<T>>> action,
        CancellationToken ct = default)
        => ExecuteCoreAsync(
            db,
            scheduleLock: false,
            occasionId: null,
            lockOccasionById: false,
            resolveOccasion: async ctxDb =>
            {
                var tokenRow = await ctxDb.HostingGuestTokens.AsNoTracking()
                    .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha256, ct);
                return tokenRow is null ? null : await LockOccasionAsync(ctxDb, tokenRow.OccasionId, ct);
            },
            action,
            ct);

    private static async Task<(T Result, long? Revision)> ExecuteCoreAsync<T>(
        RecipeDbContext db,
        bool scheduleLock,
        Guid? occasionId,
        bool lockOccasionById,
        Func<RecipeDbContext, Task<HostingOccasion?>>? resolveOccasion,
        Func<RecipeDbContext, HostingOccasion?, Task<HostingCommitPlan<T>>> action,
        CancellationToken ct)
    {
        if (!db.Database.IsRelational())
        {
            await InMemoryLock.WaitAsync(ct);
            try
            {
                HostingOccasion? occasion = null;
                if (lockOccasionById && occasionId is { } id)
                    occasion = await db.HostingOccasions.SingleOrDefaultAsync(x => x.Id == id, ct);
                else if (resolveOccasion is not null)
                    occasion = await resolveOccasion(db);

                var plan = await action(db, occasion);
                long? revision = plan.Revision;
                if (plan.BumpRevision)
                    revision = await ScheduleRevisionClock.BumpAsync(db, ct);

                return (plan.Result, revision);
            }
            finally
            {
                InMemoryLock.Release();
            }
        }

        await using var transaction = scheduleLock
            ? await SupperServingsService.BeginAsync(db, ct)
            : await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);

        try
        {
            HostingOccasion? occasion = null;
            if (lockOccasionById && occasionId is { } id)
                occasion = await LockOccasionAsync(db, id, ct);
            else if (resolveOccasion is not null)
                occasion = await resolveOccasion(db);

            var plan = await action(db, occasion);
            long? revision = plan.Revision;
            if (plan.BumpRevision)
                revision = await ScheduleRevisionClock.BumpAsync(db, ct);

            if (transaction is not null)
                await transaction.CommitAsync(ct);

            return (plan.Result, revision);
        }
        catch
        {
            if (transaction is not null)
                await transaction.RollbackAsync(CancellationToken.None);
            throw;
        }
    }

    private static async Task<HostingOccasion?> LockOccasionAsync(RecipeDbContext db, Guid occasionId, CancellationToken ct)
    {
        if (!db.Database.IsRelational())
            return await db.HostingOccasions.SingleOrDefaultAsync(x => x.Id == occasionId, ct);

        return await db.HostingOccasions
            .FromSql($"SELECT * FROM hosting_occasions WHERE id = {occasionId} FOR UPDATE")
            .SingleOrDefaultAsync(ct);
    }
}
