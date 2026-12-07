using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;

namespace RecipeApi.Services;

public class FamilyService(IClock clock, RecipeDbContext db, DeploymentCalendar calendar,
    SupperProjectionInvalidation projectionInvalidation, ISupperProjectionPublisher projectionPublisher, VotingSession votingSession,
    IScheduleEventPublisher? publisher = null, ScheduleReadService? scheduleRead = null, ILogger<FamilyService>? logger = null)
{
    public const string BrowseViewModeStack = "stack";
    public const string BrowseViewModeList = "list";
    public const string BrowseSortModeAlphabetical = "alphabetical";
    public const string BrowseSortModeSmart = "smart";
    public const string CookingViewModeStepByStep = "step-by-step";
    public const string CookingViewModeAllSteps = "all-steps";
    public const string ContrastModeStandard = "standard";
    public const string ContrastModeHigh = "high";

    public async Task<List<FamilyMember>> GetAllFamilyMembers()
    {
        return await db.FamilyMembers
            .OrderBy(m => m.Name)
            .ToListAsync();
    }

    public async Task<FamilyMember> CreateFamilyMember(string name)
    {
        var trimmed = name.Trim();
        if (string.IsNullOrEmpty(trimmed))
            throw new ArgumentException("Family member name must not be empty.");

        FamilyMember member;
        bool automatic;
        IReadOnlyList<DateOnly> weeks;
        await using (var transaction = await SupperServingsService.BeginAsync(db, CancellationToken.None))
        {
            var before = await SupperServingsService.ReadUsualAsync(db, CancellationToken.None);
            automatic = before.Source == "family";
            var normalized = trimmed.ToLowerInvariant();
            var exists = await db.FamilyMembers.AnyAsync(m => m.Name.Trim().ToLower() == normalized);
            if (exists) throw new DuplicateFamilyMemberException("A family member with this name already exists.");
            member = new FamilyMember { Name = trimmed, CreatedAt = clock.UtcNow, UpdatedAt = clock.UtcNow };
            db.FamilyMembers.Add(member);
            try { await db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
            { throw new DuplicateFamilyMemberException("A family member with this name already exists."); }
            weeks = await EnlistMembershipChangeAsync(before);
            if (transaction is not null) await transaction.CommitAsync();
        }
        // Both notifications observe a committed/disposed transaction. Portions publish first.
        if (automatic) await projectionPublisher.PublishAsync(weeks);
        await votingSession.RefreshAfterMutationAsync();
        return member;
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        return ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }
            || ex.InnerException?.Message.Contains("UNIQUE constraint failed") == true
            || ex.InnerException?.Message.Contains("duplicate key value") == true;
    }

    public async Task<FamilyMember> UpdateFamilyMember(Guid id, string name)
    {
        var trimmed = name.Trim();
        if (string.IsNullOrEmpty(trimmed))
            throw new ArgumentException("Family member name must not be empty.");

        var member = await db.FamilyMembers.FindAsync(id)
            ?? throw new KeyNotFoundException($"Family member {id} not found.");

        member.Name = trimmed;
        member.UpdatedAt = clock.UtcNow;
        await db.SaveChangesAsync();
        return member;
    }

    public async Task<FamilyMember> UpdateFamilyMemberPreferences(
        Guid id,
        string? browseViewMode,
        string? preferredLanguage,
        string? cookingViewMode,
        string? contrastMode = null,
        string? browseSortMode = null)
    {
        var member = await db.FamilyMembers.FindAsync(id)
            ?? throw new KeyNotFoundException($"Family member {id} not found.");

        if (!string.IsNullOrEmpty(browseViewMode))
        {
            var normalizedMode = browseViewMode.Trim().ToLowerInvariant();
            if (normalizedMode is not (BrowseViewModeStack or BrowseViewModeList))
                throw new ArgumentException("browseViewMode must be stack or list.");
            member.BrowseViewMode = normalizedMode;
        }

        if (!string.IsNullOrEmpty(preferredLanguage))
        {
            var normalizedLang = preferredLanguage.Trim().ToLowerInvariant();
            if (normalizedLang is not ("en" or "fr"))
                throw new ArgumentException("preferredLanguage must be en or fr.");
            member.PreferredLanguage = normalizedLang;
        }

        if (!string.IsNullOrEmpty(cookingViewMode))
        {
            var normalizedCookingView = cookingViewMode.Trim().ToLowerInvariant();
            if (normalizedCookingView is not (CookingViewModeStepByStep or CookingViewModeAllSteps))
                throw new ArgumentException("cookingViewMode must be step-by-step or all-steps.");
            member.CookingViewMode = normalizedCookingView;
        }

        if (!string.IsNullOrEmpty(contrastMode))
        {
            var normalizedContrastMode = contrastMode.Trim().ToLowerInvariant();
            if (normalizedContrastMode is not (ContrastModeStandard or ContrastModeHigh))
                throw new ArgumentException("contrastMode must be standard or high.");
            member.ContrastMode = normalizedContrastMode;
        }

        if (!string.IsNullOrEmpty(browseSortMode))
        {
            var normalizedSortMode = browseSortMode.Trim().ToLowerInvariant();
            if (normalizedSortMode is not (BrowseSortModeAlphabetical or BrowseSortModeSmart))
                throw new ArgumentException("browseSortMode must be alphabetical or smart.");
            member.BrowseSortMode = normalizedSortMode;
        }

        if (string.IsNullOrEmpty(browseViewMode)
            && string.IsNullOrEmpty(preferredLanguage)
            && string.IsNullOrEmpty(cookingViewMode)
            && string.IsNullOrEmpty(contrastMode)
            && string.IsNullOrEmpty(browseSortMode))
            throw new ArgumentException("At least one preference must be supplied.");

        member.UpdatedAt = clock.UtcNow;
        await db.SaveChangesAsync();
        return member;
    }

    public async Task DeleteFamilyMember(Guid id)
    {
        bool automatic;
        IReadOnlyList<DateOnly> weeks;
        long? hostingRevision = null;
        var affectedHosting = new List<(Guid OccasionId, DateOnly SupperDate, int OccasionVersion)>();

        await using (var transaction = await SupperServingsService.BeginAsync(db, CancellationToken.None))
        {
            var activeOccasions = db.Database.IsRelational()
                ? await db.HostingOccasions
                    .FromSql($"SELECT * FROM hosting_occasions WHERE status <> 'cancelled' ORDER BY id FOR UPDATE")
                    .ToListAsync()
                : await db.HostingOccasions
                    .Where(h => h.Status != "cancelled")
                    .OrderBy(h => h.Id)
                    .ToListAsync();

            var before = await SupperServingsService.ReadUsualAsync(db, CancellationToken.None);
            automatic = before.Source == "family";
            var member = await db.FamilyMembers.FindAsync(id)
                ?? throw new KeyNotFoundException($"Family member {id} not found.");
            db.FamilyMembers.Remove(member);
            await db.SaveChangesAsync();

            var now = clock.UtcNow;
            var today = calendar.Capture(now).Today;
            var liveMembers = await db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id);

            foreach (var occasion in activeOccasions)
            {
                var doc = HostingProjection.ParseDocument(occasion.Document);
                var matching = doc.Participants.Where(p => p.FamilyMemberId == id).ToList();
                if (matching.Count == 0) continue;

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
                    var serving = await db.SupperServings.SingleOrDefaultAsync(s => s.Date == occasion.SupperDate);
                    if (serving is null)
                    {
                        db.SupperServings.Add(new SupperServing
                        {
                            Date = occasion.SupperDate,
                            OverrideServings = headcount,
                            Version = Guid.NewGuid(),
                            CreatedAt = now,
                            UpdatedAt = now,
                        });
                    }
                    else
                    {
                        serving.OverrideServings = headcount;
                        serving.Version = Guid.NewGuid();
                        serving.UpdatedAt = now;
                    }
                    affectedHosting.Add((occasion.Id, occasion.SupperDate, occasion.Version));
                }
            }

            if (activeOccasions.Count > 0)
                await db.SaveChangesAsync();

            weeks = await EnlistMembershipChangeAsync(before);

            if (affectedHosting.Count > 0)
            {
                var hostingWeeks = affectedHosting
                    .Select(h => DeploymentCalendar.Monday(h.SupperDate))
                    .Distinct()
                    .Order()
                    .ToArray();
                await projectionInvalidation.EnlistWeeksAsync(hostingWeeks, CancellationToken.None);
                hostingRevision = await ScheduleRevisionClock.BumpAsync(db, CancellationToken.None);
            }

            if (transaction is not null) await transaction.CommitAsync();
        }

        if (automatic) await projectionPublisher.PublishAsync(weeks);

        if (affectedHosting.Count > 0 && publisher is not null)
        {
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
                    logger?.LogWarning(ex, "Member delete committed; failed to broadcast hosting_updated for {OccasionId}", occasionId);
                }
            }

            if (scheduleRead is not null)
            {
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
                        logger?.LogWarning(ex, "Member delete committed; failed to broadcast week_updated for {WeekStart}", monday);
                    }
                }
            }
        }

        await votingSession.RefreshAfterMutationAsync();
    }

    private async Task<IReadOnlyList<DateOnly>> EnlistMembershipChangeAsync(SupperServingsService.UsualSnapshot before)
    {
        if (before.Source != "family") return [];
        var after = await SupperServingsService.ReadUsualAsync(db, CancellationToken.None);
        var weeks = await SupperServingsService.MaterializeInheritedAsync(db, clock, calendar, after.Count, CancellationToken.None);
        return await projectionInvalidation.EnlistWeeksAsync(weeks, CancellationToken.None);
    }
}
