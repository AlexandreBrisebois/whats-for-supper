import { MOCK_IDS } from '../../../../src/testing/mock-ids';
import type { MockCommonContext, MockHostingOccasion, MockHostingParticipant } from '../../context';
import type { HostingHelpers } from '../../hosting-helpers';
import { respondError, respondInvalidMutationId, respondOverview } from './responses';

export async function registerCreateOccasionRoute(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;

  // 3. POST /api/hosting
  await page.route('**/api/hosting', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const body = route.request().postDataJSON() as {
      supperDate?: unknown;
      title?: unknown;
      excludedFamilyMemberIds?: unknown;
      guests?: unknown;
      memberDietaryRestrictions?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return respondInvalidMutationId(ctx, route);
    }

    const mutationKey = `create:${body.mutationId}`;
    const actingMemberId = await hosting.resolveActingMemberId(route);
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      const occasionId = ctx.hostingMutationOutcomes.get(mutationKey) as string;
      const existingOccasion = ctx.hostingOccasions.get(occasionId);
      if (existingOccasion) {
        return respondOverview(ctx, route, hosting, existingOccasion, actingMemberId, 201);
      }
    }

    if (
      !hosting.isValidHostingDate(body.supperDate) ||
      body.supperDate < ctx.scheduleCalendar.today
    ) {
      return respondError(ctx, route, 400, 'INVALID_SUPPER_DATE', 'Choose today or a future date.');
    }

    if (body.title != null && typeof body.title !== 'string') {
      return respondError(ctx, route, 400, 'INVALID_TITLE', 'Title must be a string.');
    }
    const trimmedTitle = typeof body.title === 'string' ? body.title.trim() : '';
    if ([...trimmedTitle].length > 80) {
      return respondError(ctx, route, 400, 'TITLE_TOO_LONG', 'Keep the name under 80 characters');
    }

    if (body.excludedFamilyMemberIds != null && !Array.isArray(body.excludedFamilyMemberIds)) {
      return respondError(
        ctx,
        route,
        400,
        'INVALID_EXCLUDED_MEMBERS',
        'excludedFamilyMemberIds must be an array.'
      );
    }
    const excludedSet = new Set(
      ((body.excludedFamilyMemberIds as unknown[] | null | undefined) ?? [])
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.toLowerCase())
    );

    if (body.guests != null && !Array.isArray(body.guests)) {
      return respondError(ctx, route, 400, 'INVALID_GUESTS', 'guests must be an array.');
    }

    const memberDietaryMap = new Map<string, string | null>();
    if (Array.isArray(body.memberDietaryRestrictions)) {
      for (const entry of body.memberDietaryRestrictions as Array<{
        familyMemberId?: unknown;
        dietaryRestrictions?: unknown;
      }>) {
        if (typeof entry?.familyMemberId !== 'string') continue;
        const note =
          typeof entry.dietaryRestrictions === 'string'
            ? entry.dietaryRestrictions.trim() || null
            : null;
        if (note && [...note].length > 200) {
          return respondError(
            ctx,
            route,
            400,
            'DIETARY_TOO_LONG',
            'Keep dietary restrictions under 200 characters.'
          );
        }
        memberDietaryMap.set(entry.familyMemberId.toLowerCase(), note);
      }
    }

    const participants: MockHostingParticipant[] = ctx.familyMembers.map((member) => {
      const mId = member.id ?? '';
      const preferred =
        mId.toLowerCase() === MOCK_IDS.MEMBER_ALEX.toLowerCase()
          ? MOCK_IDS.HOSTING_PARTICIPANT_ALEX
          : mId.toLowerCase() === MOCK_IDS.MEMBER_JORDAN.toLowerCase()
            ? MOCK_IDS.HOSTING_PARTICIPANT_JORDAN
            : null;
      const dietary = memberDietaryMap.get(mId.toLowerCase()) ?? null;
      return {
        id: hosting.allocateParticipantId(preferred),
        kind: 'household',
        familyMemberId: mId,
        name: member.name ?? '',
        included: !excludedSet.has(mId.toLowerCase()),
        addedBy: null,
        active: true,
        tokenVersion: 1,
        firstOpenedAt: null,
        issuedForDate: null,
        completedAt: null,
        dietaryRestrictions: dietary,
        dietaryRestrictionsFrom: null,
        dietaryRestrictionsUpdatedAt: dietary ? new Date().toISOString() : null,
      };
    });

    const seenNames = new Set(participants.map((p) => p.name.trim().toLowerCase()));
    for (const rawGuest of (body.guests as
      | Array<{
          name?: unknown;
          dietaryRestrictions?: unknown;
        }>
      | null
      | undefined) ?? []) {
      const guestName = typeof rawGuest?.name === 'string' ? rawGuest.name.trim() : '';
      const guestLen = [...guestName].length;
      if (guestLen < 1 || guestLen > 60) {
        return respondError(
          ctx,
          route,
          400,
          'INVALID_GUEST_NAME',
          'Enter a name (1-60 characters)'
        );
      }
      const normalized = guestName.toLowerCase();
      if (seenNames.has(normalized)) {
        return respondError(
          ctx,
          route,
          400,
          'DUPLICATE_PARTICIPANT_NAME',
          `${guestName} is already on the list`
        );
      }
      seenNames.add(normalized);
      const guestDietary =
        typeof rawGuest?.dietaryRestrictions === 'string'
          ? rawGuest.dietaryRestrictions.trim() || null
          : null;
      if (guestDietary && [...guestDietary].length > 200) {
        return respondError(
          ctx,
          route,
          400,
          'DIETARY_TOO_LONG',
          'Keep dietary restrictions under 200 characters.'
        );
      }
      const preferredGuestId =
        normalized === 'grandma'
          ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA
          : normalized === 'grandpa'
            ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA
            : null;
      participants.push({
        id: hosting.allocateParticipantId(preferredGuestId),
        kind: 'guest',
        familyMemberId: null,
        name: guestName,
        included: true,
        addedBy: null,
        active: true,
        tokenVersion: 1,
        firstOpenedAt: null,
        issuedForDate: null,
        completedAt: null,
        dietaryRestrictions: guestDietary,
        dietaryRestrictionsFrom: null,
        dietaryRestrictionsUpdatedAt: guestDietary ? new Date().toISOString() : null,
      });
    }

    const activeOnDate = [...ctx.hostingOccasions.values()].find(
      (occ) => occ.supperDate === body.supperDate && occ.status !== 'cancelled'
    );
    if (activeOnDate || ctx.scheduleEntries.get(body.supperDate)?.plan?.kind === 'hosting') {
      return respondError(
        ctx,
        route,
        409,
        'DATE_HAS_OCCASION',
        'There is already a hosting occasion on this date.'
      );
    }
    if (ctx.scheduleEntries.has(body.supperDate)) {
      return respondError(ctx, route, 409, 'DATE_OCCUPIED', 'This date already has a supper plan.');
    }

    const occasion: MockHostingOccasion = {
      id: hosting.allocateOccasionId(),
      supperDate: body.supperDate,
      status: 'open',
      version: 1,
      title: trimmedTitle,
      shortlist: [],
      participants,
      votes: {},
      chosenRecipeId: null,
      dishes: [],
      createdAt: new Date().toISOString(),
    };
    ctx.hostingOccasions.set(occasion.id, occasion);
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);
    ctx.scheduleRevision++;
    ctx.hostingMutationOutcomes.set(mutationKey, occasion.id);

    await respondOverview(ctx, route, hosting, occasion, actingMemberId, 201);
    await hosting.emitHostingUpdated(occasion, true);
  });
}
