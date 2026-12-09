using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services.Family;

internal sealed record AffectedHostingOccasion(Guid OccasionId, DateOnly SupperDate, int OccasionVersion);

internal static class FamilyMemberHostingCleanup
{
    public static async Task<List<HostingOccasion>> LoadActiveOccasionsForUpdateAsync(RecipeDbContext db)
    {
        return db.Database.IsRelational()
            ? await db.HostingOccasions
                .FromSql($"SELECT * FROM hosting_occasions WHERE status <> 'cancelled' ORDER BY id FOR UPDATE")
                .ToListAsync()
            : await db.HostingOccasions
                .Where(h => h.Status != "cancelled")
                .OrderBy(h => h.Id)
                .ToListAsync();
    }

    public static async Task<List<AffectedHostingOccasion>> CleanupDeletedMemberAsync(
        RecipeDbContext db,
        IReadOnlyList<HostingOccasion> activeOccasions,
        Guid deletedMemberId,
        DateTimeOffset now,
        DateOnly today)
    {
        var affectedHosting = new List<AffectedHostingOccasion>();
        if (activeOccasions.Count == 0)
            return affectedHosting;

        var liveMembers = await db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id);
        var anyModified = false;

        foreach (var occasion in activeOccasions)
        {
            var doc = HostingProjection.ParseDocument(occasion.Document);
            var matching = doc.Participants.Where(p => p.FamilyMemberId == deletedMemberId).ToList();
            if (matching.Count == 0) continue;

            anyModified = true;
            var removedIds = matching.Select(p => p.Id).ToHashSet();
            doc.Participants.RemoveAll(p => removedIds.Contains(p.Id));
            foreach (var pid in removedIds)
                doc.Votes.Remove(pid);

            var tokens = await db.HostingGuestTokens
                .Where(t => t.OccasionId == occasion.Id && removedIds.Contains(t.ParticipantId))
                .ToListAsync();
            if (tokens.Count > 0)
                db.HostingGuestTokens.RemoveRange(tokens);

            occasion.Version++;
            occasion.UpdatedAt = now;
            occasion.Document = HostingProjection.SerializeDocument(doc);

            if (occasion.SupperDate >= today)
            {
                var headcount = Math.Max(1, doc.Participants.Count(p => HostingProjection.IsLiveIncludedParticipant(p, liveMembers)));
                await UpsertSupperServingHeadcountAsync(db, occasion.SupperDate, headcount, now);
                affectedHosting.Add(new AffectedHostingOccasion(occasion.Id, occasion.SupperDate, occasion.Version));
            }
        }

        if (anyModified)
            await db.SaveChangesAsync();

        return affectedHosting;
    }

    public static async Task PublishAffectedHostingAsync(
        IReadOnlyList<AffectedHostingOccasion> affectedHosting,
        long? hostingRevision,
        IScheduleEventPublisher publisher,
        ScheduleReadService scheduleRead,
        DeploymentCalendar calendar,
        IClock clock,
        ILogger logger)
    {
        if (affectedHosting.Count == 0)
            return;

        foreach (var (occasionId, supperDate, occasionVersion) in affectedHosting)
        {
            try
            {
                await publisher.PublishHostingUpdatedAsync(
                    occasionId,
                    supperDate,
                    DeploymentCalendar.Monday(supperDate),
                    hostingRevision,
                    occasionVersion);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Member delete committed; failed to broadcast hosting_updated for {OccasionId}", occasionId);
            }
        }

        foreach (var monday in affectedHosting.Select(h => DeploymentCalendar.Monday(h.SupperDate)).Distinct().Order())
        {
            try
            {
                var currentMonday = calendar.Capture(clock.UtcNow).CurrentWeekStartDate;
                var weekOffset = (monday.DayNumber - currentMonday.DayNumber) / 7;
                var schedule = await scheduleRead.GetScheduleAsync(weekOffset);
                await publisher.PublishWeekUpdatedWithoutVotingRefreshAsync(schedule);
            }
            catch (Exception ex)
            {
                logger.LogWarning(ex, "Member delete committed; failed to broadcast week_updated for {WeekStart}", monday);
            }
        }
    }

    private static async Task UpsertSupperServingHeadcountAsync(
        RecipeDbContext db,
        DateOnly supperDate,
        int headcount,
        DateTimeOffset now)
    {
        var serving = await db.SupperServings.SingleOrDefaultAsync(s => s.Date == supperDate);
        if (serving is null)
        {
            db.SupperServings.Add(new SupperServing
            {
                Date = supperDate,
                OverrideServings = headcount,
                Version = Guid.NewGuid(),
                CreatedAt = now,
                UpdatedAt = now,
            });
            return;
        }

        serving.OverrideServings = headcount;
        serving.Version = Guid.NewGuid();
        serving.UpdatedAt = now;
    }
}
