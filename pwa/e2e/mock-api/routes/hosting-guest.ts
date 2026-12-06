import type {
  HostingGuestDietaryResultDto,
  HostingGuestDishDto,
  HostingGuestMenuDishDto,
  HostingGuestMenuDishDto_role,
  HostingGuestViewDto,
  HostingGuestVoteResultDto,
  HostingHandoffGrantDto,
} from '../../../src/lib/api/generated/models/index';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import {
  PLUS_ONE_THROTTLE_LIMIT,
  PLUS_ONE_THROTTLE_WINDOW_MS,
  type MockCommonContext,
  type MockHostingParticipant,
} from '../context';
import type { HostingHelpers } from '../hosting-helpers';

export async function registerHostingGuestRoutes(
  ctx: MockCommonContext,
  hosting: HostingHelpers
): Promise<void> {
  const { page } = ctx;
  await page.route('**/api/hosting/guest/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 5 || segments[3] !== 'guest') return route.fallback();
    if (route.request().method() !== 'GET') return route.fallback();
    const headers = hosting.hostingRequestHeaders(route);
    if (headers['x-hosting-grant'] !== undefined) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'GRANT_NOT_ALLOWED',
          message: 'Borrowed-turn grants cannot read guest invitations.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
    const record = ctx.hostingGuestTokens.get(token);
    const occasion = record ? ctx.hostingOccasions.get(record.occasionId) : undefined;
    const participant =
      record && occasion
        ? occasion.participants.find((p) => p.id === record.participantId)
        : undefined;

    const isNotActive =
      !record ||
      !occasion ||
      !participant ||
      !participant.active ||
      !hosting.isLiveHouseholdParticipant(participant) ||
      participant.tokenVersion !== record.tokenVersion ||
      (participant.kind === 'household' && !participant.included);

    if (isNotActive) {
      const view: HostingGuestViewDto = {
        state: 'expired',
        expiredReason: 'notActive',
        occasion: {
          title: occasion ? hosting.hostingDisplayTitle(occasion.title) : "We're hosting",
          supperDate: (occasion ? occasion.supperDate : ctx.scheduleCalendar.today) as any,
          dateChanged: false,
        },
        me: {
          name: participant ? hosting.liveParticipantName(participant) : '',
          dietaryRestrictions: null,
          hasVoted: false,
          hasCompletedOnce: false,
        },
        dishes: [],
        newDishIds: [],
        otherGuests: [],
        menu: null,
      };
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (occasion.status === 'cancelled') {
      const view: HostingGuestViewDto = {
        state: 'expired',
        expiredReason: 'cancelled',
        occasion: {
          title: hosting.hostingDisplayTitle(occasion.title),
          supperDate: occasion.supperDate as any,
          dateChanged: Boolean(
            participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
          ),
        },
        me: {
          name: hosting.liveParticipantName(participant),
          dietaryRestrictions: participant.dietaryRestrictions,
          hasVoted: false,
          hasCompletedOnce: participant.completedAt != null,
        },
        dishes: [],
        newDishIds: [],
        otherGuests: [],
        menu: null,
      };
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (ctx.scheduleCalendar.today > occasion.supperDate) {
      const view: HostingGuestViewDto = {
        state: 'expired',
        expiredReason: 'supperPassed',
        occasion: {
          title: hosting.hostingDisplayTitle(occasion.title),
          supperDate: occasion.supperDate as any,
          dateChanged: Boolean(
            participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
          ),
        },
        me: {
          name: hosting.liveParticipantName(participant),
          dietaryRestrictions: participant.dietaryRestrictions,
          hasVoted: false,
          hasCompletedOnce: participant.completedAt != null,
        },
        dishes: [],
        newDishIds: [],
        otherGuests: [],
        menu: null,
      };
      return ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    let openedNow = false;
    if (participant.firstOpenedAt == null) {
      participant.firstOpenedAt = new Date().toISOString();
      occasion.version++;
      openedNow = true;
    }
    if (participant.issuedForDate == null) {
      participant.issuedForDate = occasion.supperDate;
    }

    const live = hosting.liveShortlistOf(occasion);
    const participantVotes = occasion.votes[participant.id] ?? {};
    const hasVoted = live.some((item) => participantVotes[item.recipeId] != null);
    const newDishIds =
      participant.completedAt != null
        ? live
            .filter((item) => participantVotes[item.recipeId] == null)
            .map((item) => item.recipeId as any)
        : [];
    const otherGuests = occasion.participants
      .filter((p) => p.kind === 'guest' && p.active && p.id !== participant.id)
      .map((p) => ({
        participantId: p.id as any,
        name: p.name,
        voted: hosting.hostingParticipantStatus(occasion, p) === 'voted',
      }));

    if (occasion.status === 'chosen') {
      const rawDishes =
        occasion.dishes.length > 0
          ? occasion.dishes
          : occasion.chosenRecipeId
            ? [hosting.buildHostingSupperDish(occasion.chosenRecipeId)]
            : live[0]?.recipeId
              ? [hosting.buildHostingSupperDish(live[0].recipeId)]
              : [];
      const menuDishes: HostingGuestMenuDishDto[] = rawDishes
        .filter((d) => d.recipe?.id && ctx.isKnownRecipe(String(d.recipe.id)))
        .map((d) => {
          const recipe = hosting.resolveHostingRecipe(String(d.recipe!.id));
          return {
            recipeId: recipe.recipeId as any,
            role: (d.role ?? 'main') as HostingGuestMenuDishDto_role,
            title: recipe.title,
            description: recipe.description,
            heroUrl: recipe.heroUrl,
            ingredientLines: recipe.ingredientLines,
          };
        });
      const headlineMenuDish = menuDishes[0] ?? null;
      const view: HostingGuestViewDto = {
        state: 'menuReveal',
        expiredReason: null,
        occasion: {
          title: hosting.hostingDisplayTitle(occasion.title),
          supperDate: occasion.supperDate as any,
          dateChanged: Boolean(
            participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
          ),
        },
        me: {
          name: hosting.liveParticipantName(participant),
          dietaryRestrictions: participant.dietaryRestrictions,
          hasVoted,
          hasCompletedOnce: participant.completedAt != null,
        },
        dishes: [],
        newDishIds: [],
        otherGuests,
        menu: headlineMenuDish
          ? {
              recipeId: headlineMenuDish.recipeId,
              title: headlineMenuDish.title,
              description: headlineMenuDish.description,
              heroUrl: headlineMenuDish.heroUrl,
              ingredientLines: headlineMenuDish.ingredientLines,
              dishes: menuDishes,
            }
          : null,
      };
      await ctx.fulfill(route, { status: 200, json: { data: view } });
    } else {
      const dishes: HostingGuestDishDto[] = live.map((item) => {
        const recipe = hosting.resolveHostingRecipe(item.recipeId);
        return {
          recipeId: item.recipeId as any,
          title: recipe.title,
          description: recipe.description,
          heroUrl: recipe.heroUrl,
          ingredientLines: recipe.ingredientLines,
          myVote: (participantVotes[item.recipeId] ?? null) as any,
        };
      });
      const view: HostingGuestViewDto = {
        state: 'voting',
        expiredReason: null,
        occasion: {
          title: hosting.hostingDisplayTitle(occasion.title),
          supperDate: occasion.supperDate as any,
          dateChanged: Boolean(
            participant.issuedForDate && participant.issuedForDate !== occasion.supperDate
          ),
        },
        me: {
          name: hosting.liveParticipantName(participant),
          dietaryRestrictions: participant.dietaryRestrictions,
          hasVoted,
          hasCompletedOnce: participant.completedAt != null,
        },
        dishes,
        newDishIds,
        otherGuests,
        menu: null,
      };
      await ctx.fulfill(route, { status: 200, json: { data: view } });
    }

    if (openedNow) {
      await hosting.emitHostingUpdated(occasion, false);
    }
  });

  // 7. PUT /api/hosting/guest/{token}/votes/{recipeId}
  await page.route('**/api/hosting/guest/*/votes/*', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 7 || segments[3] !== 'guest' || segments[5] !== 'votes') {
      return route.fallback();
    }
    if (route.request().method() !== 'PUT') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const token = decodeURIComponent(segments[4] ?? '');
    const recipeId = segments[6] ?? '';
    const body = route.request().postDataJSON() as {
      vote?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !hosting.hostingUuidPattern.test(recipeId) ||
      !body ||
      (body.vote !== 'like' && body.vote !== 'pass') ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_VOTE',
          message: 'Valid vote and mutationId are required.',
        },
      });
    }

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    const headers = hosting.hostingRequestHeaders(route);
    const grantHeader = headers['x-hosting-grant'];
    const isBorrowedTurn = grantHeader !== undefined;
    let participant = owner;
    if (isBorrowedTurn) {
      const target = hosting.resolveHandoffGrant(occasion, owner, grantHeader);
      if (!target) {
        return ctx.fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'INVALID_HANDOFF_GRANT',
            message: 'Invalid or expired borrowed-turn grant.',
          },
        });
      }
      participant = target;
    }

    if (occasion.status === 'chosen') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CHOSEN',
          message: 'The menu is already set.',
          currentStatus: 'chosen',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const live = hosting.liveShortlistOf(occasion);
    const shortlistItem = live.find(
      (item) => item.recipeId.toLowerCase() === recipeId.toLowerCase()
    );
    if (!shortlistItem) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'DISH_NOT_ON_SHORTLIST',
          message: 'Dish is not on the shortlist.',
        },
      });
    }

    const mutationKey = `vote:${occasion.id}:${participant.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingGuestVoteResultDto },
      });
    }

    if (!isBorrowedTurn) {
      if (participant.firstOpenedAt == null) {
        participant.firstOpenedAt = new Date().toISOString();
      }
      if (participant.issuedForDate == null) {
        participant.issuedForDate = occasion.supperDate;
      }
    }

    const participantVotes = (occasion.votes[participant.id] ??= {});
    const prevStatus = hosting.hostingParticipantStatus(occasion, participant);
    participantVotes[shortlistItem.recipeId] = body.vote;
    if (
      live.length > 0 &&
      live.every((item) => participantVotes[item.recipeId] != null) &&
      participant.completedAt == null
    ) {
      participant.completedAt = new Date().toISOString();
    }
    const nextStatus = hosting.hostingParticipantStatus(occasion, participant);
    const scheduleChanged = prevStatus !== nextStatus;
    occasion.version++;
    if (scheduleChanged) {
      ctx.scheduleRevision++;
      hosting.syncHostingScheduleEntry(occasion);
    }

    const resultDto: HostingGuestVoteResultDto = {
      recipeId: shortlistItem.recipeId as any,
      vote: body.vote as any,
      hasCompletedOnce: participant.completedAt != null,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, resultDto);

    await ctx.fulfill(route, { status: 200, json: { data: resultDto } });
    await hosting.emitHostingUpdated(occasion, scheduleChanged);
  });

  // 8. PUT /api/hosting/guest/{token}/dietary-restrictions
  await page.route('**/api/hosting/guest/*/dietary-restrictions', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (
      segments.length !== 6 ||
      segments[3] !== 'guest' ||
      segments[5] !== 'dietary-restrictions'
    ) {
      return route.fallback();
    }
    if (route.request().method() !== 'PUT') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const token = decodeURIComponent(segments[4] ?? '');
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

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    const headers = hosting.hostingRequestHeaders(route);
    const grantHeader = headers['x-hosting-grant'];
    const isBorrowedTurn = grantHeader !== undefined;
    let target = owner;
    if (isBorrowedTurn) {
      const resolvedTarget = hosting.resolveHandoffGrant(occasion, owner, grantHeader);
      if (!resolvedTarget) {
        return ctx.fulfill(route, {
          status: 403,
          json: {
            status: 403,
            code: 'INVALID_HANDOFF_GRANT',
            message: 'Invalid or expired borrowed-turn grant.',
          },
        });
      }
      if (occasion.status !== 'open') {
        return ctx.fulfill(route, {
          status: 409,
          json: {
            status: 409,
            code: 'OCCASION_CHOSEN',
            message: 'The menu is already set.',
            currentStatus: occasion.status,
            occasionId: occasion.id,
            occasionTitle: hosting.hostingDisplayTitle(occasion.title),
          },
        });
      }
      target = resolvedTarget;
    }

    const mutationKey = `guest-dietary:${occasion.id}:${target.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: {
          data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingGuestDietaryResultDto,
        },
      });
    }

    if (isBorrowedTurn && target.dietaryRestrictions != null && target.dietaryRestrictions !== '') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'DIETARY_ALREADY_RECORDED',
          message: 'Dietary restrictions are already recorded for this guest.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    target.dietaryRestrictions = note;
    target.dietaryRestrictionsFrom = null;
    target.dietaryRestrictionsUpdatedAt = note ? new Date().toISOString() : null;
    occasion.version++;

    const resultDto: HostingGuestDietaryResultDto = {
      dietaryRestrictions: target.dietaryRestrictions,
    };
    ctx.hostingMutationOutcomes.set(mutationKey, resultDto);

    await ctx.fulfill(route, { status: 200, json: { data: resultDto } });
    await hosting.emitHostingUpdated(occasion, false);
  });

  // 9. POST /api/hosting/guest/{token}/handoff
  await page.route('**/api/hosting/guest/*/handoff', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'handoff') {
      return route.fallback();
    }
    if (route.request().method() !== 'POST') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const headers = hosting.hostingRequestHeaders(route);
    if (headers['x-hosting-grant'] !== undefined) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'HANDOFF_FORBIDDEN_WITH_GRANT',
          message: 'Handoff cannot be initiated from a borrowed-turn grant.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
    const body = route.request().postDataJSON() as {
      participantId?: unknown;
      mutationId?: unknown;
    } | null;

    if (
      !body ||
      typeof body.participantId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.participantId) ||
      typeof body.mutationId !== 'string' ||
      !hosting.hostingUuidPattern.test(body.mutationId)
    ) {
      return ctx.fulfill(route, {
        status: 400,
        json: {
          status: 400,
          code: 'INVALID_HANDOFF',
          message: 'Valid participantId and mutationId are required.',
        },
      });
    }

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    if (occasion.status !== 'open') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CHOSEN',
          message: 'The menu is already set.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const mutationKey = `handoff:${occasion.id}:${owner.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 200,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
      });
    }

    const target = occasion.participants.find(
      (p) => p.id.toLowerCase() === (body.participantId as string).toLowerCase() && p.active
    );
    if (!target) {
      return ctx.fulfill(route, {
        status: 404,
        json: {
          status: 404,
          code: 'PARTICIPANT_NOT_FOUND',
          message: 'Target guest not found.',
        },
      });
    }
    if (target.kind === 'household') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'HANDOFF_HOUSEHOLD_MEMBER',
          message: 'Cannot pass the phone to a household member.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }
    if (target.id === owner.id) {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'HANDOFF_SELF',
          message: 'You are already voting as this guest.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }
    if (hosting.hostingParticipantStatus(occasion, target) === 'voted') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'TARGET_ALREADY_VOTED',
          message: 'This guest has already voted on all dishes.',
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const grantDto = hosting.issueHandoffGrantForTarget(occasion, owner, target);
    ctx.hostingMutationOutcomes.set(mutationKey, grantDto);
    return ctx.fulfill(route, { status: 200, json: { data: grantDto } });
  });

  // 10. POST /api/hosting/guest/{token}/plus-ones
  await page.route('**/api/hosting/guest/*/plus-ones', async (route) => {
    const segments = hosting.hostingRelSegments(route.request().url());
    if (segments.length !== 6 || segments[3] !== 'guest' || segments[5] !== 'plus-ones') {
      return route.fallback();
    }
    if (route.request().method() !== 'POST') return route.fallback();
    if (!hosting.checkHostingDemoGeneration(route)) return hosting.rejectStaleDemoGeneration(route);

    const headers = hosting.hostingRequestHeaders(route);
    if (headers['x-hosting-grant'] !== undefined) {
      return ctx.fulfill(route, {
        status: 403,
        json: {
          status: 403,
          code: 'PLUS_ONE_FORBIDDEN_WITH_GRANT',
          message: 'Plus-ones cannot be created from a borrowed-turn grant.',
        },
      });
    }

    const token = decodeURIComponent(segments[4] ?? '');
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

    const ownerResolution = hosting.resolveGuestOwnerToken(token);
    if (!ownerResolution.ok) {
      return ctx.fulfill(route, { status: 410, json: ownerResolution.json });
    }
    const { occasion, owner } = ownerResolution;

    if (occasion.status !== 'open') {
      return ctx.fulfill(route, {
        status: 409,
        json: {
          status: 409,
          code: 'OCCASION_CHOSEN',
          message: 'The menu is already set.',
          currentStatus: occasion.status,
          occasionId: occasion.id,
          occasionTitle: hosting.hostingDisplayTitle(occasion.title),
        },
      });
    }

    const mutationKey = `plus-one:${occasion.id}:${owner.id}:${body.mutationId}`;
    if (ctx.hostingMutationOutcomes.has(mutationKey)) {
      return ctx.fulfill(route, {
        status: 201,
        json: { data: ctx.hostingMutationOutcomes.get(mutationKey) as HostingHandoffGrantDto },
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

    const now = Date.now();
    const throttleKey = `${occasion.id}:${owner.id}`;
    const timestamps = (ctx.plusOneCreationTimes.get(throttleKey) ?? []).filter(
      (t) => t > now - PLUS_ONE_THROTTLE_WINDOW_MS
    );
    if (timestamps.length >= PLUS_ONE_THROTTLE_LIMIT) {
      ctx.plusOneCreationTimes.set(throttleKey, timestamps);
      const retryAfter = Math.max(
        1,
        Math.ceil((timestamps[0]! + PLUS_ONE_THROTTLE_WINDOW_MS - now) / 1000)
      );
      return ctx.fulfill(route, {
        status: 429,
        headers: { 'Retry-After': String(retryAfter) },
        json: {
          status: 429,
          code: 'PLUS_ONE_THROTTLED',
          message: 'Slow down — try again in a moment',
        },
      });
    }
    timestamps.push(now);
    ctx.plusOneCreationTimes.set(throttleKey, timestamps);

    const plusOne: MockHostingParticipant = {
      id: hosting.allocateParticipantId(
        ctx.usedParticipantIds.has(MOCK_IDS.HOSTING_PARTICIPANT_PLUS_ONE)
          ? null
          : MOCK_IDS.HOSTING_PARTICIPANT_PLUS_ONE
      ),
      kind: 'guest',
      familyMemberId: null,
      name: rawName,
      included: true,
      addedBy: owner.id,
      active: true,
      tokenVersion: 1,
      firstOpenedAt: null,
      issuedForDate: null,
      completedAt: null,
      dietaryRestrictions: note,
      dietaryRestrictionsFrom: null,
      dietaryRestrictionsUpdatedAt: note ? new Date().toISOString() : null,
    };
    occasion.participants.push(plusOne);
    occasion.version++;
    ctx.scheduleRevision++;
    hosting.syncHostingScheduleEntry(occasion);
    hosting.syncOccasionPortions(occasion);

    const grantDto = hosting.issueHandoffGrantForTarget(occasion, owner, plusOne);
    ctx.hostingMutationOutcomes.set(mutationKey, grantDto);

    await ctx.fulfill(route, { status: 201, json: { data: grantDto } });
    await hosting.emitHostingUpdated(occasion, true);
  });
}
