import type {
  HostingParticipantLinkDto,
  HostingParticipantVotesDto,
  HostingPastGuestsDto,
  HostingPastOccasionDto,
  HostingSetupDefaultsDto,
  MoveHostingDateResultDto,
  MoveHostingDisplacedDto,
  MealPlan,
  SupperPlanDto,
} from '../../../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import {
  type MockCommonContext,
  type MockHostingOccasion,
  type MockHostingParticipant,
  type MockHostingVote,
  type MockScheduleEntry,
} from '../context';
import type { HostingHelpers } from '../hosting-helpers';
import { dayRecipe, sortMockDishesByCourse } from '../plan-helpers';

export async function registerHostingHostRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  // 1. GET /api/hosting/{id} and PATCH /api/hosting/{id}
  await page.route('**/api/hosting/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 4 ||
      segments[3] === 'setup-defaults' ||
      segments[3] === 'past-guests' ||
      segments[3] === 'guest'
    ) {
      return route.fallback();
    }
    const method = route.request().method();
    if (method !== 'GET' && method !== 'PATCH') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    const id = segments[3] ?? '';
    const occasion = ctx.hostingOccasions.get(id);

    if (method === 'GET') {
      if (!occasion) {
        return ctx.fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }
      const actingMemberId = await hosting.resolveActingMemberId(route);
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);
    const body = route.request().postDataJSON() as {
      title?: unknown;
      toggleFamilyMemberId?: unknown;
      included?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    const hasTitle = body.title !== undefined && body.title !== null;
    const hasToggle = body.toggleFamilyMemberId !== undefined && body.toggleFamilyMemberId !== null;
    if ((hasTitle && hasToggle) || (!hasTitle && !hasToggle)) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_PATCH',
          message: 'Specify either title or toggleFamilyMemberId.',
        },
      });
    }
    if (!hasToggle && body.included !== undefined && body.included !== null) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_PATCH',
          message: 'toggleFamilyMemberId is required with included.',
        },
      });
    }

    if (hasTitle) {
      if (typeof body.title !== 'string') {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_TITLE',
            message: 'Title must be a string.',
          },
        });
      }
      if ([...body.title.trim()].length > 80) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'TITLE_TOO_LONG',
            message: 'Keep the name under 80 characters',
          },
        });
      }
    }

    if (hasToggle) {
      if (
        typeof body.toggleFamilyMemberId !== 'string' ||
        !hosting.hostingUuidPattern.test(body.toggleFamilyMemberId) ||
        typeof body.included !== 'boolean'
      ) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_TOGGLE',
            message: 'Valid toggleFamilyMemberId and boolean included are required.',
          },
        });
      }
    }

    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `patch:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Occasion is cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    let scheduleChanged = false;
    if (hasTitle) {
      const nextTitle = (body.title as string).trim();
      if (nextTitle !== occasion.title) {
        occasion.title = nextTitle;
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        scheduleChanged = true;
      }
    } else if (hasToggle) {
      const memberId = body.toggleFamilyMemberId as string;
      const included = body.included as boolean;
      let participant = occasion.participants.find(
        (p) =>
          p.kind === 'household' &&
          p.active &&
          p.familyMemberId?.toLowerCase() === memberId.toLowerCase()
      );
      if (!participant) {
        const member = ctx.familyMembers.find(
          (m) => m.id?.toLowerCase() === memberId.toLowerCase()
        );
        if (!member || !included) {
          return ctx.fulfill(route, {
            status: 404,
            json: {
              status: 404,
              code: 'PARTICIPANT_NOT_FOUND',
              message: 'Occasion or household participant not found.',
            },
          });
        }
        participant = {
          id: hosting.allocateParticipantId(null),
          kind: 'household',
          familyMemberId: member.id ?? memberId,
          name: member.name ?? '',
          included: true,
          addedBy: null,
          active: true,
          tokenVersion: 1,
          firstOpenedAt: null,
          issuedForDate: null,
          completedAt: null,
          dietaryRestrictions: null,
          dietaryRestrictionsFrom: null,
          dietaryRestrictionsUpdatedAt: null,
        };
        occasion.participants.push(participant);
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        hosting.syncOccasionPortions(occasion);
        scheduleChanged = true;
      } else if (participant.included !== included) {
        participant.included = included;
        occasion.version++;
        ctx.scheduleRevision++;
        hosting.syncHostingScheduleEntry(occasion);
        hosting.syncOccasionPortions(occasion);
        scheduleChanged = true;
      }
    }

    ctx.hostingMutationOutcomes.set(mutationKey, true);
    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, scheduleChanged);
  });

  // 2. GET /api/hosting/setup-defaults (registered after **/api/hosting/* for LIFO priority)
  await page.route('**/api/hosting/setup-defaults', async (route) => {
    if (route.request().method() !== 'GET') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    const priorOccasions = [...ctx.hostingOccasions.values()].sort(
      (a, b) => b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
    );
    const defaults: HostingSetupDefaultsDto = {
      members: ctx.familyMembers.map((member) => {
        let rememberedText: string | null = null;
        let rememberedFrom: string | null = null;
        for (const occ of priorOccasions) {
          const match = occ.participants.find(
            (p) =>
              p.kind === 'household' &&
              p.active &&
              p.familyMemberId?.toLowerCase() === (member.id ?? '').toLowerCase() &&
              p.dietaryRestrictions
          );
          if (match?.dietaryRestrictions) {
            rememberedText = match.dietaryRestrictions;
            rememberedFrom = hosting.hostingDisplayTitle(occ.title);
            break;
          }
        }
        return {
          familyMemberId: member.id as any,
          displayName: member.name ?? '',
          dietaryRestrictions: rememberedText,
          dietaryRestrictionsFrom: rememberedFrom,
        };
      }),
    };
    return ctx.fulfill(route, {
      status: 200,
      json: { data: defaults },
    });
  });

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
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    const mutationKey = `create:${body.mutationId}`;
    const actingMemberId = await hosting.resolveActingMemberId(route);
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      const occasionId = ctx.hostingMutationOutcomes.get(mutationKey) as string;
      const existingOccasion = ctx.hostingOccasions.get(occasionId);
      if (existingOccasion) {
        return ctx.fulfill(route, {
          status: 201,
          json: { data: hosting.buildHostingOverview(existingOccasion, actingMemberId) },
        });
      }
    }

    if (
      !hosting.isValidHostingDate(body.supperDate) ||
      body.supperDate < ctx.scheduleCalendar.today
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_SUPPER_DATE',
          message: 'Choose today or a future date.',
        },
      });
    }

    if (body.title != null && typeof body.title !== 'string') {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_TITLE',
          message: 'Title must be a string.',
        },
      });
    }
    const trimmedTitle = typeof body.title === 'string' ? body.title.trim() : '';
    if ([...trimmedTitle].length > 80) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'TITLE_TOO_LONG',
          message: 'Keep the name under 80 characters',
        },
      });
    }

    if (body.excludedFamilyMemberIds != null && !Array.isArray(body.excludedFamilyMemberIds)) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_EXCLUDED_MEMBERS',
          message: 'excludedFamilyMemberIds must be an array.',
        },
      });
    }
    const excludedSet = new Set(
      ((body.excludedFamilyMemberIds as unknown[] | null | undefined) ?? [])
        .filter((id): id is string => typeof id === 'string')
        .map((id) => id.toLowerCase())
    );

    if (body.guests != null && !Array.isArray(body.guests)) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_GUESTS',
          message: 'guests must be an array.',
        },
      });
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
          return ctx.fulfill(route, {
            status: 400,
            json: {
              status: 400,
              code: 'DIETARY_TOO_LONG',
              message: 'Keep dietary restrictions under 200 characters.',
            },
          });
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
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_GUEST_NAME',
            message: 'Enter a name (1-60 characters)',
          },
        });
      }
      const normalized = guestName.toLowerCase();
      if (seenNames.has(normalized)) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DUPLICATE_PARTICIPANT_NAME',
            message: `${guestName} is already on the list`,
          },
        });
      }
      seenNames.add(normalized);
      const guestDietary =
        typeof rawGuest?.dietaryRestrictions === 'string'
          ? rawGuest.dietaryRestrictions.trim() || null
          : null;
      if (guestDietary && [...guestDietary].length > 200) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'DIETARY_TOO_LONG',
            message: 'Keep dietary restrictions under 200 characters.',
          },
        });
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
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DATE_HAS_OCCASION',
          message: 'There is already a hosting occasion on this date.',
        },
      });
    }
    if (ctx.scheduleEntries.has(body.supperDate)) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DATE_OCCUPIED',
          message: 'This date already has a supper plan.',
        },
      });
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

    await ctx.fulfill(route, {
      status: 201,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 4. POST /api/hosting/{id}/candidates
  await page.route('**/api/hosting/*/candidates', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'candidates') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      recipeId?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_CANDIDATE',
          message: 'Valid recipeId and mutationId are required.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `candidate:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status !== 'open' && occasion.status !== 'chosen') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_LOCKED',
          message: 'Shortlist is locked because the menu is already set or occasion was cancelled.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'RECIPE_NOT_FOUND',
          message: 'Recipe not found.',
        },
      });
    }

    const alreadyAdded = occasion.shortlist.some(
      (item) => item.recipeId.toLowerCase() === body.recipeId!.toString().toLowerCase()
    );
    let scheduleChanged = false;
    if (!alreadyAdded) {
      occasion.shortlist.push({
        recipeId: body.recipeId,
        addedAt: new Date().toISOString(),
        addedAfterChosen: occasion.status === 'chosen',
      });
      occasion.version++;
      ctx.scheduleRevision++;
      hosting.syncHostingScheduleEntry(occasion);
      scheduleChanged = true;
    }
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    if (scheduleChanged) {
      await hosting.emitHostingUpdated(occasion, true);
    }
  });

  // 5. POST /api/hosting/{id}/participants/{pid}/link
  await page.route('**/api/hosting/*/participants/*/link', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 7 || segments[4] !== 'participants' || segments[6] !== 'link') {
      return route.fallback();
    }
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
    const body = route.request().postDataJSON() as { mutationId?: unknown } | null;
    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }
    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Occasion is cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const participant = occasion.participants.find((p) => p.id.toLowerCase() === pid.toLowerCase());
    if (
      !participant ||
      !participant.active ||
      (participant.kind === 'household' && !participant.included)
    ) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Occasion or active included participant not found.',
        },
      });
    }

    const mutationKey = `link:${id}:${participant.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingParticipantLinkDto },
      });
    }

    const token = hosting.issueDeterministicToken(participant);
    ctx.hostingGuestTokens.set(token, {
      occasionId: occasion.id,
      participantId: participant.id,
      tokenVersion: participant.tokenVersion,
    });
    if (participant.issuedForDate == null) {
      participant.issuedForDate = occasion.supperDate;
    }
    const linkDto: HostingParticipantLinkDto = {
      participantId: participant.id as any,
      token,
      path: `/hosting/${token}`,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, linkDto);
    await ctx.fulfill(route, {
      status: 200,
      json: { data: linkDto },
    });
  });

  // 5b. GET /api/hosting/past-guests
  await page.route('**/api/hosting/past-guests*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 4 || segments[3] !== 'past-guests') return route.fallback();
    if (route.request().method() !== 'GET') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);

    const url = new URL(route.request().url());
    const q = (url.searchParams.get('q') ?? '').trim().toLowerCase();
    const excludeOccasionId = (url.searchParams.get('excludeOccasionId') ?? '')
      .trim()
      .toLowerCase();

    const matching: HostingPastOccasionDto[] = [...ctx.hostingOccasions.values()]
      .filter((occ) => {
        if (excludeOccasionId && occ.id.toLowerCase() === excludeOccasionId) return false;
        const isPastOrCancelled =
          occ.supperDate < ctx.scheduleCalendar.today || occ.status === 'cancelled';
        if (!isPastOrCancelled) return false;
        if (q && !hosting.hostingDisplayTitle(occ.title).toLowerCase().includes(q)) return false;
        return true;
      })
      .sort(
        (a, b) => b.supperDate.localeCompare(a.supperDate) || b.createdAt.localeCompare(a.createdAt)
      )
      .slice(0, 50)
      .map((occ) => {
        const guests = occ.participants
          .filter((p) => {
            if (p.kind !== 'guest' || !p.active) return false;
            if (occ.status === 'cancelled' && p.addedBy != null) {
              const voteCount = Object.keys(occ.votes[p.id] ?? {}).length;
              if (voteCount === 0) return false;
            }
            return true;
          })
          .map((p) => ({
            name: p.name,
            dietaryRestrictions: p.dietaryRestrictions,
          }));
        return {
          occasionId: occ.id as any,
          title: hosting.hostingDisplayTitle(occ.title),
          supperDate: occ.supperDate as any,
          guestCount: guests.length,
          guests,
        };
      });

    const payload: HostingPastGuestsDto = { occasions: matching };
    return ctx.fulfill(route, { status: 200, json: { data: payload } });
  });

  // 5c. POST /api/hosting/{id}/participants
  await page.route('**/api/hosting/*/participants', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'participants') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      name?: unknown;
      dietaryRestrictions?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    const nameLen = [...rawName].length;
    if (nameLen < 1 || nameLen > 60) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_GUEST_NAME',
          message: 'Enter a name (1-60 characters)',
        },
      });
    }

    if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_DIETARY_RESTRICTIONS',
          message: 'Dietary restrictions must be a string.',
        },
      });
    }
    const dietary =
      typeof body.dietaryRestrictions === 'string' ? body.dietaryRestrictions.trim() || null : null;
    if (dietary && [...dietary].length > 200) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'DIETARY_TOO_LONG',
          message: 'Keep dietary restrictions under 200 characters.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `participant-add:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Occasion is cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const lowered = rawName.toLowerCase();
    const duplicate = occasion.participants.find(
      (p) => p.active && hosting.liveParticipantName(p).trim().toLowerCase() === lowered
    );
    if (duplicate) {
      const dupName = hosting.liveParticipantName(duplicate).trim();
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DUPLICATE_PARTICIPANT_NAME',
          message: `${dupName} is already on the list`,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const preferredGuestId =
      lowered === 'grandma'
        ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDMA
        : lowered === 'grandpa'
          ? MOCK_IDS.HOSTING_PARTICIPANT_GRANDPA
          : null;
    occasion.participants.push({
      id: hosting.allocateParticipantId(preferredGuestId),
      kind: 'guest',
      familyMemberId: null,
      name: rawName,
      included: true,
      addedBy: null,
      active: true,
      tokenVersion: 1,
      firstOpenedAt: null,
      issuedForDate: null,
      completedAt: null,
      dietaryRestrictions: dietary,
      dietaryRestrictionsFrom: null,
      dietaryRestrictionsUpdatedAt: dietary ? new Date().toISOString() : null,
    });
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5d. DELETE /api/hosting/{id}/participants/{pid}
  await page.route('**/api/hosting/*/participants/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[4] !== 'participants') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
    const headers = hosting.hostingRequestHeaders(route);
    const mutationId = headers['x-mutation-id'];
    if (mutationId !== undefined && !hosting.hostingUuidPattern.test(mutationId)) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'X-Mutation-Id must be a valid UUID.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    if (mutationId) {
      const mutationKey = `participant-del:${id}:${pid}:${mutationId}`;
      if (ctx.hostingMutationOutcomes.has(mutationKey)) {
        return ctx.fulfill(route, {
          status: 200,
          json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
        });
      }
    }

    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Occasion is cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const participant = occasion.participants.find(
      (p) => p.id.toLowerCase() === pid.toLowerCase() && p.active
    );
    if (!participant) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Hosting occasion or guest participant not found.',
        },
      });
    }
    if (participant.kind !== 'guest') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'PARTICIPANT_NOT_REMOVABLE',
          message: 'Household members cannot be removed as guests.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    participant.active = false;
    participant.dietaryRestrictions = null;
    participant.dietaryRestrictionsFrom = null;
    participant.dietaryRestrictionsUpdatedAt = null;
    delete occasion.votes[participant.id];
    for (const [tokenKey, tokenRec] of ctx.hostingGuestTokens.entries()) {
      if (tokenRec.occasionId === occasion.id && tokenRec.participantId === participant.id) {
        ctx.hostingGuestTokens.delete(tokenKey);
      }
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);
    if (mutationId) {
      ctx.hostingMutationOutcomes.set(`participant-del:${id}:${pid}:${mutationId}`, true);
    }

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5e. DELETE /api/hosting/{id}/candidates/{recipeId}
  await page.route('**/api/hosting/*/candidates/*', async (route) => {
    if (route.request().method() !== 'DELETE') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[4] !== 'candidates') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const recipeId = segments[5] ?? '';
    const headers = hosting.hostingRequestHeaders(route);
    const mutationId = headers['x-mutation-id'];
    if (mutationId !== undefined && !hosting.hostingUuidPattern.test(mutationId)) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'X-Mutation-Id must be a valid UUID.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    if (mutationId) {
      const mutationKey = `candidate-del:${id}:${recipeId}:${mutationId}`;
      if (ctx.hostingMutationOutcomes.has(mutationKey)) {
        return ctx.fulfill(route, {
          status: 200,
          json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
        });
      }
    }

    if (occasion.status !== 'open' && occasion.status !== 'chosen') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_LOCKED',
          message: 'Dishes for this occasion are locked.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    if (
      occasion.status === 'chosen' &&
      occasion.chosenRecipeId &&
      occasion.chosenRecipeId.toLowerCase() === recipeId.toLowerCase()
    ) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_LOCKED',
          message: 'The active chosen dish cannot be removed. Change the dish first.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const idx = occasion.shortlist.findIndex(
      (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
    );
    if (idx < 0) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'CANDIDATE_NOT_FOUND',
          message: 'Hosting occasion or shortlisted dish not found.',
        },
      });
    }

    const [removed] = occasion.shortlist.splice(idx, 1);
    if (removed) {
      for (const pVotes of Object.values(occasion.votes)) {
        delete pVotes[removed.recipeId];
      }
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    if (mutationId) {
      ctx.hostingMutationOutcomes.set(`candidate-del:${id}:${recipeId}:${mutationId}`, true);
    }

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5f. PUT /api/hosting/{id}/participants/{pid}/dietary-restrictions
  await page.route('**/api/hosting/*/participants/*/dietary-restrictions', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 7 ||
      segments[4] !== 'participants' ||
      segments[6] !== 'dietary-restrictions'
    ) {
      return route.fallback();
    }
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const pid = segments[5] ?? '';
    const body = route.request().postDataJSON() as {
      dietaryRestrictions?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    if (body.dietaryRestrictions != null && typeof body.dietaryRestrictions !== 'string') {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_DIETARY_RESTRICTIONS',
          message: 'Dietary restrictions must be a string.',
        },
      });
    }
    const note =
      typeof body.dietaryRestrictions === 'string' ? body.dietaryRestrictions.trim() || null : null;
    if (note && [...note].length > 200) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'DIETARY_TOO_LONG',
          message: 'Keep dietary restrictions under 200 characters.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `host-dietary:${id}:${pid}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Occasion is cancelled.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const participant = occasion.participants.find(
      (p) => p.id.toLowerCase() === pid.toLowerCase() && p.active
    );
    if (!participant) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Occasion or active participant not found.',
        },
      });
    }

    participant.dietaryRestrictions = note;
    participant.dietaryRestrictionsFrom = null;
    participant.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
    occasion.version++;
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, false);
  });

  // 5g. GET /api/hosting/{id}/votes?participantId= and POST /api/hosting/{id}/votes
  await page.route('**/api/hosting/*/votes*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'votes') return route.fallback();
    const method = route.request().method();
    if (method !== 'GET' && method !== 'POST') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);

    const id = segments[3] ?? '';
    const occasion = ctx.hostingOccasions.get(id);

    if (method === 'GET') {
      const url = new URL(route.request().url());
      const participantId = url.searchParams.get('participantId') ?? '';
      if (!hosting.hostingUuidPattern.test(participantId)) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_PARTICIPANT_ID',
            message: 'Valid participantId is required.',
          },
        });
      }
      if (!occasion) {
        return ctx.fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'OCCASION_NOT_FOUND',
            message: 'Hosting occasion not found.',
          },
        });
      }
      const participant = occasion.participants.find(
        (p) =>
          p.id.toLowerCase() === participantId.toLowerCase() &&
          p.active &&
          p.kind === 'household' &&
          p.included &&
          hosting.isLiveHouseholdParticipant(p)
      );
      if (!participant) {
        return ctx.fulfill(route, {
          status: 404,
          json: {
            status: 404,
            code: 'PARTICIPANT_NOT_FOUND',
            message: 'Occasion or included household participant not found.',
          },
        });
      }
      const live = hosting.liveShortlistOf(occasion);
      const rawVotes = occasion.votes[participant.id] ?? {};
      const votes: Record<string, MockHostingVote> = {};
      for (const item of live) {
        const v = rawVotes[item.recipeId];
        if (v) votes[item.recipeId] = v;
      }
      const dto: HostingParticipantVotesDto = {
        participantId: participant.id as any,
        displayName: hosting.liveParticipantName(participant),
        votes: votes as any,
      };
      return ctx.fulfill(route, { status: 200, json: { data: dto } });
    }

    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);
    const body = route.request().postDataJSON() as {
      participantId?: unknown;
      recipeId?: unknown;
      vote?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.participantId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.participantId) ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      (body.vote !== 'like' && body.vote !== 'pass') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_VOTE',
          message: 'Valid participantId, recipeId, vote, and mutationId are required.',
        },
      });
    }

    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `household-vote:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status !== 'open') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: occasion.status === 'chosen' ? 'OCCASION_CHOSEN' : 'OCCASION_CANCELLED',
          message:
            occasion.status === 'chosen' ? 'The menu is already set.' : 'Occasion is cancelled.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const participant = occasion.participants.find(
      (p) =>
        p.id.toLowerCase() === (body.participantId as string).toLowerCase() &&
        p.active &&
        p.kind === 'household' &&
        p.included &&
        hosting.isLiveHouseholdParticipant(p)
    );
    if (!participant) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Occasion or included household participant not found.',
        },
      });
    }

    const live = hosting.liveShortlistOf(occasion);
    const shortlistItem = live.find(
      (item) => item.recipeId.toLowerCase() === (body.recipeId as string).toLowerCase()
    );
    if (!shortlistItem) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'DISH_NOT_ON_SHORTLIST',
          message: 'Dish is not on the live shortlist.',
        },
      });
    }

    const participantVotes = (occasion.votes[participant.id] ??= {});
    participantVotes[shortlistItem.recipeId] = body.vote;
    if (
      live.length > 0 &&
      live.every((item) => participantVotes[item.recipeId] != null) &&
      participant.completedAt == null
    ) {
      participant.completedAt = new Date().toISOString();
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5h. POST /api/hosting/{id}/choose
  await page.route('**/api/hosting/*/choose', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'choose') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      recipeId?: unknown;
      expectedStatus?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      (body.expectedStatus !== 'open' &&
        body.expectedStatus !== 'chosen' &&
        body.expectedStatus !== 'cancelled') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_CHOOSE',
          message: 'Valid recipeId, expectedStatus, and mutationId are required.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `choose:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status !== body.expectedStatus || occasion.status !== 'open') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code:
            occasion.status !== body.expectedStatus
              ? 'STATUS_MISMATCH'
              : occasion.status === 'chosen'
                ? 'OCCASION_CHOSEN'
                : 'OCCASION_CANCELLED',
          message:
            occasion.status === 'chosen'
              ? 'A winning dish was already chosen.'
              : occasion.status === 'cancelled'
                ? 'This hosting occasion was cancelled.'
                : 'Occasion status changed.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'RECIPE_NOT_FOUND',
          message: 'Recipe not found.',
        },
      });
    }

    occasion.status = 'chosen';
    occasion.chosenRecipeId = body.recipeId;
    occasion.dishes = [hosting.buildHostingSupperDish(body.recipeId)];
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5i. PUT /api/hosting/{id}/dish
  await page.route('**/api/hosting/*/dish', async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'dish') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      recipeId?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.recipeId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.recipeId) ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_DISH',
          message: 'Valid recipeId and mutationId are required.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `change-dish:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status !== 'chosen') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: occasion.status === 'cancelled' ? 'OCCASION_CANCELLED' : 'OCCASION_NOT_CHOSEN',
          message:
            occasion.status === 'cancelled'
              ? 'This hosting occasion was cancelled.'
              : 'Choose a winning dish before changing it.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    if (!ctx.isKnownRecipe(body.recipeId)) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'RECIPE_NOT_FOUND',
          message: 'Recipe not found.',
        },
      });
    }

    const targetId = body.recipeId;
    const existingIdx = occasion.dishes.findIndex(
      (d) => d.recipe?.id?.toLowerCase() === targetId.toLowerCase()
    );
    if (existingIdx > 0) {
      const promoted = occasion.dishes[existingIdx]!;
      const remaining = occasion.dishes.filter((_, i) => i !== existingIdx);
      occasion.dishes = [promoted, ...sortMockDishesByCourse(remaining)];
    } else if (existingIdx < 0) {
      const newHeadline = hosting.buildHostingSupperDish(targetId);
      const sides = occasion.dishes.slice(1);
      occasion.dishes = [newHeadline, ...sortMockDishesByCourse(sides)];
    }
    occasion.chosenRecipeId = occasion.dishes[0]?.recipe?.id ?? targetId;
    if (
      !occasion.shortlist.some((item) => item.recipeId.toLowerCase() === targetId.toLowerCase())
    ) {
      occasion.shortlist.push({
        recipeId: targetId,
        addedAt: new Date().toISOString(),
        addedAfterChosen: true,
      });
    }
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5j. POST /api/hosting/{id}/cancel
  await page.route('**/api/hosting/*/cancel', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[4] !== 'cancel') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      expectedStatus?: unknown;
      dishDisposition?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      (body.expectedStatus !== 'open' &&
        body.expectedStatus !== 'chosen' &&
        body.expectedStatus !== 'cancelled') ||
      (body.dishDisposition != null &&
        body.dishDisposition !== 'keep' &&
        body.dishDisposition !== 'clear') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_CANCEL',
          message: 'Valid expectedStatus and mutationId are required.',
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `cancel:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
      });
    }

    if (occasion.status === 'cancelled' || occasion.status !== body.expectedStatus) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: occasion.status === 'cancelled' ? 'OCCASION_CANCELLED' : 'STATUS_MISMATCH',
          message:
            occasion.status === 'cancelled'
              ? 'This hosting occasion was already cancelled.'
              : 'Occasion status changed.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    if (occasion.status === 'chosen') {
      if (body.dishDisposition !== 'keep' && body.dishDisposition !== 'clear') {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'MISSING_DISH_DISPOSITION',
            message: 'Choose whether to keep or clear the dish.',
          },
        });
      }
      if (body.dishDisposition === 'keep') {
        const existingEntry = ctx.scheduleEntries.get(occasion.supperDate);
        const keptDishes =
          occasion.dishes.length > 0
            ? occasion.dishes.map((d) => ({ ...d }))
            : occasion.chosenRecipeId
              ? [hosting.buildHostingSupperDish(occasion.chosenRecipeId)]
              : [];
        if (keptDishes.length > 0) {
          const mealPlanEntry: MealPlan = { kind: 'meal', dishes: keptDishes };
          if (existingEntry) {
            existingEntry.plan = mealPlanEntry as unknown as SupperPlanDto;
          } else {
            ctx.scheduleEntries.set(occasion.supperDate, {
              plan: mealPlanEntry as unknown as SupperPlanDto,
              status: 0,
            });
          }
        } else {
          ctx.scheduleEntries.delete(occasion.supperDate);
        }
      } else {
        ctx.scheduleEntries.delete(occasion.supperDate);
      }
    } else {
      ctx.scheduleEntries.delete(occasion.supperDate);
    }

    // Retain ctx.hostingGuestTokens rows so guest reads return expired/cancelled (not notActive).
    occasion.status = 'cancelled';
    occasion.chosenRecipeId = null;
    occasion.dishes = [];
    occasion.version++;
    ctx.scheduleRevision++;
    ctx.servingMock.syncHostingDate(occasion.supperDate, null);
    ctx.servingMock.calendarChanged(
      [occasion.supperDate],
      ctx.scheduleCalendar.referenceWeekStartDate
    );
    ctx.hostingMutationOutcomes.set(mutationKey, true);

    await ctx.fulfill(route, {
      status: 200,
      json: { data: hosting.buildHostingOverview(occasion, actingMemberId) },
    });
    await hosting.emitHostingUpdated(occasion, true);
  });

  // 5k. POST /api/hosting/{id}/date
  await page.route('**/api/hosting/*/date*', async (route) => {
    if (route.request().method() !== 'POST') return route.fallback();
    const url = new URL(route.request().url());
    const segments = hosting.hostingRelSegments(url.href);
    if (segments.length !== 5 || segments[4] !== 'date') return route.fallback();
    if (!(await hosting.hasHouseholdAuth(route))) return hosting.rejectUnauthorized(route);
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const hasExplicitRef = url.searchParams.has('referenceWeekStartDate');
    const refFromQuery = ctx.readReference(url);
    if (hasExplicitRef && !refFromQuery) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_REFERENCE_WEEK',
          message: 'referenceWeekStartDate must be a yyyy-MM-dd Monday.',
        },
      });
    }
    const refMonday = refFromQuery ?? ctx.scheduleCalendar.referenceWeekStartDate;

    const id = segments[3] ?? '';
    const body = route.request().postDataJSON() as {
      date?: unknown;
      displaced?: unknown;
      cookedDisposition?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_MUTATION_ID',
          message: 'Valid mutationId is required.',
        },
      });
    }

    if (!hosting.isValidHostingDate(body.date) || body.date < ctx.scheduleCalendar.today) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_SUPPER_DATE',
          message: 'Choose today or a future date.',
        },
      });
    }

    let displacedInput: MoveHostingDisplacedDto | null = null;
    if (body.displaced !== undefined && body.displaced !== null) {
      if (typeof body.displaced !== 'object') {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DISPLACED',
            message: 'Invalid displaced supper instruction.',
          },
        });
      }
      const rawDisplaced = body.displaced as Record<string, unknown>;
      if (
        rawDisplaced.action !== 'tomorrow' &&
        rawDisplaced.action !== 'next_week' &&
        rawDisplaced.action !== 'drop'
      ) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_DISPLACED',
            message: "Displaced action must be 'tomorrow', 'next_week', or 'drop'.",
          },
        });
      }
      if (
        rawDisplaced.expectedPlanToken !== undefined &&
        rawDisplaced.expectedPlanToken !== null &&
        (typeof rawDisplaced.expectedPlanToken !== 'string' ||
          !/^v1\.[A-Za-z0-9_-]{43}$/.test(rawDisplaced.expectedPlanToken))
      ) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_PLAN_TOKEN',
            message: 'Invalid expectedPlanToken.',
          },
        });
      }
      if (
        rawDisplaced.cookedDisposition !== undefined &&
        rawDisplaced.cookedDisposition !== null &&
        rawDisplaced.cookedDisposition !== 'reset' &&
        rawDisplaced.cookedDisposition !== 'preserve'
      ) {
        return ctx.fulfill(route, {
          status: 400,
          json: {
            status: 400,
            code: 'INVALID_COOKED_DISPOSITION',
            message: "cookedDisposition must be 'reset' or 'preserve'.",
          },
        });
      }
      displacedInput = {
        action: rawDisplaced.action,
        expectedPlanToken: (rawDisplaced.expectedPlanToken as string | null | undefined) ?? null,
        cookedDisposition:
          (rawDisplaced.cookedDisposition as
            MoveHostingDisplacedDto['cookedDisposition'] | undefined) ?? null,
      };
    }

    if (
      body.cookedDisposition !== undefined &&
      body.cookedDisposition !== null &&
      body.cookedDisposition !== 'reset' &&
      body.cookedDisposition !== 'preserve'
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_COOKED_DISPOSITION',
          message: "cookedDisposition must be 'reset' or 'preserve'.",
        },
      });
    }

    const occasion = ctx.hostingOccasions.get(id);
    if (!occasion) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'OCCASION_NOT_FOUND',
          message: 'Hosting occasion not found.',
        },
      });
    }

    const actingMemberId = await hosting.resolveActingMemberId(route);
    const mutationKey = `move-date:${id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      const cached = ctx.hostingMutationOutcomes.get(mutationKey) as {
        displacedDestinationDate: string | null;
      };
      const replayResult: MoveHostingDateResultDto = {
        overview: hosting.buildHostingOverview(occasion, actingMemberId),
        displacedDestinationDate: cached.displacedDestinationDate as any,
      };
      return ctx.fulfill(route, { status: 200, json: { data: replayResult } });
    }

    if (occasion.status === 'cancelled') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CANCELLED',
          message: 'Cancelled hosting occasions cannot be moved.',
          currentStatus: 'cancelled',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const newDate = body.date;
    const oldDate = occasion.supperDate;
    if (newDate === oldDate) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'SAME_DATE',
          message: 'Choose a different date.',
        },
      });
    }

    const targetOccasion = [...ctx.hostingOccasions.values()].find(
      (occ) => occ.id !== occasion.id && occ.supperDate === newDate && occ.status !== 'cancelled'
    );
    if (targetOccasion || ctx.scheduleEntries.get(newDate)?.plan?.kind === 'hosting') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'TARGET_DATE_HAS_OCCASION',
          message: 'There is already a hosting occasion on that date.',
          occasionId: targetOccasion?.id ?? null,
          occasionTitle: targetOccasion ? hosting.hostingDisplayTitle(targetOccasion.title) : null,
        },
      });
    }

    const targetEntry = ctx.scheduleEntries.get(newDate);
    const targetOccupied = Boolean(targetEntry && targetEntry.plan?.kind !== 'empty');
    if (targetOccupied) {
      if (
        !displacedInput ||
        (displacedInput.expectedPlanToken != null &&
          ctx.removalToken(newDate, targetEntry!) !== displacedInput.expectedPlanToken)
      ) {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'TARGET_DATE_OCCUPIED',
            message: !displacedInput
              ? 'Target date already has a supper plan.'
              : 'Target date supper plan changed. Refresh and try again.',
          },
        });
      }
    } else if (displacedInput?.expectedPlanToken != null) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'TARGET_DATE_OCCUPIED',
          message: 'Target date supper plan changed. Refresh and try again.',
        },
      });
    }

    const isAnchoredForDisplaced = (d: string): boolean => {
      if (d === oldDate) return false;
      if (d === newDate) return true;
      return ctx.isAnchoredScheduleDate(d);
    };
    const isOccupiedForDisplaced = (d: string): boolean => {
      if (d === oldDate) return false;
      if (d === newDate) return true;
      return ctx.scheduleEntries.has(d) || ctx.isActiveHostingDate(d);
    };

    let displacedDestinationDate: string | null = null;
    const changedDates = new Set<string>([oldDate, newDate]);
    let pendingTomorrow: {
      landingDate: string;
      movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }>;
      displacedEntry: MockScheduleEntry;
    } | null = null;
    let pendingNextWeek: {
      destDate: string;
      movedEntry: MockScheduleEntry;
    } | null = null;

    if (targetOccupied && targetEntry && displacedInput) {
      if (displacedInput.action === 'tomorrow') {
        let cursor = ctx.addDays(newDate, 1);
        while (isAnchoredForDisplaced(cursor)) {
          cursor = ctx.addDays(cursor, 1);
        }
        const landingDate = cursor;
        const movableChain: Array<{
          fromDate: string;
          toDate: string;
          entry: MockScheduleEntry;
        }> = [];
        let scan = landingDate;
        while (scan !== oldDate && ctx.scheduleEntries.has(scan) && !isAnchoredForDisplaced(scan)) {
          const entry = ctx.scheduleEntries.get(scan)!;
          let nextSlot = ctx.addDays(scan, 1);
          while (isAnchoredForDisplaced(nextSlot)) {
            nextSlot = ctx.addDays(nextSlot, 1);
          }
          movableChain.push({ fromDate: scan, toDate: nextSlot, entry });
          scan = nextSlot;
        }
        const displacedHasRecipe = dayRecipe(targetEntry) != null;
        if (
          targetEntry.status === 4 ||
          (displacedHasRecipe && targetEntry.status === 2) ||
          movableChain.some((step) => step.entry.status === 2 || step.entry.status === 4)
        ) {
          return ctx.fulfill(route, {
            status: 409,
            json: {
              status: 409,
              code: 'DISPLACED_BLOCKED',
              message:
                'A cooked or awaiting-consensus meal blocks moving the displaced supper to tomorrow.',
            },
          });
        }
        displacedDestinationDate = landingDate;
        pendingTomorrow = {
          landingDate,
          movableChain,
          displacedEntry: targetEntry,
        };
        changedDates.add(landingDate);
        for (const step of movableChain) {
          changedDates.add(step.fromDate);
          changedDates.add(step.toDate);
        }
      } else if (displacedInput.action === 'next_week') {
        if (targetEntry.status === 4) {
          return ctx.fulfill(route, {
            status: 409,
            json: {
              status: 409,
              code: 'DISPLACED_BLOCKED',
              message: 'Meals awaiting consensus cannot be deferred.',
            },
          });
        }
        let dest = ctx.addDays(ctx.mondayOf(newDate), 7);
        while (isOccupiedForDisplaced(dest)) {
          dest = ctx.addDays(dest, 1);
        }
        let movedEntry: MockScheduleEntry;
        if (targetEntry.plan?.kind === 'meal') {
          const wasCooked = targetEntry.status === 2;
          const sourceDishes: Array<{ role: string; recipe: any; preparation?: any }> =
            Array.isArray((targetEntry.plan as any).dishes) ? (targetEntry.plan as any).dishes : [];
          const hasAnyPrepared = wasCooked || sourceDishes.some((dish) => dish.preparation != null);
          const preservePrepared =
            hasAnyPrepared && displacedInput.cookedDisposition === 'preserve';
          const preserveCooked = wasCooked && preservePrepared;
          movedEntry = {
            plan: {
              kind: 'meal',
              dishes: sourceDishes.map((dish) => ({
                ...dish,
                preparation: preservePrepared ? (dish.preparation ?? null) : null,
              })),
            } as SupperPlanDto,
            status: preserveCooked ? 2 : 0,
            ...(preserveCooked && targetEntry.preparation
              ? { preparation: targetEntry.preparation }
              : {}),
          };
        } else {
          movedEntry = {
            plan: structuredClone(targetEntry.plan),
            status: targetEntry.status,
          };
        }
        if (ctx.entryIds.has(targetEntry)) {
          ctx.entryIds.set(movedEntry, ctx.entryIds.get(targetEntry)!);
        }
        displacedDestinationDate = dest;
        pendingNextWeek = { destDate: dest, movedEntry };
        changedDates.add(dest);
      } else if (displacedInput.action === 'drop') {
        displacedDestinationDate = null;
      }
    }

    // Apply all mutations atomically now that validation & conflict checks passed.
    const oldEntry = ctx.scheduleEntries.get(oldDate);
    ctx.scheduleEntries.delete(oldDate);
    ctx.scheduleEntries.delete(newDate);

    if (pendingTomorrow) {
      for (const step of [...pendingTomorrow.movableChain].reverse()) {
        ctx.scheduleEntries.set(step.toDate, step.entry);
        ctx.scheduleEntries.delete(step.fromDate);
      }
      ctx.scheduleEntries.set(pendingTomorrow.landingDate, pendingTomorrow.displacedEntry);
    } else if (pendingNextWeek) {
      ctx.scheduleEntries.set(pendingNextWeek.destDate, pendingNextWeek.movedEntry);
    }

    occasion.supperDate = newDate;
    occasion.version++;
    // Note: NEVER overwrite participant.issuedForDate here. Participants whose links were
    // issued/opened before the move keep their original issuedForDate and see dateChanged: true.

    const hostWasCooked = oldEntry?.status === 2;
    const hostHadPreparedDishes = occasion.dishes.some((dish) => dish.preparation != null);
    const hostHasAnyPrepared = hostWasCooked || hostHadPreparedDishes;
    const preserveHostPrepared = hostHasAnyPrepared && body.cookedDisposition === 'preserve';
    const preserveHostCooked = hostWasCooked && preserveHostPrepared;
    if (hostHasAnyPrepared && !preserveHostPrepared) {
      occasion.dishes = occasion.dishes.map((dish) => ({
        ...dish,
        preparation: null,
      }));
    }

    const movedHostingEntry: MockScheduleEntry = {
      plan: hosting.buildHostingPlan(occasion) as unknown as SupperPlanDto,
      status: preserveHostCooked ? 2 : 0,
      ...(preserveHostCooked && oldEntry?.preparation ? { preparation: oldEntry.preparation } : {}),
    };
    if (oldEntry && ctx.entryIds.has(oldEntry)) {
      ctx.entryIds.set(movedHostingEntry, ctx.entryIds.get(oldEntry)!);
    }
    ctx.scheduleEntries.set(newDate, movedHostingEntry);

    const headcount = Math.max(
      1,
      occasion.participants.filter((p) => p.active && p.included).length
    );
    ctx.servingMock.syncHostingDate(oldDate, null);
    ctx.servingMock.syncHostingDate(newDate, headcount);
    const changedDateList = [...changedDates];
    ctx.servingMock.calendarChanged(changedDateList, refMonday);

    ctx.scheduleRevision++;
    ctx.hostingMutationOutcomes.set(mutationKey, { displacedDestinationDate });

    const resultDto: MoveHostingDateResultDto = {
      overview: hosting.buildHostingOverview(occasion, actingMemberId),
      displacedDestinationDate: displacedDestinationDate as any,
    };
    await ctx.fulfill(route, {
      status: 200,
      json: { data: resultDto },
    });

    const affectedWeekOffsets = [
      ...new Set(
        changedDateList.map((d) =>
          Math.round(
            (Date.parse(`${ctx.mondayOf(d)}T00:00:00Z`) - Date.parse(`${refMonday}T00:00:00Z`)) /
              (7 * 86400000)
          )
        )
      ),
    ].sort((a, b) => a - b);
    const defaultNewWeekOffset = Math.round(
      (Date.parse(`${ctx.mondayOf(occasion.supperDate)}T00:00:00Z`) -
        Date.parse(`${ctx.scheduleCalendar.referenceWeekStartDate}T00:00:00Z`)) /
        (7 * 86400000)
    );
    await hosting.emitHostingUpdated(occasion, true);
    for (const offset of affectedWeekOffsets) {
      if (
        refMonday === ctx.scheduleCalendar.referenceWeekStartDate &&
        offset === defaultNewWeekOffset
      ) {
        continue;
      }
      await ctx.emitSchedule(offset, refMonday);
    }
  });

  // 6. GET /api/hosting/guest/{token}
}
