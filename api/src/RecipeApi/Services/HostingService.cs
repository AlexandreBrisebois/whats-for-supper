using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Data;
using RecipeApi.Dto;
using RecipeApi.Infrastructure;
using RecipeApi.Models;
using RecipeApi.Services.Recipes;

namespace RecipeApi.Services;

public sealed class HostingValidationException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingNotFoundException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingConflictException(
    string code,
    string message,
    string? currentStatus = null,
    Guid? occasionId = null,
    string? occasionTitle = null) : Exception(message)
{
    public string Code { get; } = code;
    public string? CurrentStatus { get; } = currentStatus;
    public Guid? OccasionId { get; } = occasionId;
    public string? OccasionTitle { get; } = occasionTitle;
}

public sealed class HostingGoneException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingForbiddenException(string code, string message) : Exception(message)
{
    public string Code { get; } = code;
}

public sealed class HostingTooManyRequestsException(string code, string message, int retryAfterSeconds) : Exception(message)
{
    public string Code { get; } = code;
    public int RetryAfterSeconds { get; } = retryAfterSeconds;
}

public sealed class HostingSecretUnavailableException(string message) : Exception(message);

public sealed class HostingService(
    RecipeDbContext db,
    HostingWriteCoordinator coordinator,
    IClock clock,
    DeploymentCalendar calendar,
    IConfiguration configuration,
    IScheduleEventPublisher publisher,
    ScheduleService scheduleService,
    SupperProjectionInvalidation projectionInvalidation,
    ILogger<HostingService> logger,
    GroceryRecomputeService? groceryRecomputeService = null)
{
    private static readonly byte[] TokenHkdfInfo = "hosting-guest-token-v1"u8.ToArray();
    private static readonly byte[] GrantHkdfInfo = "hosting-handoff-grant-v1"u8.ToArray();
    private static readonly TimeSpan GrantLifetime = TimeSpan.FromMinutes(30);

    private sealed record GrantClaims(
        Guid OccasionId,
        Guid TargetParticipantId,
        Guid OwnerParticipantId,
        int TargetTokenVersion,
        long ExpiresAtUnix);

    public async Task<HostingSetupDefaultsDto> GetSetupDefaultsAsync(CancellationToken ct = default)
    {
        var members = await db.FamilyMembers.AsNoTracking()
            .OrderBy(m => m.Name)
            .ToListAsync(ct);

        var occasions = await db.HostingOccasions.AsNoTracking()
            .OrderBy(o => o.Status == "cancelled" ? 1 : 0)
            .ThenByDescending(o => o.SupperDate)
            .ThenByDescending(o => o.CreatedAt)
            .Take(200)
            .ToListAsync(ct);

        var parsedOccasions = occasions
            .Select(o => (Occasion: o, Doc: HostingProjection.ParseDocument(o.Document)))
            .ToList();

        var result = new List<HostingSetupDefaultMemberDto>(members.Count);
        foreach (var member in members)
        {
            string? remembered = null;
            string? rememberedFrom = null;
            foreach (var (occ, doc) in parsedOccasions)
            {
                var match = doc.Participants.FirstOrDefault(p =>
                    p.Active
                    && string.Equals(p.Kind, "household", StringComparison.Ordinal)
                    && p.FamilyMemberId == member.Id
                    && !string.IsNullOrWhiteSpace(p.DietaryRestrictions));
                if (match is not null)
                {
                    remembered = match.DietaryRestrictions!.Trim();
                    rememberedFrom = HostingProjection.DisplayTitle(doc.Title);
                    break;
                }
            }

            result.Add(new HostingSetupDefaultMemberDto(member.Id, member.Name, remembered, rememberedFrom));
        }

        return new HostingSetupDefaultsDto(result);
    }

    public async Task<HostingPastGuestsDto> GetPastGuestsAsync(
        string? q,
        Guid? excludeOccasionId,
        CancellationToken ct = default)
    {
        var today = calendar.Capture(clock.UtcNow).Today;
        var query = db.HostingOccasions.AsNoTracking()
            .Where(o => o.SupperDate < today || o.Status == "cancelled");

        if (excludeOccasionId is { } excludedId)
            query = query.Where(o => o.Id != excludedId);

        var candidates = await query
            .OrderByDescending(o => o.SupperDate)
            .ThenByDescending(o => o.CreatedAt)
            .ToListAsync(ct);

        var filter = q?.Trim();
        var results = new List<HostingPastOccasionDto>();
        foreach (var occasion in candidates)
        {
            var doc = HostingProjection.ParseDocument(occasion.Document);
            var displayTitle = HostingProjection.DisplayTitle(doc.Title);
            if (!string.IsNullOrEmpty(filter)
                && !displayTitle.Contains(filter, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            var isCancelled = string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal);
            var guests = new List<HostingPastGuestItemDto>();
            foreach (var p in doc.Participants)
            {
                if (!p.Active || !string.Equals(p.Kind, "guest", StringComparison.Ordinal))
                    continue;

                if (isCancelled && p.AddedBy is not null)
                {
                    if (!doc.Votes.TryGetValue(p.Id, out var votes) || votes.Count == 0)
                        continue;
                }

                guests.Add(new HostingPastGuestItemDto(p.Name, p.DietaryRestrictions));
            }

            results.Add(new HostingPastOccasionDto(
                occasion.Id,
                displayTitle,
                occasion.SupperDate,
                guests.Count,
                guests));

            if (results.Count >= 50)
                break;
        }

        return new HostingPastGuestsDto(results);
    }

    public async Task<(HostingOverviewDto Overview, bool Replay)> CreateOccasionAsync(
        CreateHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var cal = calendar.Capture(clock.UtcNow);
        if (dto.SupperDate == default || dto.SupperDate < cal.Today)
            throw new HostingValidationException("INVALID_DATE", "Choose today or a future date.");

        var trimmedTitle = (dto.Title ?? "").Trim();
        if (trimmedTitle.EnumerateRunes().Count() > 80)
            throw new HostingValidationException("TITLE_TOO_LONG", "Keep the name under 80 characters");

        var seenGuestNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var normalizedGuests = new List<(string Name, string? Dietary)>();
        if (dto.Guests is not null)
        {
            foreach (var guest in dto.Guests)
            {
                var guestName = (guest.Name ?? "").Trim();
                var runeCount = guestName.EnumerateRunes().Count();
                if (runeCount is < 1 or > 60)
                    throw new HostingValidationException("INVALID_GUEST_NAME", "Enter a name (1-60 characters)");
                if (!seenGuestNames.Add(guestName))
                    throw new HostingValidationException("DUPLICATE_GUEST_NAME", $"{guestName} is already on the list");

                var dietary = NormalizeDietaryRestrictions(guest.DietaryRestrictions);
                normalizedGuests.Add((guestName, dietary));
            }
        }

        var memberDietaryMap = new Dictionary<Guid, string?>();
        if (dto.MemberDietaryRestrictions is not null)
        {
            foreach (var item in dto.MemberDietaryRestrictions)
            {
                if (item.FamilyMemberId == Guid.Empty)
                    throw new HostingValidationException("INVALID_FAMILY_MEMBER", "Valid familyMemberId is required.");
                memberDietaryMap[item.FamilyMemberId] = NormalizeDietaryRestrictions(item.DietaryRestrictions);
            }
        }

        var excludedIds = (dto.ExcludedFamilyMemberIds ?? []).ToHashSet();
        var inputHash = ComputeHash(new
        {
            kind = "create",
            dto.SupperDate,
            title = trimmedTitle,
            excluded = excludedIds.Order().ToArray(),
            guests = normalizedGuests.Select(g => new { g.Name, g.Dietary }).ToArray(),
            memberDietary = memberDietaryMap.OrderBy(kv => kv.Key).Select(kv => new { kv.Key, kv.Value }).ToArray(),
        });

        var replay = false;
        HostingOccasion? createdOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            null,
            async (txDb, _) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                var occupiedEvent = await txDb.CalendarEvents.AsNoTracking()
                    .AnyAsync(e => e.Date == dto.SupperDate && e.MealSlot == 0, ct);
                var occupiedOccasion = await txDb.HostingOccasions.AsNoTracking()
                    .AnyAsync(h => h.SupperDate == dto.SupperDate && h.Status != "cancelled", ct);
                if (occupiedEvent || occupiedOccasion)
                {
                    throw new HostingConflictException("DATE_OCCUPIED", "That date already has a planned supper or hosting occasion.");
                }

                var now = clock.UtcNow;
                var monday = DeploymentCalendar.Monday(dto.SupperDate);
                if (!await txDb.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday, ct))
                {
                    txDb.WeeklyPlans.Add(new WeeklyPlan
                    {
                        Id = Guid.NewGuid(),
                        WeekStartDate = monday,
                        Status = WeeklyPlanStatus.Draft,
                        CreatedAt = now,
                    });
                }

                var entry = new CalendarEvent
                {
                    Id = Guid.NewGuid(),
                    Date = dto.SupperDate,
                    MealSlot = 0,
                    Status = CalendarEventStatus.Planned,
                };
                txDb.CalendarEvents.Add(entry);

                var members = await txDb.FamilyMembers.AsNoTracking()
                    .OrderBy(m => m.Name)
                    .ToListAsync(ct);

                var doc = new HostingDocument
                {
                    SchemaVersion = 1,
                    Title = trimmedTitle,
                };

                foreach (var member in members)
                {
                    var dietary = memberDietaryMap.GetValueOrDefault(member.Id);
                    doc.Participants.Add(new HostingParticipantDocumentItem
                    {
                        Id = Guid.NewGuid(),
                        Kind = "household",
                        FamilyMemberId = member.Id,
                        Name = member.Name,
                        Included = !excludedIds.Contains(member.Id),
                        Active = true,
                        TokenVersion = 1,
                        DietaryRestrictions = dietary,
                        DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                    });
                }

                foreach (var (guestName, dietary) in normalizedGuests)
                {
                    doc.Participants.Add(new HostingParticipantDocumentItem
                    {
                        Id = Guid.NewGuid(),
                        Kind = "guest",
                        Name = guestName,
                        Included = true,
                        Active = true,
                        TokenVersion = 1,
                        DietaryRestrictions = dietary,
                        DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                    });
                }

                var headcount = Math.Max(1, doc.Participants.Count(p => p.Active && p.Included));
                var serving = await txDb.SupperServings.SingleOrDefaultAsync(s => s.Date == dto.SupperDate, ct);
                if (serving is null)
                {
                    txDb.SupperServings.Add(new SupperServing
                    {
                        Date = dto.SupperDate,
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

                createdOccasion = new HostingOccasion
                {
                    Id = Guid.NewGuid(),
                    ScheduleEntryId = entry.Id,
                    SupperDate = dto.SupperDate,
                    Status = "open",
                    Version = 1,
                    Document = HostingProjection.SerializeDocument(doc),
                    CreatedAt = now,
                    UpdatedAt = now,
                };
                txDb.HostingOccasions.Add(createdOccasion);
                await txDb.SaveChangesAsync(ct);

                await projectionInvalidation.EnlistWeeksAsync([monday], ct);

                var built = await BuildOverviewAsync(txDb, createdOccasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = createdOccasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && createdOccasion is not null)
        {
            await PublishHostingAndWeekAsync(createdOccasion.Id, createdOccasion.SupperDate, revision, createdOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return (overview, replay);
    }

    public async Task<HostingOverviewDto> PatchOccasionAsync(
        Guid id,
        PatchHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        if (dto.ToggleFamilyMemberId is { } toggleMemberId)
        {
            if (dto.Included is not { } included || dto.Title is not null)
                throw new HostingValidationException("INVALID_PATCH", "Specify included without title when toggling a household member.");

            var inputHash = ComputeHash(new { kind = "patchToggle", id, toggleMemberId, included });
            var replay = false;
            HostingOccasion? updatedOccasion = null;

            var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
                db,
                id,
                async (txDb, occasion) =>
                {
                    var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                        .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                    if (existingOutcome is not null)
                    {
                        if (existingOutcome.InputHash != inputHash)
                            throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                        replay = true;
                        var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                        return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                    }

                    if (occasion is null)
                        throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                    var doc = HostingProjection.ParseDocument(occasion.Document);
                    if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                    {
                        throw new HostingConflictException(
                            "OCCASION_CANCELLED",
                            "Occasion was cancelled.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }

                    var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                    if (!liveMembers.TryGetValue(toggleMemberId, out var member))
                        throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Household member not found.");

                    var now = clock.UtcNow;
                    var participant = doc.Participants.FirstOrDefault(p =>
                        p.Active && string.Equals(p.Kind, "household", StringComparison.Ordinal) && p.FamilyMemberId == toggleMemberId);
                    if (participant is not null)
                    {
                        participant.Included = included;
                    }
                    else if (included)
                    {
                        doc.Participants.Add(new HostingParticipantDocumentItem
                        {
                            Id = Guid.NewGuid(),
                            Kind = "household",
                            FamilyMemberId = member.Id,
                            Name = member.Name,
                            Included = true,
                            Active = true,
                            TokenVersion = 1,
                        });
                    }

                    occasion.Version++;
                    occasion.UpdatedAt = now;
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                    await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                    var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                    txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                    {
                        Id = dto.MutationId,
                        OccasionId = occasion.Id,
                        InputHash = inputHash,
                        Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                        CreatedAt = now,
                    });
                    await txDb.SaveChangesAsync(ct);

                    updatedOccasion = occasion;
                    return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
                },
                ct);

            if (!replay && updatedOccasion is not null)
            {
                if (string.Equals(updatedOccasion.Status, "chosen", StringComparison.Ordinal))
                    await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
                await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
            }

            return overview;
        }

        if (dto.Title is null || dto.Included is not null)
            throw new HostingValidationException("INVALID_PATCH", "Specify either title or toggleFamilyMemberId.");

        var trimmedTitle = dto.Title.Trim();
        if (trimmedTitle.EnumerateRunes().Count() > 80)
            throw new HostingValidationException("TITLE_TOO_LONG", "Keep the name under 80 characters");

        var titleHash = ComputeHash(new { kind = "patchTitle", id, title = trimmedTitle });
        var titleReplay = false;
        HostingOccasion? titleOccasion = null;

        var (titleOverview, titleRevision) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != titleHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    titleReplay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var now = clock.UtcNow;
                doc.Title = trimmedTitle;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = titleHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                titleOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!titleReplay && titleOccasion is not null)
        {
            await PublishHostingAndWeekAsync(titleOccasion.Id, titleOccasion.SupperDate, titleRevision, titleOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return titleOverview;
    }

    public async Task<HostingOverviewDto> AddParticipantAsync(
        Guid id,
        AddHostingParticipantDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var guestName = (dto.Name ?? "").Trim();
        var runeCount = guestName.EnumerateRunes().Count();
        if (runeCount is < 1 or > 60)
            throw new HostingValidationException("INVALID_GUEST_NAME", "Enter a name (1-60 characters)");

        var dietary = NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var inputHash = ComputeHash(new { kind = "addParticipant", id, guestName, dietary });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                EnsureUniqueActiveParticipantName(doc, liveMembers, guestName);

                var now = clock.UtcNow;
                doc.Participants.Add(new HostingParticipantDocumentItem
                {
                    Id = Guid.NewGuid(),
                    Kind = "guest",
                    Name = guestName,
                    Included = true,
                    Active = true,
                    TokenVersion = 1,
                    DietaryRestrictions = dietary,
                    DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                });

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            if (string.Equals(updatedOccasion.Status, "chosen", StringComparison.Ordinal))
                await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> RemoveParticipantAsync(
        Guid id,
        Guid participantId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var inputHash = ComputeHash(new { kind = "removeParticipant", id, participantId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                if (mutationId is { } mid && mid != Guid.Empty)
                {
                    var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                        .SingleOrDefaultAsync(x => x.Id == mid, ct);
                    if (existingOutcome is not null)
                    {
                        if (existingOutcome.InputHash != inputHash)
                            throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                        replay = true;
                        var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                        return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                    }
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var participant = doc.Participants.SingleOrDefault(p => p.Id == participantId && p.Active);
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Guest participant not found.");

                if (string.Equals(participant.Kind, "household", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "CANNOT_REMOVE_HOUSEHOLD_MEMBER",
                        "Household members cannot be removed; toggle them out instead.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var now = clock.UtcNow;
                participant.Active = false;
                participant.DietaryRestrictions = null;
                participant.DietaryRestrictionsUpdatedAt = null;
                doc.Votes.Remove(participant.Id);

                var tokens = await txDb.HostingGuestTokens
                    .Where(t => t.OccasionId == occasion.Id && t.ParticipantId == participant.Id)
                    .ToListAsync(ct);
                if (tokens.Count > 0)
                    txDb.HostingGuestTokens.RemoveRange(tokens);

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                if (mutationId is { } saveMid && saveMid != Guid.Empty)
                {
                    txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                    {
                        Id = saveMid,
                        OccasionId = occasion.Id,
                        InputHash = inputHash,
                        Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                        CreatedAt = now,
                    });
                }
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            if (string.Equals(updatedOccasion.Status, "chosen", StringComparison.Ordinal))
                await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> RemoveCandidateAsync(
        Guid id,
        Guid recipeId,
        Guid? mutationId,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        var inputHash = ComputeHash(new { kind = "removeCandidate", id, recipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                if (mutationId is { } mid && mid != Guid.Empty)
                {
                    var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                        .SingleOrDefaultAsync(x => x.Id == mid, ct);
                    if (existingOutcome is not null)
                    {
                        if (existingOutcome.InputHash != inputHash)
                            throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                        replay = true;
                        var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                        return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                    }
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal)
                    && !string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_LOCKED",
                        "Dishes for this occasion are locked.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    var activeChosenId = occasion.ScheduleEntryId is { } entryId
                        ? await txDb.SupperDishes.AsNoTracking()
                            .Where(d => d.OccurrenceId == entryId)
                            .OrderBy(d => d.Position)
                            .ThenBy(d => d.RecipeId)
                            .Select(d => (Guid?)d.RecipeId)
                            .FirstOrDefaultAsync(ct)
                        : null;
                    if (activeChosenId == recipeId)
                    {
                        throw new HostingConflictException(
                            "OCCASION_LOCKED",
                            "The active chosen dish cannot be removed. Change the dish first.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                }

                var idx = doc.Shortlist.FindIndex(s => s.RecipeId == recipeId);
                if (idx < 0)
                    throw new HostingNotFoundException("CANDIDATE_NOT_FOUND", "Dish is not on the shortlist.");

                doc.Shortlist.RemoveAt(idx);
                foreach (var participantVotes in doc.Votes.Values)
                    participantVotes.Remove(recipeId);

                var now = clock.UtcNow;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                if (mutationId is { } saveMid && saveMid != Guid.Empty)
                {
                    txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                    {
                        Id = saveMid,
                        OccasionId = occasion.Id,
                        InputHash = inputHash,
                        Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                        CreatedAt = now,
                    });
                    await txDb.SaveChangesAsync(ct);
                }

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> UpdateParticipantDietaryRestrictionsAsync(
        Guid id,
        Guid participantId,
        UpdateHostingDietaryRestrictionsDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var normalized = NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var inputHash = ComputeHash(new { kind = "updateHostDietary", id, participantId, normalized });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, _) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var participant = doc.Participants.SingleOrDefault(p =>
                    p.Id == participantId
                    && p.Active
                    && (string.Equals(p.Kind, "guest", StringComparison.Ordinal)
                        || (p.FamilyMemberId is { } mid && liveMembers.ContainsKey(mid))));
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active participant not found.");

                var now = clock.UtcNow;
                participant.DietaryRestrictions = normalized;
                participant.DietaryRestrictionsUpdatedAt = normalized is null ? null : now;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: false);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> GetOverviewAsync(Guid id, Guid? activeFamilyMemberId, CancellationToken ct = default)
    {
        var occasion = await db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

        return await BuildOverviewAsync(db, occasion, activeFamilyMemberId, ct);
    }

    public async Task<HostingParticipantVotesDto> GetParticipantVotesAsync(
        Guid id,
        Guid participantId,
        CancellationToken ct = default)
    {
        var occasion = await db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var liveMembers = await db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        var participant = doc.Participants.SingleOrDefault(p =>
            p.Id == participantId
            && string.Equals(p.Kind, "household", StringComparison.Ordinal)
            && HostingProjection.IsLiveIncludedParticipant(p, liveMembers));
        if (participant is null)
            throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Included household participant not found.");

        var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var liveShortlistIds = shortlistIds.Length == 0
            ? new HashSet<Guid>()
            : await db.Recipes.AsNoTracking()
                .Where(r => shortlistIds.Contains(r.Id))
                .Select(r => r.Id)
                .ToHashSetAsync(ct);

        var votes = new Dictionary<string, string>();
        if (doc.Votes.TryGetValue(participant.Id, out var rawVotes))
        {
            foreach (var rid in doc.Shortlist.Select(s => s.RecipeId).Where(liveShortlistIds.Contains))
            {
                if (rawVotes.TryGetValue(rid, out var v))
                    votes[rid.ToString("D")] = v;
            }
        }

        return new HostingParticipantVotesDto(
            participant.Id,
            HostingProjection.ResolveParticipantName(participant, liveMembers),
            votes);
    }

    public async Task<HostingOverviewDto> CastHouseholdVoteAsync(
        Guid id,
        CastHostingHouseholdVoteDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty
            || dto.ParticipantId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.Vote is not ("like" or "pass"))
        {
            throw new HostingValidationException("INVALID_VOTE", "participantId, recipeId, vote ('like' or 'pass'), and mutationId are required.");
        }

        var inputHash = ComputeHash(new { kind = "hostVote", id, dto.ParticipantId, dto.RecipeId, dto.Vote });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal) ? "OCCASION_CANCELLED" : "OCCASION_CHOSEN",
                        "Voting is closed for this occasion.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                var participant = doc.Participants.SingleOrDefault(p =>
                    p.Id == dto.ParticipantId
                    && string.Equals(p.Kind, "household", StringComparison.Ordinal)
                    && HostingProjection.IsLiveIncludedParticipant(p, liveMembers));
                if (participant is null)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Included household participant not found.");

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveShortlistIds = shortlistIds.Count == 0
                    ? []
                    : await txDb.Recipes.AsNoTracking()
                        .Where(r => shortlistIds.Contains(r.Id))
                        .Select(r => r.Id)
                        .ToListAsync(ct);

                if (!liveShortlistIds.Contains(dto.RecipeId))
                    throw new HostingNotFoundException("DISH_NOT_IN_SHORTLIST", "Dish is not on the live shortlist.");

                var now = clock.UtcNow;
                if (!doc.Votes.TryGetValue(participant.Id, out var participantVotes))
                {
                    participantVotes = new Dictionary<Guid, string>();
                    doc.Votes[participant.Id] = participantVotes;
                }
                participantVotes[dto.RecipeId] = dto.Vote;

                if (liveShortlistIds.Count > 0 && liveShortlistIds.All(participantVotes.ContainsKey) && participant.CompletedAt is null)
                {
                    participant.CompletedAt = now;
                }

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> ChooseWinnerAsync(
        Guid id,
        ChooseHostingWinnerDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty
            || dto.RecipeId == Guid.Empty
            || dto.ExpectedStatus is not ("open" or "chosen" or "cancelled"))
        {
            throw new HostingValidationException("INVALID_CHOOSE", "recipeId, expectedStatus, and mutationId are required.");
        }

        var inputHash = ComputeHash(new { kind = "choose", id, dto.RecipeId, dto.ExpectedStatus });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (!string.Equals(occasion.Status, dto.ExpectedStatus, StringComparison.Ordinal)
                    || !string.Equals(occasion.Status, "open", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "STATUS_MISMATCH",
                        $"Occasion is currently {occasion.Status}.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = occasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                {
                    entry = new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = occasion.SupperDate,
                        MealSlot = 0,
                        Status = CalendarEventStatus.Planned,
                    };
                    txDb.CalendarEvents.Add(entry);
                    occasion.ScheduleEntryId = entry.Id;
                }

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = clock.UtcNow;
                occasion.Status = "chosen";
                occasion.Version++;
                occasion.UpdatedAt = now;

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> ChangeDishAsync(
        Guid id,
        ChangeHostingDishDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_DISH_CHANGE", "recipeId and mutationId are required.");

        var inputHash = ComputeHash(new { kind = "changeDish", id, dto.RecipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (!string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "STATUS_MISMATCH",
                        "Dish can only be changed when the occasion is chosen.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipe = await txDb.Recipes.SingleOrDefaultAsync(r => r.Id == dto.RecipeId, ct)
                    ?? throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var entry = occasion.ScheduleEntryId is { } entryId
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).ThenInclude(d => d.Recipe).SingleOrDefaultAsync(e => e.Id == entryId, ct)
                    : null;
                if (entry is null)
                    throw new HostingNotFoundException("SCHEDULE_ENTRY_NOT_FOUND", "Hosting schedule entry not found.");

                await SupperDishes.SetHeadlineAsync(txDb, entry, recipe, ct);

                var now = clock.UtcNow;
                if (doc.Shortlist.All(s => s.RecipeId != recipe.Id))
                {
                    doc.Shortlist.Add(new HostingShortlistDocumentItem
                    {
                        RecipeId = recipe.Id,
                        AddedAt = now,
                        AddedAfterChosen = true,
                    });
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                }
                occasion.Version++;
                occasion.UpdatedAt = now;
                await txDb.SaveChangesAsync(ct);

                await projectionInvalidation.EnlistWeeksAsync([DeploymentCalendar.Monday(occasion.SupperDate)], ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<MoveHostingDateResultDto> MoveDateAsync(
        Guid id,
        MoveHostingDateDto dto,
        DateOnly? referenceWeekStartDate,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var context = calendar.Capture(clock.UtcNow, referenceWeekStartDate);
        if (dto.Date == default || dto.Date < context.Today)
            throw new HostingValidationException("INVALID_DATE", "Choose today or a future date.");

        if (dto.CookedDisposition is not (null or "reset" or "preserve"))
            throw new HostingValidationException("INVALID_COOKED_DISPOSITION", "cookedDisposition must be 'reset' or 'preserve'.");

        if (dto.Displaced is { } displacedReq)
        {
            if (displacedReq.Action is not ("tomorrow" or "next_week" or "drop"))
                throw new HostingValidationException("INVALID_DISPLACED_ACTION", "displaced.action must be 'tomorrow', 'next_week', or 'drop'.");
            if (displacedReq.CookedDisposition is not (null or "reset" or "preserve"))
                throw new HostingValidationException("INVALID_COOKED_DISPOSITION", "cookedDisposition must be 'reset' or 'preserve'.");
            if (displacedReq.CookedDisposition is not null && displacedReq.Action != "next_week")
                throw new HostingValidationException("INVALID_COOKED_DISPOSITION", "cookedDisposition is only supported for next_week.");
            if (displacedReq.ExpectedPlanToken is not null && !ScheduleService.IsRemovalToken(displacedReq.ExpectedPlanToken))
                throw new HostingValidationException("INVALID_PLAN_TOKEN", "expectedPlanToken must be a valid captured plan token.");
        }

        var inputHash = ComputeHash(new
        {
            kind = "moveDate",
            id,
            dto.Date,
            referenceWeekStartDate,
            sourceCookedDisposition = dto.CookedDisposition,
            displacedAction = dto.Displaced?.Action,
            expectedPlanToken = dto.Displaced?.ExpectedPlanToken,
            cookedDisposition = dto.Displaced?.CookedDisposition,
        });

        var replay = false;
        HostingOccasion? updatedOccasion = null;
        var affectedMondays = new SortedSet<DateOnly>();

        var (result, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<MoveHostingDateResultDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<MoveHostingDateResultDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (occasion.SupperDate == dto.Date)
                    throw new HostingValidationException("SAME_DATE", "Choose a different date.");

                var conflictingOccasion = await txDb.HostingOccasions.AsNoTracking()
                    .FirstOrDefaultAsync(h => h.Id != occasion.Id && h.SupperDate == dto.Date && h.Status != "cancelled", ct);
                if (conflictingOccasion is not null)
                {
                    var conflictDoc = HostingProjection.ParseDocument(conflictingOccasion.Document);
                    throw new HostingConflictException(
                        "TARGET_DATE_HAS_OCCASION",
                        "That date already has another hosting occasion.",
                        conflictingOccasion.Status,
                        conflictingOccasion.Id,
                        HostingProjection.DisplayTitle(conflictDoc.Title));
                }

                var hostEntry = occasion.ScheduleEntryId is { } eid
                    ? await txDb.CalendarEvents.Include(e => e.Dishes).SingleOrDefaultAsync(e => e.Id == eid, ct)
                    : null;

                var displacedEntry = await txDb.CalendarEvents
                    .Include(e => e.Dishes)
                    .ThenInclude(d => d.Recipe)
                    .SingleOrDefaultAsync(e => e.Date == dto.Date && e.MealSlot == 0, ct);

                if (displacedEntry is null && dto.Displaced?.ExpectedPlanToken is not null)
                    throw new HostingConflictException("TARGET_DATE_OCCUPIED", "The plan on that date changed. Refresh and try again.");

                if (displacedEntry is not null)
                {
                    if (dto.Displaced is null)
                        throw new HostingConflictException("TARGET_DATE_OCCUPIED", "That date already has a planned supper or non-cooking plan.");
                    if (dto.Displaced.ExpectedPlanToken is { } token && ScheduleService.PlanToken(displacedEntry) != token)
                        throw new HostingConflictException("TARGET_DATE_OCCUPIED", "The plan on that date changed. Refresh and try again.");
                }

                // Plan displaced movement BEFORE mutating any rows so 409 validations fail cleanly.
                (DateOnly LandingDate, List<(CalendarEvent Entry, DateOnly LandingDate)> ChainMoves)? tomorrowPlan = null;
                DateOnly? nextWeekLanding = null;
                if (displacedEntry is not null)
                {
                    switch (dto.Displaced!.Action)
                    {
                        case "tomorrow":
                            tomorrowPlan = await PlanDisplacedTomorrowAsync(txDb, occasion.Id, hostEntry?.Id, dto.Date, displacedEntry, context, ct);
                            break;
                        case "next_week":
                            nextWeekLanding = await PlanDisplacedNextWeekAsync(txDb, occasion.Id, hostEntry?.Id, dto.Date, displacedEntry, context, ct);
                            break;
                    }
                }

                var now = clock.UtcNow;
                var oldDate = occasion.SupperDate;
                affectedMondays.Add(DeploymentCalendar.Monday(oldDate));
                affectedMondays.Add(DeploymentCalendar.Monday(dto.Date));

                DateOnly? displacedDestinationDate = null;
                if (displacedEntry is not null)
                {
                    // Vacate hostEntry from oldDate first so any 3-way rotation (e.g. displaced -> ... -> oldDate) never collides on (date, meal_slot).
                    if (hostEntry is not null)
                    {
                        hostEntry.Date = DateOnly.MinValue;
                        await txDb.SaveChangesAsync(ct);
                    }

                    displacedDestinationDate = await ExecuteDisplacedMoveAsync(
                        txDb,
                        displacedEntry,
                        dto.Displaced!,
                        tomorrowPlan,
                        nextWeekLanding,
                        affectedMondays,
                        now,
                        ct);
                }

                foreach (var monday in affectedMondays)
                    await EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

                var hostRecalcIds = new HashSet<Guid>();
                if (hostEntry is null)
                {
                    hostEntry = new CalendarEvent
                    {
                        Id = Guid.NewGuid(),
                        Date = dto.Date,
                        MealSlot = 0,
                        Status = CalendarEventStatus.Planned,
                    };
                    txDb.CalendarEvents.Add(hostEntry);
                    occasion.ScheduleEntryId = hostEntry.Id;
                }
                else
                {
                    var hostWasCooked = hostEntry.Status == CalendarEventStatus.Cooked;
                    var hostPreparedDishIds = hostEntry.Dishes
                        .Where(d => d.PreparedAtUtc is not null)
                        .Select(d => d.RecipeId)
                        .Distinct()
                        .ToList();
                    var hostHasAnyPrepared = hostWasCooked || hostPreparedDishIds.Count > 0;
                    var preserveHostPrepared = hostHasAnyPrepared && dto.CookedDisposition == "preserve";

                    if (hostHasAnyPrepared && !preserveHostPrepared)
                    {
                        foreach (var rid in hostPreparedDishIds) hostRecalcIds.Add(rid);
                        if (hostWasCooked)
                        {
                            foreach (var dish in hostEntry.Dishes) hostRecalcIds.Add(dish.RecipeId);
                        }

                        hostEntry.Status = CalendarEventStatus.Planned;
                        hostEntry.PreparedOn = null;
                        hostEntry.PreparedAtUtc = null;
                        hostEntry.PreparedServings = null;
                        hostEntry.PreparedOriginalServings = null;
                        hostEntry.PreparationPlanToken = null;
                        hostEntry.PreparationServingVersion = null;
                        foreach (var dish in hostEntry.Dishes)
                        {
                            dish.PreparedOn = null;
                            dish.PreparedAtUtc = null;
                        }
                    }

                    hostEntry.Date = dto.Date;
                }

                occasion.SupperDate = dto.Date;
                occasion.Version++;
                occasion.UpdatedAt = now;
                await txDb.SaveChangesAsync(ct);

                if (hostRecalcIds.Count > 0)
                {
                    foreach (var rid in hostRecalcIds)
                        await RecalculateLastCookedDateAsync(txDb, rid, ct);
                    await txDb.SaveChangesAsync(ct);
                }

                var usual = (await SupperServingsService.ReadUsualAsync(txDb, ct)).Count;
                var oldServing = await txDb.SupperServings.SingleOrDefaultAsync(s => s.Date == oldDate, ct);
                if (oldServing is not null)
                {
                    oldServing.OverrideServings = null;
                    if (oldDate < context.Today || oldServing.InheritedServings is null)
                        oldServing.InheritedServings = usual;
                    oldServing.Version = Guid.NewGuid();
                    oldServing.UpdatedAt = now;
                    await txDb.SaveChangesAsync(ct);
                }

                var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, dto.Date, now, ct);

                var mondaysArray = affectedMondays.ToArray();
                await SupperServingsService.MaterializeInheritedAsync(txDb, clock, calendar, usual, ct, mondaysArray, preserveOverrides: true);
                await projectionInvalidation.EnlistWeeksAsync(mondaysArray, ct);

                var builtOverview = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                var resultDto = new MoveHostingDateResultDto(builtOverview, displacedDestinationDate);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(resultDto, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<MoveHostingDateResultDto>(resultDto, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            foreach (var monday in affectedMondays)
                await RefreshGroceriesBestEffortAsync(monday);

            await PublishHostingAndWeeksAsync(
                updatedOccasion.Id,
                updatedOccasion.SupperDate,
                revision,
                updatedOccasion.Version,
                affectedMondays,
                excludeConnectionId);
        }

        return result;
    }

    public async Task<HostingOverviewDto> CancelOccasionAsync(
        Guid id,
        CancelHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty || dto.ExpectedStatus is not ("open" or "chosen" or "cancelled"))
            throw new HostingValidationException("INVALID_CANCEL", "expectedStatus and mutationId are required.");

        if (dto.DishDisposition is not null and not ("keep" or "clear"))
            throw new HostingValidationException("INVALID_DISPOSITION", "dishDisposition must be 'keep' or 'clear'.");

        var inputHash = ComputeHash(new { kind = "cancel", id, dto.ExpectedStatus, dishDisposition = dto.DishDisposition ?? "" });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteScheduleWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "ALREADY_CANCELLED",
                        "Occasion is already cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (!string.Equals(occasion.Status, dto.ExpectedStatus, StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "STATUS_MISMATCH",
                        $"Occasion is currently {occasion.Status}.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var isChosen = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal);
                if (isChosen && dto.DishDisposition is not ("keep" or "clear"))
                {
                    throw new HostingValidationException(
                        "DISPOSITION_REQUIRED",
                        "dishDisposition ('keep' or 'clear') is required when cancelling a chosen occasion.");
                }

                var now = clock.UtcNow;
                var today = calendar.Capture(now).Today;
                var monday = DeploymentCalendar.Monday(occasion.SupperDate);
                var entryId = occasion.ScheduleEntryId;

                occasion.Status = "cancelled";
                occasion.ScheduleEntryId = null;
                occasion.Version++;
                occasion.UpdatedAt = now;

                if (entryId is { } eid && (!isChosen || string.Equals(dto.DishDisposition, "clear", StringComparison.Ordinal)))
                {
                    var entry = await txDb.CalendarEvents
                        .Include(e => e.Dishes)
                        .SingleOrDefaultAsync(e => e.Id == eid, ct);
                    if (entry is not null)
                    {
                        var recalcIds = entry.Dishes
                            .Where(d => entry.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                            .Select(d => d.RecipeId)
                            .ToHashSet();

                        if (entry.Dishes.Count > 0)
                            txDb.SupperDishes.RemoveRange(entry.Dishes.ToArray());
                        txDb.CalendarEvents.Remove(entry);
                        await txDb.SaveChangesAsync(ct);

                        if (recalcIds.Count > 0)
                        {
                            foreach (var recipeId in recalcIds)
                                await RecalculateLastCookedDateAsync(txDb, recipeId, ct);
                            await txDb.SaveChangesAsync(ct);
                        }
                    }
                }
                else
                {
                    await txDb.SaveChangesAsync(ct);
                }

                var usual = (await SupperServingsService.ReadUsualAsync(txDb, ct)).Count;
                var serving = await txDb.SupperServings.SingleOrDefaultAsync(s => s.Date == occasion.SupperDate, ct);
                if (serving is not null)
                {
                    serving.OverrideServings = null;
                    if (occasion.SupperDate < today)
                        serving.InheritedServings = usual;
                    serving.Version = Guid.NewGuid();
                    serving.UpdatedAt = now;
                    await txDb.SaveChangesAsync(ct);
                }

                await SupperServingsService.MaterializeInheritedAsync(txDb, clock, calendar, usual, ct, [monday], preserveOverrides: true);
                await projectionInvalidation.EnlistWeeksAsync([monday], ct);

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingOverviewDto> AddCandidateAsync(
        Guid id,
        AddHostingCandidateDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty || dto.RecipeId == Guid.Empty)
            throw new HostingValidationException("INVALID_CANDIDATE", "recipeId and mutationId are required.");

        var inputHash = ComputeHash(new { kind = "addCandidate", id, dto.RecipeId });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingOverviewDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingOverviewDto>(replayed, BumpRevision: false);
                }

                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (!string.Equals(occasion.Status, "open", StringComparison.Ordinal)
                    && !string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_LOCKED",
                        "Dishes for this occasion are locked.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var recipeExists = await txDb.Recipes.AsNoTracking()
                    .AnyAsync(r => r.Id == dto.RecipeId, ct);
                if (!recipeExists)
                    throw new HostingNotFoundException("RECIPE_NOT_FOUND", "Recipe not found.");

                var now = clock.UtcNow;
                if (doc.Shortlist.All(s => s.RecipeId != dto.RecipeId))
                {
                    doc.Shortlist.Add(new HostingShortlistDocumentItem
                    {
                        RecipeId = dto.RecipeId,
                        AddedAt = now,
                        AddedAfterChosen = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal),
                    });
                    occasion.Version++;
                    occasion.UpdatedAt = now;
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                }

                var built = await BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(built, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingOverviewDto>(built, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

    public async Task<HostingParticipantLinkDto> IssueParticipantLinkAsync(
        Guid id,
        Guid participantId,
        IssueHostingLinkDto dto,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var secret = RequireHearthSecret();
        var stampedChanged = false;
        HostingOccasion? updatedOccasion = null;

        var (linkDto, _) = await coordinator.ExecuteOccasionWriteAsync(
            db,
            id,
            async (txDb, occasion) =>
            {
                if (occasion is null)
                    throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

                var doc = HostingProjection.ParseDocument(occasion.Document);
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CANCELLED",
                        "Occasion was cancelled.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var participant = doc.Participants.SingleOrDefault(p => p.Id == participantId);
                if (participant is null || !participant.Active || !participant.Included)
                    throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active included participant not found.");

                if (string.Equals(participant.Kind, "household", StringComparison.Ordinal))
                {
                    var memberExists = participant.FamilyMemberId is { } mid
                        && await txDb.FamilyMembers.AsNoTracking().AnyAsync(m => m.Id == mid, ct);
                    if (!memberExists)
                        throw new HostingNotFoundException("PARTICIPANT_NOT_FOUND", "Active included participant not found.");
                }

                var token = ComputeScopedToken(secret, participant.Id, participant.TokenVersion);
                var tokenSha = ComputeTokenSha256(token);

                var existingTokens = await txDb.HostingGuestTokens
                    .Where(t => t.OccasionId == occasion.Id && t.ParticipantId == participant.Id)
                    .ToListAsync(ct);

                var hasCurrent = false;
                foreach (var row in existingTokens)
                {
                    if (string.Equals(row.TokenSha256, tokenSha, StringComparison.Ordinal))
                    {
                        hasCurrent = true;
                    }
                    else
                    {
                        txDb.HostingGuestTokens.Remove(row);
                    }
                }

                if (!hasCurrent)
                {
                    txDb.HostingGuestTokens.Add(new HostingGuestToken
                    {
                        TokenSha256 = tokenSha,
                        OccasionId = occasion.Id,
                        ParticipantId = participant.Id,
                    });
                }

                if (participant.IssuedForDate is null)
                {
                    participant.IssuedForDate = occasion.SupperDate;
                    occasion.Version++;
                    occasion.UpdatedAt = clock.UtcNow;
                    occasion.Document = HostingProjection.SerializeDocument(doc);
                    stampedChanged = true;
                }

                await txDb.SaveChangesAsync(ct);
                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingParticipantLinkDto>(
                    new HostingParticipantLinkDto(participant.Id, token, $"/hosting/{token}"),
                    BumpRevision: false);
            },
            ct);

        if (stampedChanged && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId);
        }

        return linkDto;
    }

    public async Task<HostingGuestViewDto> GetGuestViewAsync(string token, CancellationToken ct = default)
    {
        var secret = RequireHearthSecret();
        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            return ExpiredGuestView("notActive");

        var tokenSha = ComputeTokenSha256(token);
        var tokenRow = await db.HostingGuestTokens.AsNoTracking()
            .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha, ct);
        if (tokenRow is null)
            return ExpiredGuestView("notActive");

        var occasion = await db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(o => o.Id == tokenRow.OccasionId, ct);
        if (occasion is null)
            return ExpiredGuestView("notActive");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var participant = doc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
        if (participant is null || !VerifyScopedToken(secret, token, participant.Id, participant.TokenVersion))
            return ExpiredGuestView("notActive");

        var liveMembers = await db.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        if (!HostingProjection.IsLiveIncludedParticipant(participant, liveMembers))
            return ExpiredGuestView("notActive");

        var today = calendar.Capture(clock.UtcNow).Today;
        if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
        {
            var title = HostingProjection.DisplayTitle(doc.Title);
            var name = HostingProjection.ResolveParticipantName(participant, liveMembers);
            return ExpiredGuestView("cancelled", title, occasion.SupperDate, name);
        }

        if (today > occasion.SupperDate)
        {
            var title = HostingProjection.DisplayTitle(doc.Title);
            var name = HostingProjection.ResolveParticipantName(participant, liveMembers);
            return ExpiredGuestView("supperPassed", title, occasion.SupperDate, name);
        }

        // First active open stamps firstOpenedAt & issuedForDate once under lock.
        if (participant.FirstOpenedAt is null || participant.IssuedForDate is null)
        {
            var transitionedFirstOpen = false;
            var (updatedOccasion, _) = await coordinator.ExecuteOccasionWriteByTokenAsync(
                db,
                tokenSha,
                async (txDb, lockedOccasion) =>
                {
                    if (lockedOccasion is null)
                        return new HostingCommitPlan<HostingOccasion?>(null, BumpRevision: false);

                    var lockedTokenStillExists = await txDb.HostingGuestTokens.AsNoTracking()
                        .AnyAsync(t => t.TokenSha256 == tokenSha, ct);
                    if (!lockedTokenStillExists)
                        return new HostingCommitPlan<HostingOccasion?>(null, BumpRevision: false);

                    var lockedDoc = HostingProjection.ParseDocument(lockedOccasion.Document);
                    var lockedParticipant = lockedDoc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
                    var lockedMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
                    var lockedToday = calendar.Capture(clock.UtcNow).Today;

                    if (lockedParticipant is null
                        || !VerifyScopedToken(secret, token, lockedParticipant.Id, lockedParticipant.TokenVersion)
                        || !HostingProjection.IsLiveIncludedParticipant(lockedParticipant, lockedMembers)
                        || string.Equals(lockedOccasion.Status, "cancelled", StringComparison.Ordinal)
                        || lockedToday > lockedOccasion.SupperDate)
                    {
                        return new HostingCommitPlan<HostingOccasion?>(lockedOccasion, BumpRevision: false);
                    }

                    if (lockedParticipant.FirstOpenedAt is null || lockedParticipant.IssuedForDate is null)
                    {
                        var now = clock.UtcNow;
                        if (lockedParticipant.FirstOpenedAt is null)
                        {
                            lockedParticipant.FirstOpenedAt = now;
                            transitionedFirstOpen = true;
                        }
                        lockedParticipant.IssuedForDate ??= lockedOccasion.SupperDate;
                        lockedOccasion.Version++;
                        lockedOccasion.UpdatedAt = now;
                        lockedOccasion.Document = HostingProjection.SerializeDocument(lockedDoc);
                        await txDb.SaveChangesAsync(ct);
                    }

                    return new HostingCommitPlan<HostingOccasion?>(lockedOccasion, BumpRevision: false);
                },
                ct);

            if (updatedOccasion is not null)
            {
                occasion = updatedOccasion;
                doc = HostingProjection.ParseDocument(occasion.Document);
                participant = doc.Participants.SingleOrDefault(p => p.Id == tokenRow.ParticipantId);
                if (participant is null || !HostingProjection.IsLiveIncludedParticipant(participant, liveMembers))
                    return ExpiredGuestView("notActive");
                if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
                    return ExpiredGuestView("cancelled", HostingProjection.DisplayTitle(doc.Title), occasion.SupperDate, HostingProjection.ResolveParticipantName(participant, liveMembers));
                if (today > occasion.SupperDate)
                    return ExpiredGuestView("supperPassed", HostingProjection.DisplayTitle(doc.Title), occasion.SupperDate, HostingProjection.ResolveParticipantName(participant, liveMembers));

                if (transitionedFirstOpen)
                {
                    await PublishHostingAndWeekAsync(occasion.Id, occasion.SupperDate, null, occasion.Version, includeWeekUpdated: false, excludeConnectionId: null);
                }
            }
            else
            {
                return ExpiredGuestView("notActive");
            }
        }

        return await BuildActiveGuestViewAsync(occasion, doc, participant, liveMembers, ct);
    }

    public async Task<HostingGuestVoteResultDto> CastGuestVoteAsync(
        string token,
        Guid recipeId,
        HostingGuestVoteDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        var secret = RequireHearthSecret();
        if (dto.MutationId == Guid.Empty || recipeId == Guid.Empty || dto.Vote is not ("like" or "pass"))
            throw new HostingValidationException("INVALID_VOTE", "vote ('like' or 'pass'), recipeId, and mutationId are required.");

        var grantClaims = grantHeader is not null
            ? ParseAndVerifyGrant(secret, grantHeader, clock.UtcNow)
            : null;

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = ComputeHash(new { kind = "guestVote", tokenSha, grant = grantHeader ?? "", recipeId, dto.Vote });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (result, revision) = await coordinator.ExecuteOccasionWriteByTokenAsync(
            db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingGuestVoteResultDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingGuestVoteResultDto>(replayed, BumpRevision: false);
                }

                var today = calendar.Capture(clock.UtcNow).Today;
                var (_, doc, owner, liveMembers) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                HostingParticipantDocumentItem voter;
                if (grantClaims is not null)
                {
                    voter = ResolveGrantTarget(occasion!, doc, owner, grantClaims);
                }
                else
                {
                    voter = owner;
                }

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveShortlistIds = await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct);

                if (!liveShortlistIds.Contains(recipeId))
                    throw new HostingNotFoundException("DISH_NOT_IN_SHORTLIST", "Dish is not on the live shortlist.");

                var now = clock.UtcNow;
                voter.FirstOpenedAt ??= now;
                if (grantClaims is null)
                    voter.IssuedForDate ??= occasion.SupperDate;

                if (!doc.Votes.TryGetValue(voter.Id, out var participantVotes))
                {
                    participantVotes = new Dictionary<Guid, string>();
                    doc.Votes[voter.Id] = participantVotes;
                }
                participantVotes[recipeId] = dto.Vote;

                if (liveShortlistIds.Count > 0 && liveShortlistIds.All(participantVotes.ContainsKey) && voter.CompletedAt is null)
                {
                    voter.CompletedAt = now;
                }

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);

                var voteResult = new HostingGuestVoteResultDto(recipeId, dto.Vote, voter.CompletedAt is not null);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(voteResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingGuestVoteResultDto>(voteResult, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId: null);
        }

        return result;
    }

    public async Task<HostingGuestDietaryResultDto> UpdateGuestDietaryRestrictionsAsync(
        string token,
        UpdateHostingDietaryRestrictionsDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        var secret = RequireHearthSecret();
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var normalized = NormalizeDietaryRestrictions(dto.DietaryRestrictions);
        var grantClaims = grantHeader is not null
            ? ParseAndVerifyGrant(secret, grantHeader, clock.UtcNow)
            : null;

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = ComputeHash(new { kind = "guestDietary", tokenSha, grant = grantHeader ?? "", normalized });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (result, _) = await coordinator.ExecuteOccasionWriteByTokenAsync(
            db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingGuestDietaryResultDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingGuestDietaryResultDto>(replayed, BumpRevision: false);
                }

                var today = calendar.Capture(clock.UtcNow).Today;
                var (_, doc, owner, _) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                HostingParticipantDocumentItem target;
                if (grantClaims is not null)
                {
                    target = ResolveGrantTarget(occasion!, doc, owner, grantClaims);
                    if (!string.Equals(occasion!.Status, "open", StringComparison.Ordinal))
                    {
                        throw new HostingConflictException(
                            "OCCASION_CHOSEN",
                            "The menu has already been set.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                    if (!string.IsNullOrWhiteSpace(target.DietaryRestrictions))
                    {
                        throw new HostingConflictException(
                            "DIETARY_ALREADY_SET",
                            "Dietary restrictions are already recorded for this guest.",
                            occasion.Status,
                            occasion.Id,
                            HostingProjection.DisplayTitle(doc.Title));
                    }
                }
                else
                {
                    target = owner;
                }

                var now = clock.UtcNow;
                target.DietaryRestrictions = normalized;
                target.DietaryRestrictionsUpdatedAt = normalized is null ? null : now;
                occasion!.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);

                var dietaryResult = new HostingGuestDietaryResultDto(normalized);
                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dietaryResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingGuestDietaryResultDto>(dietaryResult, BumpRevision: false);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, null, updatedOccasion.Version, includeWeekUpdated: false, excludeConnectionId: null);
        }

        return result;
    }

    public async Task<HostingHandoffGrantDto> IssueHandoffGrantAsync(
        string token,
        HostingHandoffRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        if (grantHeader is not null)
            throw new HostingForbiddenException("FORBIDDEN_FOR_GRANT", "Borrowed turns cannot pass the phone.");

        var secret = RequireHearthSecret();
        if (dto.MutationId == Guid.Empty || dto.ParticipantId == Guid.Empty)
            throw new HostingValidationException("INVALID_HANDOFF", "participantId and mutationId are required.");

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = ComputeHash(new { kind = "guestHandoff", tokenSha, dto.ParticipantId });

        var (grantDto, _) = await coordinator.ExecuteOccasionWriteByTokenAsync(
            db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    var replayed = JsonSerializer.Deserialize<HostingHandoffGrantDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingHandoffGrantDto>(replayed, BumpRevision: false);
                }

                var today = calendar.Capture(clock.UtcNow).Today;
                var (_, doc, owner, _) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var target = doc.Participants.SingleOrDefault(p => p.Id == dto.ParticipantId && p.Active);
                if (target is null)
                    throw new HostingNotFoundException("TARGET_NOT_FOUND", "Target guest not found.");

                if (string.Equals(target.Kind, "household", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "HOUSEHOLD_MEMBER_NOT_ELIGIBLE",
                        "Household members cannot be selected for guest handoff.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                if (target.Id == owner.Id)
                {
                    throw new HostingConflictException(
                        "CANNOT_HANDOFF_TO_SELF",
                        "Cannot pass the phone to yourself.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveRecipeIdSet = (await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct)).ToHashSet();
                var liveShortlistIds = doc.Shortlist
                    .Where(s => liveRecipeIdSet.Contains(s.RecipeId))
                    .Select(s => s.RecipeId)
                    .ToList();

                if (HostingProjection.IsParticipantVoted(target, doc, liveShortlistIds))
                {
                    throw new HostingConflictException(
                        "TARGET_ALREADY_VOTED",
                        "That guest has already voted.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                doc.Votes.TryGetValue(target.Id, out var targetVotes);
                var unvotedRecipeIds = liveShortlistIds
                    .Where(rid => targetVotes is null || !targetVotes.ContainsKey(rid))
                    .ToList();

                var now = clock.UtcNow;
                var grant = CreateHandoffGrant(secret, occasion.Id, target.Id, owner.Id, target.TokenVersion, now, out var expiresAtUtc);
                var dtoResult = new HostingHandoffGrantDto(
                    grant,
                    expiresAtUtc,
                    target.Id,
                    target.Name,
                    !string.IsNullOrWhiteSpace(target.DietaryRestrictions),
                    unvotedRecipeIds);

                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dtoResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                return new HostingCommitPlan<HostingHandoffGrantDto>(dtoResult, BumpRevision: false);
            },
            ct);

        return grantDto;
    }

    public async Task<HostingHandoffGrantDto> CreatePlusOneAsync(
        string token,
        HostingPlusOneRequestDto dto,
        string? grantHeader = null,
        CancellationToken ct = default)
    {
        if (grantHeader is not null)
            throw new HostingForbiddenException("FORBIDDEN_FOR_GRANT", "Borrowed turns cannot add plus-ones.");

        var secret = RequireHearthSecret();
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var guestName = (dto.Name ?? "").Trim();
        var runeCount = guestName.EnumerateRunes().Count();
        if (runeCount is < 1 or > 60)
            throw new HostingValidationException("INVALID_GUEST_NAME", "Enter a name (1-60 characters)");

        var dietary = NormalizeDietaryRestrictions(dto.DietaryRestrictions);

        if (string.IsNullOrWhiteSpace(token) || token.Contains('.', StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var tokenSha = ComputeTokenSha256(token);
        var inputHash = ComputeHash(new { kind = "guestPlusOne", tokenSha, guestName, dietary });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (grantDto, revision) = await coordinator.ExecuteScheduleWriteByTokenAsync(
            db,
            tokenSha,
            async (txDb, occasion) =>
            {
                var existingOutcome = await txDb.HostingMutationOutcomes.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.Id == dto.MutationId, ct);
                if (existingOutcome is not null)
                {
                    if (existingOutcome.InputHash != inputHash)
                        throw new HostingConflictException("MUTATION_CONFLICT", "mutationId was already used for a different request.");
                    replay = true;
                    var replayed = JsonSerializer.Deserialize<HostingHandoffGrantDto>(existingOutcome.Outcome, HostingProjection.DocumentJsonOptions)!;
                    return new HostingCommitPlan<HostingHandoffGrantDto>(replayed, BumpRevision: false);
                }

                var today = calendar.Capture(clock.UtcNow).Today;
                var (_, doc, owner, liveMembers) = await VerifyGuestTokenContextAsync(txDb, occasion, secret, token, tokenSha, today, ct);

                if (string.Equals(occasion!.Status, "chosen", StringComparison.Ordinal))
                {
                    throw new HostingConflictException(
                        "OCCASION_CHOSEN",
                        "The menu has already been set.",
                        occasion.Status,
                        occasion.Id,
                        HostingProjection.DisplayTitle(doc.Title));
                }

                EnsureUniqueActiveParticipantName(doc, liveMembers, guestName);

                var now = clock.UtcNow;
                if (!coordinator.PlusOneLimiter.TryCheckAllowed(occasion.Id, owner.Id, now, out var retryAfterSeconds))
                {
                    throw new HostingTooManyRequestsException(
                        "PLUS_ONE_THROTTLED",
                        "Slow down — try again in a moment",
                        retryAfterSeconds);
                }

                var plusOne = new HostingParticipantDocumentItem
                {
                    Id = Guid.NewGuid(),
                    Kind = "guest",
                    Name = guestName,
                    AddedBy = owner.Id,
                    Included = true,
                    Active = true,
                    TokenVersion = 1,
                    DietaryRestrictions = dietary,
                    DietaryRestrictionsUpdatedAt = dietary is null ? null : now,
                };
                doc.Participants.Add(plusOne);

                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).ToHashSet();
                var liveRecipeIdSet = (await txDb.Recipes.AsNoTracking()
                    .Where(r => shortlistIds.Contains(r.Id))
                    .Select(r => r.Id)
                    .ToListAsync(ct)).ToHashSet();
                var liveShortlistIds = doc.Shortlist
                    .Where(s => liveRecipeIdSet.Contains(s.RecipeId))
                    .Select(s => s.RecipeId)
                    .ToList();

                var grant = CreateHandoffGrant(secret, occasion.Id, plusOne.Id, owner.Id, plusOne.TokenVersion, now, out var expiresAtUtc);
                var dtoResult = new HostingHandoffGrantDto(
                    grant,
                    expiresAtUtc,
                    plusOne.Id,
                    plusOne.Name,
                    dietary is not null,
                    liveShortlistIds);

                txDb.HostingMutationOutcomes.Add(new HostingMutationOutcome
                {
                    Id = dto.MutationId,
                    OccasionId = occasion.Id,
                    InputHash = inputHash,
                    Outcome = JsonSerializer.Serialize(dtoResult, HostingProjection.DocumentJsonOptions),
                    CreatedAt = now,
                });
                await txDb.SaveChangesAsync(ct);

                coordinator.PlusOneLimiter.Record(occasion.Id, owner.Id, now);
                updatedOccasion = occasion;
                return new HostingCommitPlan<HostingHandoffGrantDto>(dtoResult, BumpRevision: true);
            },
            ct);

        if (!replay && updatedOccasion is not null)
        {
            await PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId: null);
        }

        return grantDto;
    }

    private async Task<HostingOverviewDto> BuildOverviewAsync(
        RecipeDbContext queryDb,
        HostingOccasion occasion,
        Guid? activeFamilyMemberId,
        CancellationToken ct)
    {
        var doc = HostingProjection.ParseDocument(occasion.Document);
        var shortlistRecipeIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var recipes = shortlistRecipeIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await queryDb.Recipes.AsNoTracking()
                .Where(r => shortlistRecipeIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        var liveMembers = await queryDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);

        var liveShortlist = doc.Shortlist
            .Where(s => recipes.ContainsKey(s.RecipeId))
            .ToList();
        var liveShortlistIds = liveShortlist.Select(s => s.RecipeId).ToList();
        var votingShortlistIds = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal)
            ? liveShortlist.Where(s => !s.AddedAfterChosen).Select(s => s.RecipeId).ToList()
            : liveShortlistIds;

        var activeParticipants = doc.Participants
            .Where(p => p.Active && (string.Equals(p.Kind, "guest", StringComparison.Ordinal) || (p.FamilyMemberId is { } mid && liveMembers.ContainsKey(mid))))
            .ToList();
        var activeIncluded = activeParticipants.Where(p => p.Included).ToList();
        var activeIncludedIds = activeIncluded.Select(p => p.Id).ToHashSet();

        var participantById = doc.Participants.ToDictionary(p => p.Id);

        var shortlistDtos = new List<HostingShortlistItemDto>(liveShortlist.Count);
        var tallyInputs = new List<(int Index, HostingTallyItemDto Item)>(liveShortlist.Count);
        for (var i = 0; i < liveShortlist.Count; i++)
        {
            var recipe = recipes[liveShortlist[i].RecipeId];
            var likes = 0;
            var passes = 0;
            foreach (var pid in activeIncludedIds)
            {
                if (doc.Votes.TryGetValue(pid, out var pVotes) && pVotes.TryGetValue(recipe.Id, out var vote))
                {
                    if (string.Equals(vote, "like", StringComparison.Ordinal)) likes++;
                    else if (string.Equals(vote, "pass", StringComparison.Ordinal)) passes++;
                }
            }

            shortlistDtos.Add(new HostingShortlistItemDto(
                recipe.Id,
                recipe.Name ?? "Untitled",
                recipe.Description,
                $"/api/recipes/{recipe.Id}/hero",
                RecipeMapper.GetUnscaledIngredientLines(recipe),
                likes + passes));

            tallyInputs.Add((i, new HostingTallyItemDto(recipe.Id, recipe.Name ?? "Untitled", likes, passes)));
        }

        var tallyDtos = tallyInputs
            .OrderByDescending(x => x.Item.Likes)
            .ThenBy(x => x.Index)
            .Select(x => x.Item)
            .ToList();

        var myVotes = new Dictionary<string, string>();
        if (activeFamilyMemberId is { } memberId)
        {
            var activeMemberParticipant = activeIncluded.FirstOrDefault(p =>
                string.Equals(p.Kind, "household", StringComparison.Ordinal) && p.FamilyMemberId == memberId);
            if (activeMemberParticipant is not null && doc.Votes.TryGetValue(activeMemberParticipant.Id, out var memberVotes))
            {
                foreach (var rid in liveShortlistIds)
                {
                    if (memberVotes.TryGetValue(rid, out var v))
                        myVotes[rid.ToString("D")] = v;
                }
            }
        }

        var participantDtos = activeParticipants
            .Select(p =>
            {
                string? addedByName = null;
                if (p.AddedBy is { } ownerId && participantById.TryGetValue(ownerId, out var owner))
                    addedByName = HostingProjection.ResolveParticipantName(owner, liveMembers);

                return new HostingParticipantDto(
                    p.Id,
                    p.Kind,
                    p.FamilyMemberId,
                    HostingProjection.ResolveParticipantName(p, liveMembers),
                    HostingProjection.ParticipantStatus(p, doc, votingShortlistIds),
                    addedByName,
                    p.Included,
                    p.DietaryRestrictions,
                    DietaryRestrictionsFrom: null);
            })
            .ToList();

        var headcount = Math.Max(1, activeIncluded.Count);
        var serving = await queryDb.SupperServings.AsNoTracking()
            .SingleOrDefaultAsync(s => s.Date == occasion.SupperDate, ct);
        var portions = serving?.OverrideServings ?? serving?.InheritedServings ?? headcount;

        Guid? chosenRecipeId = null;
        if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal) && occasion.ScheduleEntryId is { } entryId)
        {
            chosenRecipeId = await queryDb.SupperDishes.AsNoTracking()
                .Where(d => d.OccurrenceId == entryId)
                .OrderBy(d => d.Position)
                .ThenBy(d => d.RecipeId)
                .Select(d => (Guid?)d.RecipeId)
                .FirstOrDefaultAsync(ct);
        }

        return new HostingOverviewDto(
            occasion.Id,
            occasion.Status,
            occasion.Version,
            HostingProjection.DisplayTitle(doc.Title),
            occasion.SupperDate,
            liveShortlist.Count >= 2,
            shortlistDtos,
            tallyDtos,
            myVotes,
            participantDtos,
            headcount,
            portions,
            chosenRecipeId);
    }

    private async Task<HostingGuestViewDto> BuildActiveGuestViewAsync(
        HostingOccasion occasion,
        HostingDocument doc,
        HostingParticipantDocumentItem me,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        CancellationToken ct)
    {
        var shortlistIds = doc.Shortlist.Select(s => s.RecipeId).Distinct().ToArray();
        var recipes = shortlistIds.Length == 0
            ? new Dictionary<Guid, Recipe>()
            : await db.Recipes.AsNoTracking()
                .Where(r => shortlistIds.Contains(r.Id))
                .ToDictionaryAsync(r => r.Id, ct);

        var liveShortlist = doc.Shortlist
            .Where(s => recipes.ContainsKey(s.RecipeId))
            .ToList();
        var liveShortlistIds = liveShortlist.Select(s => s.RecipeId).ToList();
        var votingShortlistIds = string.Equals(occasion.Status, "chosen", StringComparison.Ordinal)
            ? liveShortlist.Where(s => !s.AddedAfterChosen).Select(s => s.RecipeId).ToList()
            : liveShortlistIds;

        doc.Votes.TryGetValue(me.Id, out var rawMyVotes);
        var myVotes = rawMyVotes ?? new Dictionary<Guid, string>();
        var hasVoted = liveShortlistIds.Any(id => myVotes.ContainsKey(id));
        var hasCompletedOnce = me.CompletedAt is not null;

        var dateChanged = me.IssuedForDate is { } issued && issued != occasion.SupperDate;
        var summary = new HostingGuestOccasionSummaryDto(
            HostingProjection.DisplayTitle(doc.Title),
            occasion.SupperDate,
            dateChanged);
        var meDto = new HostingGuestMeDto(
            HostingProjection.ResolveParticipantName(me, liveMembers),
            me.DietaryRestrictions,
            hasVoted,
            hasCompletedOnce);

        var otherGuests = doc.Participants
            .Where(p => p.Active && p.Id != me.Id && string.Equals(p.Kind, "guest", StringComparison.Ordinal))
            .Select(p => new HostingGuestOtherGuestDto(
                p.Id,
                p.Name,
                HostingProjection.IsParticipantVoted(p, doc, votingShortlistIds)))
            .ToList();

        if (string.Equals(occasion.Status, "chosen", StringComparison.Ordinal))
        {
            HostingGuestMenuDto? menu = null;
            if (occasion.ScheduleEntryId is { } entryId)
            {
                var rawDishes = await db.SupperDishes.AsNoTracking()
                    .Include(d => d.Recipe)
                    .Where(d => d.OccurrenceId == entryId)
                    .ToListAsync(ct);

                var menuDishes = SupperDishes.Order(rawDishes)
                    .Where(d => d.Recipe is { DeletedAt: null })
                    .Select(d =>
                    {
                        var recipe = d.Recipe!;
                        return new HostingGuestMenuDishDto(
                            recipe.Id,
                            d.Role,
                            recipe.Name ?? "Untitled",
                            recipe.Description,
                            $"/api/recipes/{recipe.Id}/hero",
                            RecipeMapper.GetUnscaledIngredientLines(recipe));
                    })
                    .ToList();

                if (menuDishes.Count > 0)
                {
                    var headline = menuDishes[0];
                    menu = new HostingGuestMenuDto(
                        headline.RecipeId,
                        headline.Title,
                        headline.Description,
                        headline.HeroUrl,
                        headline.IngredientLines,
                        menuDishes);
                }
            }

            return new HostingGuestViewDto(
                "menuReveal",
                null,
                summary,
                meDto,
                [],
                [],
                otherGuests,
                menu);
        }

        var dishes = liveShortlist
            .Select(s =>
            {
                var recipe = recipes[s.RecipeId];
                myVotes.TryGetValue(recipe.Id, out var myVote);
                return new HostingGuestDishDto(
                    recipe.Id,
                    recipe.Name ?? "Untitled",
                    recipe.Description,
                    $"/api/recipes/{recipe.Id}/hero",
                    RecipeMapper.GetUnscaledIngredientLines(recipe),
                    myVote);
            })
            .ToList();

        var newDishIds = me.CompletedAt is { } completedAt
            ? liveShortlist
                .Where(s => s.AddedAt > completedAt && !myVotes.ContainsKey(s.RecipeId))
                .Select(s => s.RecipeId)
                .ToList()
            : [];

        return new HostingGuestViewDto(
            "voting",
            null,
            summary,
            meDto,
            dishes,
            newDishIds,
            otherGuests,
            null);
    }

    private static HostingGuestViewDto ExpiredGuestView(
        string reason,
        string title = "",
        DateOnly supperDate = default,
        string meName = "")
    {
        return new HostingGuestViewDto(
            "expired",
            reason,
            new HostingGuestOccasionSummaryDto(title, supperDate, DateChanged: false),
            new HostingGuestMeDto(meName, DietaryRestrictions: null, HasVoted: false, HasCompletedOnce: false),
            [],
            [],
            [],
            null);
    }

    private async Task PublishHostingAndWeekAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        bool includeWeekUpdated,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        if (includeWeekUpdated)
        {
            await PublishWeekUpdatedBestEffortAsync(weekStart, excludeConnectionId);
        }
    }

    private async Task PublishHostingAndWeeksAsync(
        Guid occasionId,
        DateOnly supperDate,
        long? revision,
        int occasionVersion,
        IEnumerable<DateOnly> affectedMondays,
        string? excludeConnectionId)
    {
        var weekStart = DeploymentCalendar.Monday(supperDate);
        try
        {
            await publisher.PublishHostingUpdatedAsync(occasionId, supperDate, weekStart, revision, occasionVersion, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast hosting_updated for {OccasionId}", occasionId);
        }

        foreach (var monday in affectedMondays.Distinct().Order())
        {
            await PublishWeekUpdatedBestEffortAsync(monday, excludeConnectionId);
        }
    }

    private async Task PublishWeekUpdatedBestEffortAsync(DateOnly weekStart, string? excludeConnectionId)
    {
        try
        {
            var currentMonday = calendar.Capture(clock.UtcNow).CurrentWeekStartDate;
            var weekOffset = (weekStart.DayNumber - currentMonday.DayNumber) / 7;
            var schedule = await scheduleService.GetScheduleAsync(weekOffset);
            await publisher.PublishWeekUpdatedWithoutVotingRefreshAsync(schedule, excludeConnectionId);
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to broadcast week_updated for {WeekStart}", weekStart);
        }
    }

    private static async Task EnsureWeeklyPlanExistsAsync(RecipeDbContext txDb, DateOnly monday, DateTimeOffset now, CancellationToken ct)
    {
        if (!await txDb.WeeklyPlans.AnyAsync(p => p.WeekStartDate == monday, ct))
        {
            txDb.WeeklyPlans.Add(new WeeklyPlan
            {
                Id = Guid.NewGuid(),
                WeekStartDate = monday,
                Status = WeeklyPlanStatus.Draft,
                CreatedAt = now,
            });
            await txDb.SaveChangesAsync(ct);
        }
    }

    private static async Task<(DateOnly LandingDate, List<(CalendarEvent Entry, DateOnly LandingDate)> ChainMoves)> PlanDisplacedTomorrowAsync(
        RecipeDbContext txDb,
        Guid movingOccasionId,
        Guid? movingHostEntryId,
        DateOnly targetHostingDate,
        CalendarEvent displacedEntry,
        DeploymentCalendarContext context,
        CancellationToken ct)
    {
        if (displacedEntry.Dishes.Count == 0)
            throw new HostingConflictException("DISPLACED_NOT_MOVABLE", "Non-cooking plans cannot be moved to tomorrow.");
        if (displacedEntry.Status == CalendarEventStatus.Cooked)
            throw new HostingConflictException("DISPLACED_COOKED", "A cooked meal cannot be moved to tomorrow.");
        if (displacedEntry.Status == CalendarEventStatus.AwaitingConsensus)
            throw new HostingConflictException("DISPLACED_AWAITING_CONSENSUS", "A meal awaiting consensus cannot be moved to tomorrow.");

        DateOnly? landingDate = null;
        var moves = new List<(CalendarEvent Entry, DateOnly LandingDate)>();
        CalendarEvent? pendingEntry = null;
        var cursor = targetHostingDate.AddDays(1);

        while (true)
        {
            var entry = await txDb.CalendarEvents
                .Include(e => e.Dishes)
                .SingleOrDefaultAsync(e => e.Date == cursor && e.MealSlot == 0, ct);
            if (entry is not null && entry.Id == movingHostEntryId)
                entry = null;

            var isHosting = cursor == targetHostingDate
                || await txDb.HostingOccasions.AsNoTracking()
                    .AnyAsync(h => h.Id != movingOccasionId && h.Status != "cancelled" && (h.SupperDate == cursor || (entry != null && h.ScheduleEntryId == entry.Id)), ct);
            var isNonCooking = entry is not null
                && entry.Dishes.Count == 0
                && (entry.NonCookingKind is not null || entry.Status == CalendarEventStatus.Skipped);

            if (isHosting || isNonCooking)
            {
                cursor = cursor.AddDays(1);
                continue;
            }

            if (pendingEntry is null)
                landingDate = cursor;
            else
                moves.Add((pendingEntry, cursor));

            if (entry is null)
                break;

            if (entry.Status == CalendarEventStatus.Cooked)
                throw new HostingConflictException("DISPLACED_CHAIN_BLOCKED", "A cooked meal blocks this move. Your plan has not changed.");
            if (entry.Status == CalendarEventStatus.AwaitingConsensus)
                throw new HostingConflictException("DISPLACED_CHAIN_BLOCKED", "A meal is still awaiting the family’s choice. Your plan has not changed.");

            pendingEntry = entry;
            cursor = cursor.AddDays(1);
        }

        var finalDate = moves.Count > 0 ? moves[^1].LandingDate : landingDate!.Value;
        var finalMonday = DeploymentCalendar.Monday(finalDate);
        var finalOffset = (finalMonday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
        context.WeekStart(finalOffset).AddDays(6);

        return (landingDate!.Value, moves);
    }

    private static async Task<DateOnly> PlanDisplacedNextWeekAsync(
        RecipeDbContext txDb,
        Guid movingOccasionId,
        Guid? movingHostEntryId,
        DateOnly targetHostingDate,
        CalendarEvent displacedEntry,
        DeploymentCalendarContext context,
        CancellationToken ct)
    {
        if (displacedEntry.Dishes.Count == 0)
            throw new HostingConflictException("DISPLACED_NOT_MOVABLE", "Non-cooking plans cannot be saved for next week.");
        if (displacedEntry.Status == CalendarEventStatus.AwaitingConsensus)
            throw new HostingConflictException("DISPLACED_AWAITING_CONSENSUS", "Meals awaiting consensus cannot be deferred.");

        var nextWeekStart = context.WeekStart(1);
        for (var date = nextWeekStart; ; date = date.AddDays(1))
        {
            if (date == targetHostingDate)
                continue;

            var hasOtherHosting = await txDb.HostingOccasions.AsNoTracking()
                .AnyAsync(h => h.Id != movingOccasionId && h.SupperDate == date && h.Status != "cancelled", ct);
            if (hasOtherHosting)
                continue;

            var hasEvent = await txDb.CalendarEvents.AsNoTracking()
                .AnyAsync(e => e.Date == date && e.Id != movingHostEntryId, ct);
            if (!hasEvent)
            {
                var monday = DeploymentCalendar.Monday(date);
                var offset = (monday.DayNumber - context.ReferenceWeekStartDate.DayNumber) / 7;
                context.WeekStart(offset).AddDays(6);
                return date;
            }
        }
    }

    private static async Task<DateOnly?> ExecuteDisplacedMoveAsync(
        RecipeDbContext txDb,
        CalendarEvent displacedEntry,
        MoveHostingDisplacedDto displacedReq,
        (DateOnly LandingDate, List<(CalendarEvent Entry, DateOnly LandingDate)> ChainMoves)? tomorrowPlan,
        DateOnly? nextWeekLanding,
        SortedSet<DateOnly> affectedMondays,
        DateTimeOffset now,
        CancellationToken ct)
    {
        if (displacedReq.Action == "tomorrow")
        {
            var (landingDate, chainMoves) = tomorrowPlan!.Value;
            affectedMondays.Add(DeploymentCalendar.Monday(landingDate));
            foreach (var (entry, landing) in chainMoves)
            {
                affectedMondays.Add(DeploymentCalendar.Monday(entry.Date));
                affectedMondays.Add(DeploymentCalendar.Monday(landing));
            }

            foreach (var monday in affectedMondays)
                await EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

            for (var i = chainMoves.Count - 1; i >= 0; i--)
            {
                chainMoves[i].Entry.Date = chainMoves[i].LandingDate;
                await txDb.SaveChangesAsync(ct);
            }

            displacedEntry.Date = landingDate;
            await txDb.SaveChangesAsync(ct);
            return landingDate;
        }

        if (displacedReq.Action == "next_week")
        {
            var landingDate = nextWeekLanding!.Value;
            affectedMondays.Add(DeploymentCalendar.Monday(landingDate));
            foreach (var monday in affectedMondays)
                await EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

            var wasCooked = displacedEntry.Status == CalendarEventStatus.Cooked;
            var preparedDishRecipeIds = displacedEntry.Dishes
                .Where(d => d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .Distinct()
                .ToList();
            var hasAnyPrepared = wasCooked || preparedDishRecipeIds.Count > 0;
            var preservePrepared = hasAnyPrepared && displacedReq.CookedDisposition == "preserve";

            var recalcIds = new HashSet<Guid>();
            if (hasAnyPrepared && !preservePrepared)
            {
                foreach (var rid in preparedDishRecipeIds) recalcIds.Add(rid);
                if (wasCooked)
                {
                    foreach (var dish in displacedEntry.Dishes) recalcIds.Add(dish.RecipeId);
                }

                displacedEntry.Status = CalendarEventStatus.Planned;
                displacedEntry.PreparedOn = null;
                displacedEntry.PreparedAtUtc = null;
                displacedEntry.PreparedServings = null;
                displacedEntry.PreparedOriginalServings = null;
                displacedEntry.PreparationPlanToken = null;
                displacedEntry.PreparationServingVersion = null;
                foreach (var dish in displacedEntry.Dishes)
                {
                    dish.PreparedOn = null;
                    dish.PreparedAtUtc = null;
                }
            }

            displacedEntry.Date = landingDate;
            await txDb.SaveChangesAsync(ct);

            if (recalcIds.Count > 0)
            {
                foreach (var rid in recalcIds)
                    await RecalculateLastCookedDateAsync(txDb, rid, ct);
                await txDb.SaveChangesAsync(ct);
            }

            return landingDate;
        }

        if (displacedReq.Action == "drop")
        {
            var recalcIds = displacedEntry.Dishes
                .Where(d => displacedEntry.Status == CalendarEventStatus.Cooked || d.PreparedAtUtc is not null)
                .Select(d => d.RecipeId)
                .ToHashSet();

            if (displacedEntry.Dishes.Count > 0)
                txDb.SupperDishes.RemoveRange(displacedEntry.Dishes.ToArray());
            txDb.CalendarEvents.Remove(displacedEntry);
            await txDb.SaveChangesAsync(ct);

            if (recalcIds.Count > 0)
            {
                foreach (var rid in recalcIds)
                    await RecalculateLastCookedDateAsync(txDb, rid, ct);
                await txDb.SaveChangesAsync(ct);
            }

            return null;
        }

        return null;
    }

    private string RequireHearthSecret()
    {
        var secret = configuration["HEARTH_SECRET"];
        if (string.IsNullOrWhiteSpace(secret))
            throw new HostingSecretUnavailableException("Hosting guest tokens require HEARTH_SECRET to be configured.");
        return secret;
    }

    internal static string ComputeScopedToken(string secret, Guid participantId, int tokenVersion)
    {
        var ikm = Encoding.UTF8.GetBytes(secret);
        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, ikm, 32, info: TokenHkdfInfo);
        var payload = Encoding.UTF8.GetBytes($"{participantId:D}:{tokenVersion}");
        var mac = HMACSHA256.HashData(key, payload);
        return "t_" + WebEncoders.Base64UrlEncode(mac);
    }

    internal static string ComputeTokenSha256(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    internal static bool VerifyScopedToken(string secret, string suppliedToken, Guid participantId, int tokenVersion)
    {
        var expected = ComputeScopedToken(secret, participantId, tokenVersion);
        var actualBytes = Encoding.UTF8.GetBytes(suppliedToken);
        var expectedBytes = Encoding.UTF8.GetBytes(expected);
        return actualBytes.Length == expectedBytes.Length
            && CryptographicOperations.FixedTimeEquals(actualBytes, expectedBytes);
    }

    private static string? NormalizeDietaryRestrictions(string? value)
    {
        var trimmed = value?.Trim();
        if (string.IsNullOrEmpty(trimmed)) return null;
        if (trimmed.EnumerateRunes().Count() > 200)
            throw new HostingValidationException("DIETARY_TOO_LONG", "Keep dietary restrictions under 200 characters.");
        return trimmed;
    }

    private async Task SyncHeadcountServingsAndEnlistAsync(
        RecipeDbContext txDb,
        HostingDocument doc,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        DateOnly supperDate,
        DateTimeOffset now,
        CancellationToken ct)
    {
        var headcount = Math.Max(1, doc.Participants.Count(p => HostingProjection.IsLiveIncludedParticipant(p, liveMembers)));
        var serving = await txDb.SupperServings.SingleOrDefaultAsync(s => s.Date == supperDate, ct);
        if (serving is null)
        {
            txDb.SupperServings.Add(new SupperServing
            {
                Date = supperDate,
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

        await txDb.SaveChangesAsync(ct);
        await projectionInvalidation.EnlistWeeksAsync([DeploymentCalendar.Monday(supperDate)], ct);
    }

    private static void EnsureUniqueActiveParticipantName(
        HostingDocument doc,
        IReadOnlyDictionary<Guid, FamilyMember> liveMembers,
        string candidateName)
    {
        foreach (var existing in doc.Participants)
        {
            if (!existing.Active) continue;
            if (string.Equals(existing.Kind, "household", StringComparison.Ordinal)
                && (existing.FamilyMemberId is not { } mid || !liveMembers.ContainsKey(mid)))
            {
                continue;
            }

            var displayName = HostingProjection.ResolveParticipantName(existing, liveMembers);
            if (string.Equals(displayName, candidateName, StringComparison.OrdinalIgnoreCase))
            {
                throw new HostingConflictException(
                    "DUPLICATE_GUEST_NAME",
                    $"{displayName} is already on the list");
            }
        }
    }

    private static async Task<(
        HostingOccasion Occasion,
        HostingDocument Doc,
        HostingParticipantDocumentItem Owner,
        Dictionary<Guid, FamilyMember> LiveMembers)> VerifyGuestTokenContextAsync(
        RecipeDbContext txDb,
        HostingOccasion? occasion,
        string secret,
        string token,
        string tokenSha,
        DateOnly today,
        CancellationToken ct)
    {
        var tokenRow = await txDb.HostingGuestTokens.AsNoTracking()
            .SingleOrDefaultAsync(t => t.TokenSha256 == tokenSha, ct);
        if (tokenRow is null || occasion is null)
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        var doc = HostingProjection.ParseDocument(occasion.Document);
        var owner = doc.Participants.SingleOrDefault(p =>
            p.Id == tokenRow.ParticipantId
            && VerifyScopedToken(secret, token, p.Id, p.TokenVersion));

        var liveMembers = await txDb.FamilyMembers.AsNoTracking().ToDictionaryAsync(m => m.Id, ct);
        if (owner is null || !HostingProjection.IsLiveIncludedParticipant(owner, liveMembers))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This invite link isn't active.");

        if (string.Equals(occasion.Status, "cancelled", StringComparison.Ordinal))
            throw new HostingGoneException("OCCASION_CANCELLED", "The host cancelled this supper vote.");

        if (today > occasion.SupperDate)
            throw new HostingGoneException("SUPPER_PASSED", "This supper invite has ended.");

        return (occasion, doc, owner, liveMembers);
    }

    private static HostingParticipantDocumentItem ResolveGrantTarget(
        HostingOccasion occasion,
        HostingDocument doc,
        HostingParticipantDocumentItem owner,
        GrantClaims claims)
    {
        if (claims.OccasionId != occasion.Id || claims.OwnerParticipantId != owner.Id)
            throw new HostingForbiddenException("INVALID_GRANT", "Borrowed-turn grant does not match this invitation.");

        var target = doc.Participants.SingleOrDefault(p => p.Id == claims.TargetParticipantId);
        if (target is null || !target.Active || !target.Included || !string.Equals(target.Kind, "guest", StringComparison.Ordinal))
            throw new HostingGoneException("LINK_NOT_ACTIVE", "This guest is no longer active.");

        if (target.TokenVersion != claims.TargetTokenVersion)
            throw new HostingForbiddenException("INVALID_GRANT", "Borrowed-turn grant is no longer valid.");

        return target;
    }

    private static string CreateHandoffGrant(
        string secret,
        Guid occasionId,
        Guid targetParticipantId,
        Guid ownerParticipantId,
        int targetTokenVersion,
        DateTimeOffset now,
        out DateTimeOffset expiresAtUtc)
    {
        var expiresAtUnix = (now + GrantLifetime).ToUnixTimeSeconds();
        expiresAtUtc = DateTimeOffset.FromUnixTimeSeconds(expiresAtUnix);

        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, info: GrantHkdfInfo);
        var payloadText = $"{occasionId:D}|{targetParticipantId:D}|{ownerParticipantId:D}|{targetTokenVersion}|{expiresAtUnix}";
        var payloadBytes = Encoding.UTF8.GetBytes(payloadText);
        var mac = HMACSHA256.HashData(key, payloadBytes);
        return $"h_{WebEncoders.Base64UrlEncode(payloadBytes)}.{WebEncoders.Base64UrlEncode(mac)}";
    }

    private static GrantClaims ParseAndVerifyGrant(string secret, string suppliedGrant, DateTimeOffset now)
    {
        if (string.IsNullOrWhiteSpace(suppliedGrant) || !suppliedGrant.StartsWith("h_", StringComparison.Ordinal))
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        var body = suppliedGrant[2..];
        var dotIndex = body.IndexOf('.');
        if (dotIndex <= 0 || dotIndex >= body.Length - 1 || body.IndexOf('.', dotIndex + 1) >= 0)
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        byte[] payloadBytes;
        byte[] suppliedMac;
        try
        {
            payloadBytes = WebEncoders.Base64UrlDecode(body[..dotIndex]);
            suppliedMac = WebEncoders.Base64UrlDecode(body[(dotIndex + 1)..]);
        }
        catch (FormatException)
        {
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");
        }

        var key = HKDF.DeriveKey(HashAlgorithmName.SHA256, Encoding.UTF8.GetBytes(secret), 32, info: GrantHkdfInfo);
        var expectedMac = HMACSHA256.HashData(key, payloadBytes);
        if (suppliedMac.Length != expectedMac.Length || !CryptographicOperations.FixedTimeEquals(suppliedMac, expectedMac))
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");

        var parts = Encoding.UTF8.GetString(payloadBytes).Split('|');
        if (parts.Length != 5
            || !Guid.TryParse(parts[0], out var occasionId)
            || !Guid.TryParse(parts[1], out var targetId)
            || !Guid.TryParse(parts[2], out var ownerId)
            || !int.TryParse(parts[3], out var targetTokenVersion)
            || !long.TryParse(parts[4], out var expiresAtUnix))
        {
            throw new HostingForbiddenException("INVALID_GRANT", "Invalid borrowed-turn grant.");
        }

        if (now.ToUnixTimeSeconds() >= expiresAtUnix)
            throw new HostingForbiddenException("GRANT_EXPIRED", "Borrowed-turn grant has expired.");

        return new GrantClaims(occasionId, targetId, ownerId, targetTokenVersion, expiresAtUnix);
    }

    private async Task RefreshGroceriesBestEffortAsync(DateOnly monday)
    {
        if (groceryRecomputeService is null) return;
        try
        {
            await groceryRecomputeService.RecomputeForWeekAsync(monday, CancellationToken.None, calendar.Capture(clock.UtcNow));
        }
        catch (Exception ex)
        {
            logger.LogWarning(ex, "Hosting commit succeeded; failed to refresh groceries for {Week}", monday);
        }
    }

    private static async Task RecalculateLastCookedDateAsync(RecipeDbContext txDb, Guid recipeId, CancellationToken ct)
    {
        var recipe = await txDb.Recipes.FindAsync([recipeId], ct);
        if (recipe is null) return;
        var latest = await txDb.SupperDishes
            .Where(d => d.RecipeId == recipeId
                && d.Occurrence!.Status != CalendarEventStatus.Skipped
                && (d.Occurrence.Status == CalendarEventStatus.Cooked
                    || (d.PreparedAtUtc != null && d.Occurrence.Dishes.Count > 1)))
            .Select(d => new { Date = d.PreparedOn ?? d.Occurrence!.Date, d.PreparedAtUtc })
            .ToListAsync(ct);
        recipe.LastCookedDate = latest
            .Select(e => (DateTimeOffset?)(e.PreparedAtUtc ?? new DateTimeOffset(e.Date.ToDateTime(TimeOnly.MinValue), TimeSpan.Zero)))
            .Max();
    }

    private static string ComputeHash(object input) =>
        Convert.ToHexStringLower(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(input, HostingProjection.DocumentJsonOptions)));
}
