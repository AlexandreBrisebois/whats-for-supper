using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Family;

namespace RecipeApi.Services;

public class FamilyService
{
    public const string BrowseViewModeStack = "stack";
    public const string BrowseViewModeList = "list";
    public const string BrowseSortModeAlphabetical = "alphabetical";
    public const string BrowseSortModeSmart = "smart";
    public const string CookingViewModeStepByStep = "step-by-step";
    public const string CookingViewModeAllSteps = "all-steps";
    public const string ContrastModeStandard = "standard";
    public const string ContrastModeHigh = "high";

    private readonly IClock _clock;
    private readonly RecipeDbContext _db;
    private readonly DeploymentCalendar _calendar;
    private readonly SupperProjectionInvalidation _projectionInvalidation;
    private readonly ISupperProjectionPublisher _projectionPublisher;
    private readonly VotingSession _votingSession;
    private readonly IScheduleEventPublisher _publisher;
    private readonly ScheduleReadService _scheduleRead;
    private readonly ILogger<FamilyService> _logger;

    [ActivatorUtilitiesConstructor]
    public FamilyService(
        IClock clock,
        RecipeDbContext db,
        DeploymentCalendar calendar,
        ISupperProjectionPublisher projectionPublisher,
        VotingSession votingSession,
        IScheduleEventPublisher publisher,
        ScheduleReadService scheduleRead,
        ILogger<FamilyService> logger)
        : this(
            clock,
            db,
            calendar,
            new SupperProjectionInvalidation(db, clock, calendar),
            projectionPublisher,
            votingSession,
            publisher,
            scheduleRead,
            logger)
    {
    }

    public FamilyService(
        IClock clock,
        RecipeDbContext db,
        DeploymentCalendar calendar,
        SupperProjectionInvalidation projectionInvalidation,
        ISupperProjectionPublisher projectionPublisher,
        VotingSession votingSession,
        IScheduleEventPublisher publisher,
        ScheduleReadService scheduleRead,
        ILogger<FamilyService> logger)
    {
        _clock = clock;
        _db = db;
        _calendar = calendar;
        _projectionInvalidation = projectionInvalidation;
        _projectionPublisher = projectionPublisher;
        _votingSession = votingSession;
        _publisher = publisher;
        _scheduleRead = scheduleRead;
        _logger = logger;
    }

    public async Task<List<FamilyMember>> GetAllFamilyMembers()
    {
        return await _db.FamilyMembers
            .OrderBy(m => m.Name)
            .ToListAsync();
    }

    public async Task<FamilyMember> CreateFamilyMember(string name)
    {
        var trimmed = ValidateNonEmptyName(name);

        FamilyMember member;
        bool automatic;
        IReadOnlyList<DateOnly> weeks;
        await using (var transaction = await SupperServingsService.BeginAsync(_db, CancellationToken.None))
        {
            var before = await SupperServingsService.ReadUsualAsync(_db, CancellationToken.None);
            automatic = before.Source == "family";
            var normalized = trimmed.ToLowerInvariant();
            var exists = await _db.FamilyMembers.AnyAsync(m => m.Name.Trim().ToLower() == normalized);
            if (exists) throw new DuplicateFamilyMemberException("A family member with this name already exists.");

            member = new FamilyMember { Name = trimmed, CreatedAt = _clock.UtcNow, UpdatedAt = _clock.UtcNow };
            _db.FamilyMembers.Add(member);
            try { await _db.SaveChangesAsync(); }
            catch (DbUpdateException ex) when (IsUniqueConstraintViolation(ex))
            { throw new DuplicateFamilyMemberException("A family member with this name already exists."); }

            weeks = await FamilyMembershipProjectionSync.EnlistMembershipChangeAsync(
                _db, _clock, _calendar, _projectionInvalidation, before);
            if (transaction is not null) await transaction.CommitAsync();
        }
        // Both notifications observe a committed/disposed transaction. Portions publish first.
        if (automatic) await _projectionPublisher.PublishAsync(weeks);
        await _votingSession.RefreshAfterMutationAsync();
        return member;
    }

    public async Task<FamilyMember> UpdateFamilyMember(Guid id, string name)
    {
        var trimmed = ValidateNonEmptyName(name);
        var member = await FindMemberOrThrowAsync(id);

        member.Name = trimmed;
        member.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync();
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
        var member = await FindMemberOrThrowAsync(id);

        FamilyMemberPreferenceValidator.Apply(
            member,
            browseViewMode,
            preferredLanguage,
            cookingViewMode,
            contrastMode,
            browseSortMode);

        member.UpdatedAt = _clock.UtcNow;
        await _db.SaveChangesAsync();
        return member;
    }

    public async Task DeleteFamilyMember(Guid id)
    {
        bool automatic;
        IReadOnlyList<DateOnly> weeks;
        long? hostingRevision = null;
        List<AffectedHostingOccasion> affectedHosting;

        await using (var transaction = await SupperServingsService.BeginAsync(_db, CancellationToken.None))
        {
            var activeOccasions = await FamilyMemberHostingCleanup.LoadActiveOccasionsForUpdateAsync(_db);
            var before = await SupperServingsService.ReadUsualAsync(_db, CancellationToken.None);
            automatic = before.Source == "family";

            var member = await FindMemberOrThrowAsync(id);
            _db.FamilyMembers.Remove(member);
            await _db.SaveChangesAsync();

            var now = _clock.UtcNow;
            var today = _calendar.Capture(now).Today;
            affectedHosting = await FamilyMemberHostingCleanup.CleanupDeletedMemberAsync(
                _db, activeOccasions, id, now, today);

            weeks = await FamilyMembershipProjectionSync.EnlistMembershipChangeAsync(
                _db, _clock, _calendar, _projectionInvalidation, before);

            if (affectedHosting.Count > 0)
            {
                var hostingWeeks = affectedHosting
                    .Select(h => DeploymentCalendar.Monday(h.SupperDate))
                    .Distinct()
                    .Order()
                    .ToArray();
                await _projectionInvalidation.EnlistWeeksAsync(hostingWeeks, CancellationToken.None);
                hostingRevision = await ScheduleRevisionClock.BumpAsync(_db, CancellationToken.None);
            }

            if (transaction is not null) await transaction.CommitAsync();
        }

        if (automatic) await _projectionPublisher.PublishAsync(weeks);

        await FamilyMemberHostingCleanup.PublishAffectedHostingAsync(
            affectedHosting, hostingRevision, _publisher, _scheduleRead, _calendar, _clock, _logger);

        await _votingSession.RefreshAfterMutationAsync();
    }

    private async Task<FamilyMember> FindMemberOrThrowAsync(Guid id) =>
        await _db.FamilyMembers.FindAsync(id)
            ?? throw new KeyNotFoundException($"Family member {id} not found.");

    private static string ValidateNonEmptyName(string name)
    {
        var trimmed = name.Trim();
        if (string.IsNullOrEmpty(trimmed))
            throw new ArgumentException("Family member name must not be empty.");
        return trimmed;
    }

    private static bool IsUniqueConstraintViolation(DbUpdateException ex)
    {
        return ex.InnerException is Npgsql.PostgresException { SqlState: "23505" }
            || ex.InnerException?.Message.Contains("UNIQUE constraint failed") == true
            || ex.InnerException?.Message.Contains("duplicate key value") == true;
    }
}
