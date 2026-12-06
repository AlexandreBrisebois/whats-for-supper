using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using RecipeApi.Dto;
using RecipeApi.Models;

namespace RecipeApi.Services.Hosting;

public sealed class HostingOccasionService(HostingSharedContext ctx)
{
    public async Task<HostingSetupDefaultsDto> GetSetupDefaultsAsync(CancellationToken ct = default)
    {
        var members = await ctx.Db.FamilyMembers.AsNoTracking()
            .OrderBy(m => m.Name)
            .ToListAsync(ct);

        var occasions = await ctx.Db.HostingOccasions.AsNoTracking()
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

    public async Task<(HostingOverviewDto Overview, bool Replay)> CreateOccasionAsync(
        CreateHostingOccasionDto dto,
        Guid? activeFamilyMemberId,
        string? excludeConnectionId = null,
        CancellationToken ct = default)
    {
        if (dto.MutationId == Guid.Empty)
            throw new HostingValidationException("INVALID_MUTATION_ID", "mutationId is required.");

        var cal = ctx.Calendar.Capture(ctx.Clock.UtcNow);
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

                var dietary = HostingSharedContext.NormalizeDietaryRestrictions(guest.DietaryRestrictions);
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
                memberDietaryMap[item.FamilyMemberId] = HostingSharedContext.NormalizeDietaryRestrictions(item.DietaryRestrictions);
            }
        }

        var excludedIds = (dto.ExcludedFamilyMemberIds ?? []).ToHashSet();
        var inputHash = HostingSharedContext.ComputeHash(new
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

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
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

                var now = ctx.Clock.UtcNow;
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

                await ctx.ProjectionInvalidation.EnlistWeeksAsync([monday], ct);

                var built = await ctx.BuildOverviewAsync(txDb, createdOccasion, activeFamilyMemberId, ct);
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
            await ctx.PublishHostingAndWeekAsync(createdOccasion.Id, createdOccasion.SupperDate, revision, createdOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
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

            var inputHash = HostingSharedContext.ComputeHash(new { kind = "patchToggle", id, toggleMemberId, included });
            var replay = false;
            HostingOccasion? updatedOccasion = null;

            var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
                ctx.Db,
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

                    var now = ctx.Clock.UtcNow;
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
                    await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, occasion.SupperDate, now, ct);

                    var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
                    await ctx.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
                await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
            }

            return overview;
        }

        if (dto.Title is null || dto.Included is not null)
            throw new HostingValidationException("INVALID_PATCH", "Specify either title or toggleFamilyMemberId.");

        var trimmedTitle = dto.Title.Trim();
        if (trimmedTitle.EnumerateRunes().Count() > 80)
            throw new HostingValidationException("TITLE_TOO_LONG", "Keep the name under 80 characters");

        var titleHash = HostingSharedContext.ComputeHash(new { kind = "patchTitle", id, title = trimmedTitle });
        var titleReplay = false;
        HostingOccasion? titleOccasion = null;

        var (titleOverview, titleRevision) = await ctx.Coordinator.ExecuteOccasionWriteAsync(
            ctx.Db,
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

                var now = ctx.Clock.UtcNow;
                doc.Title = trimmedTitle;
                occasion.Version++;
                occasion.UpdatedAt = now;
                occasion.Document = HostingProjection.SerializeDocument(doc);
                await txDb.SaveChangesAsync(ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.PublishHostingAndWeekAsync(titleOccasion.Id, titleOccasion.SupperDate, titleRevision, titleOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return titleOverview;
    }

    public async Task<HostingOverviewDto> GetOverviewAsync(Guid id, Guid? activeFamilyMemberId, CancellationToken ct = default)
    {
        var occasion = await ctx.Db.HostingOccasions.AsNoTracking()
            .SingleOrDefaultAsync(h => h.Id == id, ct)
            ?? throw new HostingNotFoundException("OCCASION_NOT_FOUND", "Hosting occasion not found.");

        return await ctx.BuildOverviewAsync(ctx.Db, occasion, activeFamilyMemberId, ct);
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

        var context = ctx.Calendar.Capture(ctx.Clock.UtcNow, referenceWeekStartDate);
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

        var inputHash = HostingSharedContext.ComputeHash(new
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

        var (result, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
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
                            tomorrowPlan = await HostingSharedContext.PlanDisplacedTomorrowAsync(txDb, occasion.Id, hostEntry?.Id, dto.Date, displacedEntry, context, ct);
                            break;
                        case "next_week":
                            nextWeekLanding = await HostingSharedContext.PlanDisplacedNextWeekAsync(txDb, occasion.Id, hostEntry?.Id, dto.Date, displacedEntry, context, ct);
                            break;
                    }
                }

                var now = ctx.Clock.UtcNow;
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

                    displacedDestinationDate = await HostingSharedContext.ExecuteDisplacedMoveAsync(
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
                    await HostingSharedContext.EnsureWeeklyPlanExistsAsync(txDb, monday, now, ct);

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
                        await HostingSharedContext.RecalculateLastCookedDateAsync(txDb, rid, ct);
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
                await ctx.SyncHeadcountServingsAndEnlistAsync(txDb, doc, liveMembers, dto.Date, now, ct);

                var mondaysArray = affectedMondays.ToArray();
                await SupperServingsService.MaterializeInheritedAsync(txDb, ctx.Clock, ctx.Calendar, usual, ct, mondaysArray, preserveOverrides: true);
                await ctx.ProjectionInvalidation.EnlistWeeksAsync(mondaysArray, ct);

                var builtOverview = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
                await ctx.RefreshGroceriesBestEffortAsync(monday);

            await ctx.PublishHostingAndWeeksAsync(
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

        var inputHash = HostingSharedContext.ComputeHash(new { kind = "cancel", id, dto.ExpectedStatus, dishDisposition = dto.DishDisposition ?? "" });
        var replay = false;
        HostingOccasion? updatedOccasion = null;

        var (overview, revision) = await ctx.Coordinator.ExecuteScheduleWriteAsync(
            ctx.Db,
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

                var now = ctx.Clock.UtcNow;
                var today = ctx.Calendar.Capture(now).Today;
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
                                await HostingSharedContext.RecalculateLastCookedDateAsync(txDb, recipeId, ct);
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

                await SupperServingsService.MaterializeInheritedAsync(txDb, ctx.Clock, ctx.Calendar, usual, ct, [monday], preserveOverrides: true);
                await ctx.ProjectionInvalidation.EnlistWeeksAsync([monday], ct);

                var built = await ctx.BuildOverviewAsync(txDb, occasion, activeFamilyMemberId, ct);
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
            await ctx.RefreshGroceriesBestEffortAsync(DeploymentCalendar.Monday(updatedOccasion.SupperDate));
            await ctx.PublishHostingAndWeekAsync(updatedOccasion.Id, updatedOccasion.SupperDate, revision, updatedOccasion.Version, includeWeekUpdated: true, excludeConnectionId);
        }

        return overview;
    }

}
