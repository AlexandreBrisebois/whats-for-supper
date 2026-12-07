import { describe, expect, it } from 'vitest';
import type { Page } from '@playwright/test';
import { MOCK_IDS, setupCommonRoutes } from '../../e2e/mock-api';
import { createHostingHarness } from './mock-api-hosting-harness';

describe('hosting occasion Slice 3 mock routes', () => {
  it('supports household GET/POST votes, scoped link sync, idempotency, chosenRecipeId, choose, and put/dish promotion', async () => {
    const { page, evaluate, call } = createHostingHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: "Grandma's Birthday",
      guests: [{ name: 'Grandma' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    expect(created.json.data.chosenRecipeId).toBeNull();
    const occasionId = created.json.data.id;
    const alex = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_ALEX
    );
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');

    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440301',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440302',
    });

    // Exclude Jordan -> GET votes returns 404 for excluded member & external guest
    await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: false,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440303',
    });
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/${occasionId}/votes?participantId=${jordan.id}`
        )
      ).status
    ).toBe(404);
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/${occasionId}/votes?participantId=${grandma.id}`
        )
      ).status
    ).toBe(404);

    // Included member Alex votes in-app -> emits hosting_updated + week_updated and syncs scoped link
    evaluate.mockClear();
    const vote1 = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      vote: 'like',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440304',
    });
    expect(vote1.status).toBe(200);
    expect(vote1.json.data.myVotes).toEqual({ [MOCK_IDS.RECIPE_LASAGNA]: 'like' });
    const sseNames = evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated');
    expect(sseNames).toContain('hosting_updated');
    expect(sseNames).toContain('week_updated');

    // Replay same mutationId does not error or duplicate
    evaluate.mockClear();
    const vote1Replay = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      vote: 'pass',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440304',
    });
    expect(vote1Replay.status).toBe(200);
    expect(vote1Replay.json.data.myVotes[MOCK_IDS.RECIPE_LASAGNA]).toBe('like');
    expect(evaluate).not.toHaveBeenCalled();

    // Complete Alex's votes -> At the table status is 'voted' and HostingPlanDto.votedCount === 1
    const vote2 = await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
      participantId: alex.id,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      vote: 'pass',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440305',
    });
    expect(vote2.status).toBe(200);
    expect(vote2.json.data.participants.find((p: any) => p.id === alex.id).status).toBe('voted');

    const alexVotesRead = await call(
      'GET',
      `http://localhost/api/hosting/${occasionId}/votes?participantId=${alex.id}`
    );
    expect(alexVotesRead.status).toBe(200);
    expect(alexVotesRead.json.data).toEqual({
      participantId: alex.id,
      displayName: 'Alex',
      votes: {
        [MOCK_IDS.RECIPE_LASAGNA]: 'like',
        [MOCK_IDS.RECIPE_CHICKEN]: 'pass',
      },
    });

    const alexLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${alex.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440306' }
    );
    const alexGuestView = await call(
      'GET',
      `http://localhost/api/hosting/guest/${alexLink.json.data.token}`,
      undefined,
      {}
    );
    expect(alexGuestView.json.data.me.hasVoted).toBe(true);
    expect(alexGuestView.json.data.dishes.map((d: any) => [d.recipeId, d.myVote])).toEqual([
      [MOCK_IDS.RECIPE_LASAGNA, 'like'],
      [MOCK_IDS.RECIPE_CHICKEN, 'pass'],
    ]);

    const scheduleOpen = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satOpen = scheduleOpen.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satOpen.plan).toMatchObject({
      kind: 'hosting',
      status: 'open',
      votedCount: 1,
      voterCount: 2,
      dishes: null,
    });

    // PUT /dish before Chosen -> 409
    expect(
      (
        await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440307',
        })
      ).status
    ).toBe(409);

    // Choose with mismatched expectedStatus -> 409 with currentStatus
    const mismatchChoose = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'chosen',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440308',
    });
    expect(mismatchChoose.status).toBe(409);
    expect(mismatchChoose.json.currentStatus).toBe('open');

    // Choose winner -> sets Chosen, chosenRecipeId, HostingPlanDto.dishes, emits hosting_updated + week_updated
    evaluate.mockClear();
    const chosen = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440309',
    });
    expect(chosen.status).toBe(200);
    expect(chosen.json.data.status).toBe('chosen');
    expect(chosen.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    // Replay same choose mutationId returns 200 idempotently even though status is now chosen
    const chosenReplay = await call('POST', `http://localhost/api/hosting/${occasionId}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440309',
    });
    expect(chosenReplay.status).toBe(200);

    // Subsequent household vote when Chosen -> 409
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/votes`, {
          participantId: alex.id,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          vote: 'pass',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440310',
        })
      ).status
    ).toBe(409);

    // Add two sides to Chosen hosting day
    const scheduleChosen = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satChosen = scheduleChosen.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satChosen.plan.dishes).toHaveLength(1);
    const occurrenceId = satChosen.occurrenceId;

    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId }
    );
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { occurrenceId }
    );

    // Promote existing side (CHICKEN) via PUT /api/hosting/{id}/dish -> deduplicates and keeps other side
    evaluate.mockClear();
    const promotedDish = await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440311',
    });
    expect(promotedDish.status).toBe(200);
    expect(promotedDish.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_CHICKEN);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const scheduleAfterPromote = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satAfterPromote = scheduleAfterPromote.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    );
    expect(satAfterPromote.plan.kind).toBe('hosting');
    expect(satAfterPromote.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CHICKEN,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    // Replace headline with a new recipe (SPAGHETTI) -> keeps LASAGNA and CARBONARA sides
    const replacedDish = await call('PUT', `http://localhost/api/hosting/${occasionId}/dish`, {
      recipeId: MOCK_IDS.RECIPE_SPAGHETTI,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440312',
    });
    expect(replacedDish.status).toBe(200);
    expect(replacedDish.json.data.chosenRecipeId).toBe(MOCK_IDS.RECIPE_SPAGHETTI);
    const scheduleAfterReplace = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satAfterReplace = scheduleAfterReplace.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    );
    expect(satAfterReplace.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_SPAGHETTI,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    // Guest Menu Reveal includes the headline dish and all accompanying dishes in order
    const menuReveal = await call(
      'GET',
      `http://localhost/api/hosting/guest/${alexLink.json.data.token}`,
      undefined,
      {}
    );
    expect(menuReveal.json.data.state).toBe('menuReveal');
    expect(menuReveal.json.data.menu?.recipeId).toBe(MOCK_IDS.RECIPE_SPAGHETTI);
    expect(menuReveal.json.data.menu?.dishes.map((d: any) => d.recipeId)).toEqual([
      MOCK_IDS.RECIPE_SPAGHETTI,
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CARBONARA,
    ]);
    expect(menuReveal.json.data.dishes).toEqual([]);
  });

  it('enforces Chosen hosting dish endpoint guards (no main auto-promotion, no headline delete/promote, Open 409)', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Open hosting entry refuses dish endpoints with 409
    const openOccasion = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440030',
      supperDate: '2026-05-08',
      status: 'open',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const openSched = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const openDay = openSched.json.data.days.find((d: any) => d.date === '2026-05-08');
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/schedule/day/2026-05-08/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
          {
            occurrenceId: openDay.occurrenceId,
          }
        )
      ).status
    ).toBe(409);

    // Patch CARBONARA as a 'Sides' recipe and choose it as Chosen headline
    await call('PATCH', `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`, {
      mealTypes: ['Sides'],
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440031',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Sides Headline Supper',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const chosenSched = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const chosenDay = chosenSched.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(chosenDay.plan.dishes[0].role).toBe('side');

    // Adding a 'main' recipe (LASAGNA) does NOT auto-promote over the non-main Chosen headline
    const addedSide = await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { occurrenceId: chosenDay.occurrenceId }
    );
    expect(addedSide.status).toBe(200);
    expect(addedSide.json.data.plan.kind).toBe('hosting');
    expect(addedSide.json.data.plan.status).toBe('chosen');
    expect(addedSide.json.data.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CARBONARA,
      MOCK_IDS.RECIPE_LASAGNA,
    ]);

    // PUT with headline: true is refused (409)
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}`,
          { occurrenceId: chosenDay.occurrenceId, headline: true }
        )
      ).status
    ).toBe(409);

    // DELETE on headline is refused (409)
    expect(
      (
        await call(
          'DELETE',
          `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CARBONARA}?occurrenceId=${chosenDay.occurrenceId}`
        )
      ).status
    ).toBe(409);

    // DELETE on non-headline side succeeds and keeps kind: 'hosting'
    const removedSide = await call(
      'DELETE',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_LASAGNA}?occurrenceId=${chosenDay.occurrenceId}`
    );
    expect(removedSide.status).toBe(200);
    expect(removedSide.json.data.plan.kind).toBe('hosting');
    expect(removedSide.json.data.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_CARBONARA,
    ]);

    expect(openOccasion.id).toBe('aa0e8400-e29b-41d4-a716-446655440030');
  });

  it('cancels Open and Chosen (keep vs clear), resets portions override, retains tokens as cancelled, and validates expectedStatus', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // 1. Open cancel
    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440040',
      supperDate: '2026-05-08',
      status: 'open',
      title: 'Open Cancel',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const openGrandma = openOcc.participants.find((p) => p.name === 'Grandma')!;

    // Mismatched expectedStatus -> 409
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${openOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440401',
        })
      ).status
    ).toBe(409);

    evaluate.mockClear();
    const cancelledOpen = await call('POST', `http://localhost/api/hosting/${openOcc.id}/cancel`, {
      expectedStatus: 'open',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440402',
    });
    expect(cancelledOpen.status).toBe(200);
    expect(cancelledOpen.json.data.status).toBe('cancelled');
    expect(cancelledOpen.json.data.chosenRecipeId).toBeNull();
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const openSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    expect(openSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-08').plan).toEqual({
      kind: 'empty',
    });
    const openServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      openServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-08')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });

    // Token retained -> guest read returns expired/cancelled (not notActive)
    const guestCancelled = await call(
      'GET',
      `http://localhost/api/hosting/guest/t_mock_${openGrandma.id}`,
      undefined,
      {}
    );
    expect(guestCancelled.json.data.state).toBe('expired');
    expect(guestCancelled.json.data.expiredReason).toBe('cancelled');

    // 2. Chosen cancel with keep
    const keepOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440041',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Keep Dish Party',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const keepSchedBefore = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const keepOccId = keepSchedBefore.json.data.days.find(
      (d: any) => d.date === '2026-05-09'
    ).occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId: keepOccId }
    );

    // Missing dishDisposition on Chosen -> 400
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${keepOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440403',
        })
      ).status
    ).toBe(400);

    const cancelledKeep = await call('POST', `http://localhost/api/hosting/${keepOcc.id}/cancel`, {
      expectedStatus: 'chosen',
      dishDisposition: 'keep',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440404',
    });
    expect(cancelledKeep.status).toBe(200);
    expect(cancelledKeep.json.data.status).toBe('cancelled');
    expect(cancelledKeep.json.data.chosenRecipeId).toBeNull();

    const keepSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satKeep = keepSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-09');
    expect(satKeep.plan.kind).toBe('meal');
    expect(satKeep.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
    const keepServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      keepServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-09')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });

    // 3. Chosen cancel with clear
    const clearOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440042',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Clear Day Party',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
      ],
    });
    const cancelledClear = await call(
      'POST',
      `http://localhost/api/hosting/${clearOcc.id}/cancel`,
      {
        expectedStatus: 'chosen',
        dishDisposition: 'clear',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440405',
      }
    );
    expect(cancelledClear.status).toBe(200);
    // Replay returns 200 idempotently
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${clearOcc.id}/cancel`, {
          expectedStatus: 'chosen',
          dishDisposition: 'clear',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440405',
        })
      ).status
    ).toBe(200);
    const clearSchedAfter = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    expect(clearSchedAfter.json.data.days.find((d: any) => d.date === '2026-05-10').plan).toEqual({
      kind: 'empty',
    });
    const clearServingsAfter = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      clearServingsAfter.json.data.days.find((d: any) => d.date === '2026-05-10')
    ).toMatchObject({ overrideServings: null, editable: true, servings: 2 });
  });

  it('enforces guest expiry precedence and write rules across Chosen, supperPassed, cancelled, and notActive', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const pastOpen = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440050',
      supperDate: '2026-05-01',
      status: 'open',
      title: 'Past Open',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [{ name: 'Past Guest', kind: 'guest' }],
    });
    const pastGuest = pastOpen.participants[0]!;

    const pastCancelled = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440051',
      supperDate: '2026-05-02',
      status: 'cancelled',
      title: 'Past Cancelled',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      issueLinks: true,
      participants: [
        { name: 'Active Cancelled', kind: 'guest' },
        { name: 'Removed Cancelled', kind: 'guest', active: false },
      ],
    });
    const activeCancelled = pastCancelled.participants[0]!;

    const futureChosen = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440052',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Chosen Supper',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [{ name: 'Chosen Guest', kind: 'guest' }],
    });
    const chosenGuest = futureChosen.participants[0]!;

    // Read precedence
    expect(
      (await call('GET', 'http://localhost/api/hosting/guest/t_mock_missing', undefined, {})).json
        .data.expiredReason
    ).toBe('notActive');
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${activeCancelled.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('cancelled');
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${pastGuest.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('supperPassed');

    // Writes: PUT /votes in Chosen -> 409; in supperPassed / cancelled / notActive -> 410
    expect(
      (
        await call(
          'PUT',
          `http://localhost/api/hosting/guest/t_mock_${chosenGuest.id}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
          { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440501' },
          {}
        )
      ).status
    ).toBe(409);
    for (const tok of [
      `t_mock_${pastGuest.id}`,
      `t_mock_${activeCancelled.id}`,
      't_mock_missing',
    ]) {
      expect(
        (
          await call(
            'PUT',
            `http://localhost/api/hosting/guest/${tok}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
            { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440502' },
            {}
          )
        ).status
      ).toBe(410);
      expect(
        (
          await call(
            'PUT',
            `http://localhost/api/hosting/guest/${tok}/dietary-restrictions`,
            { dietaryRestrictions: 'no nuts', mutationId: 'cc0e8400-e29b-41d4-a716-446655440503' },
            {}
          )
        ).status
      ).toBe(410);
    }

    // PUT /dietary-restrictions succeeds in Chosen
    const chosenDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_${chosenGuest.id}/dietary-restrictions`,
      { dietaryRestrictions: 'no soy', mutationId: 'cc0e8400-e29b-41d4-a716-446655440504' },
      {}
    );
    expect(chosenDietary.status).toBe(200);
    expect(chosenDietary.json.data.dietaryRestrictions).toBe('no soy');
  });

  it('heals Open shortlist on recipe deletion, blocks Chosen headline/side deletion with exact messages, and updates hosting on family member deletion even with explicit portions', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Seed Chosen occasion on Sat, May 9 and Open occasion on Fri, May 8
    const chosenOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440060',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: "Grandma's Birthday",
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Jordan', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_JORDAN },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const sched0 = await call('GET', 'http://localhost/api/schedule?weekOffset=0');
    const satOccId = sched0.json.data.days.find((d: any) => d.date === '2026-05-09').occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { occurrenceId: satOccId }
    );

    // Headline deletion refused with 409 and exact headline message
    const delHeadline = await call(
      'DELETE',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_LASAGNA}`
    );
    expect(delHeadline.status).toBe(409);
    expect(delHeadline.json).toMatchObject({
      errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
      occasionId: chosenOcc.id,
      occasionTitle: "Grandma's Birthday",
      occasionRole: 'headline',
      message: "Used for Grandma's Birthday on Sat, May 9 — change the dish first.",
    });

    // Side deletion refused with 409 and exact side message
    const delSide = await call('DELETE', `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}`);
    expect(delSide.status).toBe(409);
    expect(delSide.json).toMatchObject({
      errorCode: 'RECIPE_ASSIGNED_TO_PLANNER',
      occasionId: chosenOcc.id,
      occasionTitle: "Grandma's Birthday",
      occasionRole: 'side',
      message: "Used for Grandma's Birthday on Sat, May 9 — remove it in Planner first.",
    });

    // Open shortlist recipe deletion succeeds and heals shortlist/tally/votes without vacuous Voted
    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440061',
      supperDate: '2026-05-08',
      status: 'open',
      title: 'Friday Tasting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      issueLinks: true,
      participants: [
        {
          name: 'Alex',
          kind: 'household',
          familyMemberId: MOCK_IDS.MEMBER_ALEX,
          votes: { [MOCK_IDS.RECIPE_CARBONARA]: 'like' },
        },
      ],
    });
    const beforeDel = await call('GET', `http://localhost/api/hosting/${openOcc.id}`);
    expect(beforeDel.json.data.participants[0].status).toBe('voted');

    evaluate.mockClear();
    const delShortlist = await call(
      'DELETE',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CARBONARA}`
    );
    expect(delShortlist.status).toBe(200);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const afterDel = await call('GET', `http://localhost/api/hosting/${openOcc.id}`);
    expect(afterDel.json.data.shortlist).toEqual([]);
    expect(afterDel.json.data.tally).toEqual([]);
    expect(afterDel.json.data.myVotes).toEqual({});
    // 0 live dishes never vacuously marks participant as 'voted'
    expect(afterDel.json.data.participants[0].status).toBe('notYet');

    // Set explicit usual portions, then delete Jordan -> upcoming hosting updates headcount, portions, schedule, and emits hosting_updated + week_updated
    const servingsState = await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0');
    await call('PUT', 'http://localhost/api/schedule/servings', {
      referenceWeekStartDate: '2026-05-04',
      weekOffset: 0,
      expectedVersion: servingsState.json.data.version,
      defaultServings: 4,
      days: [],
    });

    const jordanParticipant = chosenOcc.participants.find(
      (p) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    )!;
    evaluate.mockClear();
    const delJordan = await call('DELETE', `http://localhost/api/family/${MOCK_IDS.MEMBER_JORDAN}`);
    expect(delJordan.status).toBe(204);
    expect(evaluate.mock.calls.map(([, arg]) => (arg as any)?.type ?? 'week_updated')).toEqual(
      expect.arrayContaining(['hosting_updated', 'week_updated'])
    );

    const chosenAfterMemberDel = await call('GET', `http://localhost/api/hosting/${chosenOcc.id}`);
    expect(chosenAfterMemberDel.json.data.headcount).toBe(2);
    expect(chosenAfterMemberDel.json.data.portions).toBe(2);
    expect(
      chosenAfterMemberDel.json.data.participants.some(
        (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
      )
    ).toBe(false);

    const servingsAfterMemberDel = await call(
      'GET',
      'http://localhost/api/schedule/servings?weekOffset=0'
    );
    expect(
      servingsAfterMemberDel.json.data.days.find((d: any) => d.date === '2026-05-09')
    ).toMatchObject({ servings: 2, overrideServings: 2, editable: false });

    // Deleted member's scoped token is now notActive
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/t_mock_${jordanParticipant.id}`,
          undefined,
          {}
        )
      ).json.data.expiredReason
    ).toBe('notActive');
  });
});
