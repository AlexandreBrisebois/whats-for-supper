import { describe, expect, it } from 'vitest';
import type { Page } from '@playwright/test';
import { MOCK_IDS, setupCommonRoutes } from '../../e2e/mock-api';
import { createHostingHarness } from './mock-api-hosting-harness';

describe('hosting occasion Slice 1 mock routes', () => {
  const createHarness = createHostingHarness;

  it('returns setup defaults and rejects unauthorized or guest-token household calls', async () => {
    const authed = createHarness();
    await setupCommonRoutes(authed.page as unknown as Page);

    const defaults = await authed.call('GET', 'http://localhost/api/hosting/setup-defaults');
    expect(defaults.status).toBe(200);
    expect(defaults.json.data.members).toEqual([
      {
        familyMemberId: MOCK_IDS.MEMBER_ALEX,
        displayName: 'Alex',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
      {
        familyMemberId: MOCK_IDS.MEMBER_JORDAN,
        displayName: 'Jordan',
        dietaryRestrictions: null,
        dietaryRestrictionsFrom: null,
      },
    ]);

    const guestBearer = await authed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      { authorization: 'Bearer t_mock_guest_token' }
    );
    expect(guestBearer.status).toBe(401);

    const guestSecret = await authed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      { 'x-hearth-secret': 't_mock_guest_token' }
    );
    expect(guestSecret.status).toBe(401);

    const unauthed = createHarness({ withAuthCookie: false });
    await setupCommonRoutes(unauthed.page as unknown as Page);
    const missingAuth = await unauthed.call(
      'GET',
      'http://localhost/api/hosting/setup-defaults',
      undefined,
      {}
    );
    expect(missingAuth.status).toBe(401);
  });

  it('creates hosting occasions, enforces validation/conflicts/idempotency, and surfaces HostingPlanDto in bootstrap & schedule', async () => {
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    // Rejects >80 scalar title
    const tooLong = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'A'.repeat(81),
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(tooLong.status).toBe(400);

    // Rejects past date
    const past = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-03',
      title: 'Too late',
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(past.status).toBe(400);

    // Blank title falls back to "We're hosting"
    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: '   ',
      guests: [{ name: 'Grandma', dietaryRestrictions: null }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    expect(created.json.data.title).toBe("We're hosting");
    expect(created.json.data.status).toBe('open');
    expect(created.json.data.canShare).toBe(false);
    expect(created.json.data.headcount).toBe(3);
    expect(created.json.data.participants).toHaveLength(3);

    // Replay with same mutationId returns same occasion without 409
    const replayed = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: '   ',
      guests: [{ name: 'Grandma', dietaryRestrictions: null }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(replayed.status).toBe(201);
    expect(replayed.json.data.id).toBe(created.json.data.id);

    // Second occasion on same date returns 409
    const dupDate = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Conflict',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440002',
    });
    expect(dupDate.status).toBe(409);

    // Occupied recipe date returns 409
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 1,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });
    const occupiedDate = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-05',
      title: 'Occupied',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440003',
    });
    expect(occupiedDate.status).toBe(409);

    // Surface HostingPlanDto on GET /api/schedule and GET /api/bootstrap
    const schedule = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(schedule.days[5].plan).toMatchObject({
      kind: 'hosting',
      occasionId: created.json.data.id,
      title: "We're hosting",
      status: 'open',
      canShare: false,
      votedCount: 0,
      voterCount: 3,
      headcount: 3,
    });

    const bootstrap = (await call('GET', 'http://localhost/api/bootstrap')).json.data;
    expect(bootstrap.currentWeek.days[5].plan).toMatchObject({
      kind: 'hosting',
      occasionId: created.json.data.id,
      status: 'open',
    });
  });

  it('supports candidates, deterministic links, anonymous scrubbed guest reads, and idempotent voting', async () => {
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: "Grandma's Birthday",
      excludedFamilyMemberIds: [MOCK_IDS.MEMBER_JORDAN],
      guests: [{ name: 'Grandma' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    expect(grandma).toBeDefined();
    expect(jordan.included).toBe(false);

    // GET /api/hosting/{id} and 404
    const fetched = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    expect(fetched.status).toBe(200);
    expect(fetched.json.data.title).toBe("Grandma's Birthday");
    const missing = await call(
      'GET',
      'http://localhost/api/hosting/aa0e8400-e29b-41d4-a716-446655449999'
    );
    expect(missing.status).toBe(404);

    // Add 1st dish -> canShare false; re-add keeps 1 copy; add 2nd dish -> canShare true
    const cand1 = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440010',
    });
    expect(cand1.status).toBe(200);
    expect(cand1.json.data.canShare).toBe(false);
    expect(cand1.json.data.shortlist).toHaveLength(1);

    const readd = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440011',
    });
    expect(readd.status).toBe(200);
    expect(readd.json.data.shortlist).toHaveLength(1);

    const cand2 = await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440012',
    });
    expect(cand2.status).toBe(200);
    expect(cand2.json.data.canShare).toBe(true);
    expect(cand2.json.data.shortlist).toHaveLength(2);

    const schedAfterCands = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterCands.days[5].plan.canShare).toBe(true);

    // Excluded household member cannot receive link (404)
    const jordanLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${jordan.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440013' }
    );
    expect(jordanLink.status).toBe(404);

    // Issue deterministic link for Grandma
    const link1 = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440014' }
    );
    const link2 = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440015' }
    );
    expect(link1.status).toBe(200);
    expect(link1.json.data.token).toBe(link2.json.data.token);
    expect(link1.json.data.token).not.toContain('.');
    expect(link1.json.data.path).toBe(`/hosting/${link1.json.data.token}`);

    // Guest token rejected on household endpoints
    const guestOnHousehold = await call(
      'GET',
      `http://localhost/api/hosting/${occasionId}`,
      undefined,
      { authorization: `Bearer ${link1.json.data.token}` }
    );
    expect(guestOnHousehold.status).toBe(401);

    // Unknown token -> 200 expired / notActive
    const unknownGuest = await call(
      'GET',
      'http://localhost/api/hosting/guest/t_mock_unknown',
      undefined,
      {}
    );
    expect(unknownGuest.status).toBe(200);
    expect(unknownGuest.json.data.state).toBe('expired');
    expect(unknownGuest.json.data.expiredReason).toBe('notActive');

    // Anonymous guest read (no household headers/cookies)
    const anonHarness = createHarness({ withAuthCookie: false });
    // Reuse same routes via original page routes? Use empty headers on `call` directly (guest route doesn't read cookies)
    const guestRead = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link1.json.data.token}`,
      undefined,
      {}
    );
    expect(guestRead.status).toBe(200);
    expect(guestRead.json.data.state).toBe('voting');
    expect(guestRead.json.data.me.hasVoted).toBe(false);
    expect(guestRead.json.data.dishes).toHaveLength(2);
    for (const dish of guestRead.json.data.dishes) {
      expect(Object.keys(dish).sort()).toEqual([
        'description',
        'heroUrl',
        'ingredientLines',
        'myVote',
        'recipeId',
        'title',
      ]);
      expect(dish.totalTimeDisplay).toBeUndefined();
      expect(dish.voteCount).toBeUndefined();
      expect(dish.notes).toBeUndefined();
      expect(dish.rating).toBeUndefined();
      expect(dish.instructions).toBeUndefined();
    }

    // Opening link transitioned Grandma from notYet -> opened in overview
    const afterOpen = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    const grandmaAfterOpen = afterOpen.json.data.participants.find((p: any) => p.id === grandma.id);
    expect(grandmaAfterOpen.status).toBe('opened');

    // Vote on unknown dish -> 404; inactive token -> 410
    const badDish = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440016' },
      {}
    );
    expect(badDish.status).toBe(404);

    const badTokenVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_unknown/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440017' },
      {}
    );
    expect(badTokenVote.status).toBe(410);

    // Vote 1st dish -> hasVoted true, hasCompletedOnce false, status still opened
    const vote1 = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440018' },
      {}
    );
    expect(vote1.status).toBe(200);
    expect(vote1.json.data.hasCompletedOnce).toBe(false);

    // Idempotent replay + overwrite vote on same dish (no double counting)
    const vote1Replay = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440018' },
      {}
    );
    expect(vote1Replay.status).toBe(200);

    const vote1Change = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440019' },
      {}
    );
    expect(vote1Change.status).toBe(200);
    expect(vote1Change.json.data.vote).toBe('pass');

    const guestMid = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link1.json.data.token}`,
      undefined,
      {}
    );
    expect(guestMid.json.data.me.hasVoted).toBe(true);
    expect(guestMid.json.data.dishes[0].myVote).toBe('pass');

    // Vote 2nd dish -> status becomes 'voted' and schedule votedCount becomes 1
    const vote2 = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link1.json.data.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440020' },
      {}
    );
    expect(vote2.status).toBe(200);
    expect(vote2.json.data.hasCompletedOnce).toBe(true);

    const afterVoted = await call('GET', `http://localhost/api/hosting/${occasionId}`);
    expect(afterVoted.json.data.participants.find((p: any) => p.id === grandma.id).status).toBe(
      'voted'
    );
    expect(
      afterVoted.json.data.shortlist.find((d: any) => d.recipeId === MOCK_IDS.RECIPE_LASAGNA)
        .voteCount
    ).toBe(1);

    const schedAfterVote = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterVote.days[5].plan.votedCount).toBe(1);
    expect(schedAfterVote.days[5].plan.voterCount).toBe(2);
    void anonHarness;
  });

  it('enforces X-Demo-Generation on hosting mutations and returns it on guest GET in demoMode', async () => {
    let gen = '11111111-1111-4111-8111-111111111111';
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page, undefined, {
      demoMode: true,
      demoGeneration: () => gen,
    });

    const staleCreate = await call(
      'POST',
      'http://localhost/api/hosting',
      {
        supperDate: '2026-05-09',
        title: 'Demo Supper',
        guests: [{ name: 'Grandma' }],
        mutationId: MOCK_IDS.HOSTING_MUTATION_01,
      },
      { 'x-demo-generation': 'stale-gen' }
    );
    expect(staleCreate.status).toBe(412);

    const created = await call(
      'POST',
      'http://localhost/api/hosting',
      {
        supperDate: '2026-05-09',
        title: 'Demo Supper',
        guests: [{ name: 'Grandma' }],
        mutationId: MOCK_IDS.HOSTING_MUTATION_01,
      },
      { 'x-demo-generation': gen }
    );
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');

    await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/candidates`,
      {
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440030',
      },
      { 'x-demo-generation': gen }
    );
    const link = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440031' },
      { 'x-demo-generation': gen }
    );

    const guestGet = await call(
      'GET',
      `http://localhost/api/hosting/guest/${link.json.data.token}`,
      undefined,
      {}
    );
    expect(guestGet.status).toBe(200);
    expect(guestGet.headers['X-Demo-Generation']).toBe(gen);

    gen = '22222222-2222-4222-8222-222222222222';
    const staleVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${link.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440032' },
      { 'x-demo-generation': '11111111-1111-4111-8111-111111111111' }
    );
    expect(staleVote.status).toBe(412);
  });

  it('supports PATCH title/member toggles, participant add/remove, candidate removal, and dietary restrictions with SSE & portions sync', async () => {
    const { page, call, evaluate } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Saturday Supper',
      guests: [{ name: 'Grandma', dietaryRestrictions: 'no peanuts' }],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    expect(created.status).toBe(201);
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    expect(created.json.data.headcount).toBe(3);
    expect(created.json.data.portions).toBe(3);

    // SupperServings marks hosting date read-only with headcount and rejects PUT edits
    const servingsInitial = (
      await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')
    ).json.data;
    const hostingDayServing = servingsInitial.days.find((d: any) => d.date === '2026-05-09');
    expect(hostingDayServing).toMatchObject({
      date: '2026-05-09',
      servings: 3,
      overrideServings: 3,
      editable: false,
    });
    const rejectedServingPut = await call('PUT', 'http://localhost/api/schedule/servings', {
      referenceWeekStartDate: servingsInitial.referenceWeekStartDate,
      weekOffset: 0,
      expectedVersion: servingsInitial.version,
      days: [{ date: '2026-05-09', servings: 8 }],
    });
    expect(rejectedServingPut.status).toBe(400);

    // PATCH validation: single-intent & length
    expect(
      (
        await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
          title: 'Both',
          toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
          included: false,
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440040',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
          title: 'A'.repeat(81),
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440041',
        })
      ).status
    ).toBe(400);

    // PATCH title + idempotent replay
    evaluate.mockClear();
    const patchedTitle = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      title: '  Updated Supper  ',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440042',
    });
    expect(patchedTitle.status).toBe(200);
    expect(patchedTitle.json.data.title).toBe('Updated Supper');
    const titleReplay = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      title: '  Updated Supper  ',
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440042',
    });
    expect(titleReplay.status).toBe(200);
    expect(
      evaluate.mock.calls.some(
        ([, payload]) => payload?.type === 'hosting_updated' && payload.revision != null
      )
    ).toBe(true);

    // Issue Jordan's link, toggle Jordan out -> link becomes notActive; toggle back in -> active again
    const jordan = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_JORDAN
    );
    const jordanLink = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants/${jordan.id}/link`,
      { mutationId: 'cc0e8400-e29b-41d4-a716-446655440043' }
    );
    expect(jordanLink.status).toBe(200);

    const toggledOut = await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: false,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440044',
    });
    expect(toggledOut.status).toBe(200);
    expect(toggledOut.json.data.headcount).toBe(2);
    expect(toggledOut.json.data.portions).toBe(2);

    const jordanReadOut = await call(
      'GET',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}`,
      undefined,
      {}
    );
    expect(jordanReadOut.json.data.state).toBe('expired');
    expect(jordanReadOut.json.data.expiredReason).toBe('notActive');

    const jordanWriteOut = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440045' },
      {}
    );
    expect(jordanWriteOut.status).toBe(410);

    // SupperServings reflects updated headcount=2
    const servingsAfterToggle = (
      await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')
    ).json.data;
    expect(servingsAfterToggle.days.find((d: any) => d.date === '2026-05-09').servings).toBe(2);

    await call('PATCH', `http://localhost/api/hosting/${occasionId}`, {
      toggleFamilyMemberId: MOCK_IDS.MEMBER_JORDAN,
      included: true,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440046',
    });
    const jordanReadBack = await call(
      'GET',
      `http://localhost/api/hosting/guest/${jordanLink.json.data.token}`,
      undefined,
      {}
    );
    expect(jordanReadBack.json.data.state).toBe('voting');

    // POST /participants: invalid name (400), duplicate case-insensitive (409), dietary >200 (400), valid (200)
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: '   ',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440047',
        })
      ).status
    ).toBe(400);
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: 'grandma',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440048',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', `http://localhost/api/hosting/${occasionId}/participants`, {
          name: 'Grandpa',
          dietaryRestrictions: 'x'.repeat(201),
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440049',
        })
      ).status
    ).toBe(400);

    const addedGrandpa = await call(
      'POST',
      `http://localhost/api/hosting/${occasionId}/participants`,
      {
        name: 'Grandpa',
        dietaryRestrictions: 'no shellfish',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440050',
      }
    );
    expect(addedGrandpa.status).toBe(200);
    expect(addedGrandpa.json.data.headcount).toBe(4);
    const grandpa = addedGrandpa.json.data.participants.find(
      (p: any) => p.displayName === 'Grandpa'
    );
    expect(grandpa.dietaryRestrictions).toBe('no shellfish');

    // Add 2 dishes, Grandma & Grandpa vote, then remove 1 candidate -> clears only that dish's votes & drops canShare
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440051',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440052',
    });
    const grandmaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440053',
        }
      )
    ).json.data;
    const grandpaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440054',
        }
      )
    ).json.data;

    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440055' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440056' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440057' },
      {}
    );

    const removedCandidate = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/candidates/${MOCK_IDS.RECIPE_CHICKEN}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440058',
      }
    );
    expect(removedCandidate.status).toBe(200);
    expect(removedCandidate.json.data.canShare).toBe(false);
    expect(removedCandidate.json.data.shortlist).toHaveLength(1);
    expect(removedCandidate.json.data.tally[0].likes).toBe(2);

    // Host updates dietary restrictions -> emits hosting_updated with revision: null
    evaluate.mockClear();
    const dietaryInvalid = await call(
      'PUT',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/dietary-restrictions`,
      { dietaryRestrictions: 'z'.repeat(201), mutationId: 'cc0e8400-e29b-41d4-a716-446655440059' }
    );
    expect(dietaryInvalid.status).toBe(400);

    const dietarySaved = await call(
      'PUT',
      `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/dietary-restrictions`,
      {
        dietaryRestrictions: 'no peanuts, no sesame',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440060',
      }
    );
    expect(dietarySaved.status).toBe(200);
    expect(
      dietarySaved.json.data.participants.find((p: any) => p.id === grandma.id).dietaryRestrictions
    ).toBe('no peanuts, no sesame');
    const dietaryEvents = evaluate.mock.calls.map(([, payload]) => payload);
    expect(dietaryEvents).toEqual([
      expect.objectContaining({
        type: 'hosting_updated',
        occasionId,
        revision: null,
      }),
    ]);

    // DELETE guest revokes token, drops votes & dietary restrictions, updates headcount/portions
    const deletedGrandpa = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440061',
      }
    );
    expect(deletedGrandpa.status).toBe(200);
    expect(deletedGrandpa.json.data.headcount).toBe(3);
    expect(deletedGrandpa.json.data.tally[0].likes).toBe(1);
    expect(deletedGrandpa.json.data.participants.some((p: any) => p.id === grandpa.id)).toBe(false);

    // Replay DELETE with same X-Mutation-Id returns 200
    const deletedGrandpaReplay = await call(
      'DELETE',
      `http://localhost/api/hosting/${occasionId}/participants/${grandpa.id}`,
      undefined,
      {
        'x-family-member-id': MOCK_IDS.MEMBER_ALEX,
        'x-mutation-id': 'cc0e8400-e29b-41d4-a716-446655440061',
      }
    );
    expect(deletedGrandpaReplay.status).toBe(200);

    // Revoked guest link -> expired/notActive on GET and 410 on write
    const revokedRead = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandpaLink.token}`,
      undefined,
      {}
    );
    expect(revokedRead.json.data.state).toBe('expired');
    expect(revokedRead.json.data.expiredReason).toBe('notActive');

    const revokedWrite = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandpaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'anything', mutationId: 'cc0e8400-e29b-41d4-a716-446655440062' },
      {}
    );
    expect(revokedWrite.status).toBe(410);
  });

  it('handles guest dietary restrictions, X-Hosting-Grant handoff, plus-one throttling (429), newDishIds, and no dietary leaks', async () => {
    const { page, call, evaluate } = createHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const created = await call('POST', 'http://localhost/api/hosting', {
      supperDate: '2026-05-09',
      title: 'Family Feast',
      guests: [
        { name: 'Grandma', dietaryRestrictions: 'no dairy' },
        { name: 'Grandpa', dietaryRestrictions: null },
        { name: 'Uncle Sam', dietaryRestrictions: 'celiac' },
      ],
      mutationId: MOCK_IDS.HOSTING_MUTATION_01,
    });
    const occasionId = created.json.data.id;
    const grandma = created.json.data.participants.find((p: any) => p.displayName === 'Grandma');
    const grandpa = created.json.data.participants.find((p: any) => p.displayName === 'Grandpa');
    const uncleSam = created.json.data.participants.find((p: any) => p.displayName === 'Uncle Sam');
    const alex = created.json.data.participants.find(
      (p: any) => p.familyMemberId === MOCK_IDS.MEMBER_ALEX
    );

    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440070',
    });
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440071',
    });

    const grandmaLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${grandma.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440072',
        }
      )
    ).json.data;
    const uncleLink = (
      await call(
        'POST',
        `http://localhost/api/hosting/${occasionId}/participants/${uncleSam.id}/link`,
        {
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440073',
        }
      )
    ).json.data;

    // Uncle Sam finishes voting -> hasCompletedOnce true, newDishIds empty
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440074' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440075' },
      {}
    );

    // Grandma finishes voting too; check otherGuests excludes household members and never leaks dietaryRestrictions
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440076' },
      {}
    );
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_CHICKEN}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440077' },
      {}
    );

    const grandmaView = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandmaLink.token}`,
      undefined,
      {}
    );
    expect(grandmaView.json.data.me.hasCompletedOnce).toBe(true);
    expect(grandmaView.json.data.newDishIds).toEqual([]);
    expect(grandmaView.json.data.otherGuests).toEqual([
      { participantId: grandpa.id, name: 'Grandpa', voted: false },
      { participantId: uncleSam.id, name: 'Uncle Sam', voted: true },
    ]);
    expect(JSON.stringify(grandmaView.json.data.otherGuests)).not.toContain('celiac');

    // Add 3rd dish after Grandma completed -> newDishIds contains only that new dish
    await call('POST', `http://localhost/api/hosting/${occasionId}/candidates`, {
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
      mutationId: 'cc0e8400-e29b-41d4-a716-446655440078',
    });
    const grandmaAfterNewDish = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandmaLink.token}`,
      undefined,
      {}
    );
    expect(grandmaAfterNewDish.json.data.me.hasCompletedOnce).toBe(true);
    expect(grandmaAfterNewDish.json.data.newDishIds).toEqual([MOCK_IDS.RECIPE_CARBONARA]);

    // Owner updates own dietary restrictions -> emits hosting_updated (revision: null)
    evaluate.mockClear();
    const ownerDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      {
        dietaryRestrictions: 'no dairy, no soy',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440079',
      },
      {}
    );
    expect(ownerDietary.status).toBe(200);
    expect(ownerDietary.json.data.dietaryRestrictions).toBe('no dairy, no soy');
    expect(evaluate.mock.calls.map(([, p]) => p)).toEqual([
      expect.objectContaining({ type: 'hosting_updated', revision: null }),
    ]);

    // Handoff rejects household member (409) and Voted target (409)
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: alex.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440080' },
          {}
        )
      ).status
    ).toBe(409);

    // Make Uncle Sam voted on all 3 dishes, then handoff to Uncle Sam returns 409
    await call(
      'PUT',
      `http://localhost/api/hosting/guest/${uncleLink.token}/votes/${MOCK_IDS.RECIPE_CARBONARA}`,
      { vote: 'like', mutationId: 'cc0e8400-e29b-41d4-a716-446655440081' },
      {}
    );
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: uncleSam.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440082' },
          {}
        )
      ).status
    ).toBe(409);

    // Valid handoff to Grandpa -> returns h_mock_ grant
    const handoff = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
      { participantId: grandpa.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440083' },
      {}
    );
    expect(handoff.status).toBe(200);
    const grant = handoff.json.data.grant;
    expect(grant).toMatch(/^h_mock_/);
    expect(handoff.json.data).toMatchObject({
      targetParticipantId: grandpa.id,
      targetName: 'Grandpa',
      hasDietaryRestrictions: false,
      unvotedRecipeIds: [
        MOCK_IDS.RECIPE_LASAGNA,
        MOCK_IDS.RECIPE_CHICKEN,
        MOCK_IDS.RECIPE_CARBONARA,
      ],
    });

    // Grant cannot call GET, POST /handoff, or POST /plus-ones (403)
    expect(
      (
        await call('GET', `http://localhost/api/hosting/guest/${grandmaLink.token}`, undefined, {
          'x-hosting-grant': grant,
        })
      ).status
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/handoff`,
          { participantId: grandpa.id, mutationId: 'cc0e8400-e29b-41d4-a716-446655440084' },
          { 'x-hosting-grant': grant }
        )
      ).status
    ).toBe(403);
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
          { name: 'Someone', mutationId: 'cc0e8400-e29b-41d4-a716-446655440085' },
          { 'x-hosting-grant': grant }
        )
      ).status
    ).toBe(403);

    // Grant can vote as Grandpa
    const borrowedVote = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/votes/${MOCK_IDS.RECIPE_LASAGNA}`,
      { vote: 'pass', mutationId: 'cc0e8400-e29b-41d4-a716-446655440086' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedVote.status).toBe(200);

    // Grant can set dietary restrictions once when none recorded, then 409 on overwrite
    const borrowedDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'no nuts', mutationId: 'cc0e8400-e29b-41d4-a716-446655440087' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedDietary.status).toBe(200);
    const borrowedDietaryOverwrite = await call(
      'PUT',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/dietary-restrictions`,
      { dietaryRestrictions: 'vegan', mutationId: 'cc0e8400-e29b-41d4-a716-446655440088' },
      { 'x-hosting-grant': grant }
    );
    expect(borrowedDietaryOverwrite.status).toBe(409);

    // Plus-one creation + throttle (12/min, replay does NOT double-count, 13th -> 429 with Retry-After)
    const plusOne1 = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
      {
        name: 'Cousin Alex',
        dietaryRestrictions: 'vegetarian',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440101',
      },
      {}
    );
    expect(plusOne1.status).toBe(201);
    expect(plusOne1.json.data).toMatchObject({
      targetName: 'Cousin Alex',
      hasDietaryRestrictions: true,
    });

    // Replay same mutationId does not consume extra quota
    for (let r = 0; r < 5; r++) {
      const replay = await call(
        'POST',
        `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
        {
          name: 'Cousin Alex',
          dietaryRestrictions: 'vegetarian',
          mutationId: 'cc0e8400-e29b-41d4-a716-446655440101',
        },
        {}
      );
      expect(replay.status).toBe(201);
    }

    // Create 11 more distinct plus-ones (total 12)
    for (let i = 2; i <= 12; i++) {
      const res = await call(
        'POST',
        `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
        {
          name: `Plus One ${i}`,
          mutationId: `cc0e8400-e29b-41d4-a716-4466554401${String(i).padStart(2, '0')}`,
        },
        {}
      );
      expect(res.status).toBe(201);
    }

    // 13th distinct plus-one returns 429 with Retry-After
    const throttled = await call(
      'POST',
      `http://localhost/api/hosting/guest/${grandmaLink.token}/plus-ones`,
      {
        name: 'Plus One 13',
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440199',
      },
      {}
    );
    expect(throttled.status).toBe(429);
    expect(Number(throttled.headers['Retry-After'])).toBeGreaterThanOrEqual(1);

    // Owner dietary restrictions still work when occasion is Chosen (via seeded Chosen occasion)
    const chosenOccasion = mock.seedHostingOccasion({
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Chosen Feast',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      issueLinks: true,
      participants: [{ name: 'Late Guest', kind: 'guest', dietaryRestrictions: null }],
    });
    const lateGuest = chosenOccasion.participants[0]!;
    const lateDietary = await call(
      'PUT',
      `http://localhost/api/hosting/guest/t_mock_${lateGuest.id}/dietary-restrictions`,
      { dietaryRestrictions: 'gluten free', mutationId: 'cc0e8400-e29b-41d4-a716-446655440200' },
      {}
    );
    expect(lateDietary.status).toBe(200);
    expect(lateDietary.json.data.dietaryRestrictions).toBe('gluten free');
    // Chosen protects the active chosen dish from deletion (409), while allowing post-choice candidate add & unchosen removal without resetting voted status
    chosenOccasion.votes[lateGuest.id] = { [MOCK_IDS.RECIPE_LASAGNA]: 'like' };
    expect(
      (
        await call(
          'DELETE',
          `http://localhost/api/hosting/${chosenOccasion.id}/candidates/${MOCK_IDS.RECIPE_LASAGNA}`
        )
      ).status
    ).toBe(409);

    const addedAfterChosen = await call(
      'POST',
      `http://localhost/api/hosting/${chosenOccasion.id}/candidates`,
      {
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        mutationId: 'cc0e8400-e29b-41d4-a716-446655440201',
      }
    );
    expect(addedAfterChosen.status).toBe(200);
    const lateGuestInOverview = addedAfterChosen.json.data.participants.find(
      (p: { id: string }) => p.id === lateGuest.id
    );
    expect(lateGuestInOverview.status).toBe('voted');

    const removedUnchosen = await call(
      'DELETE',
      `http://localhost/api/hosting/${chosenOccasion.id}/candidates/${MOCK_IDS.RECIPE_CHICKEN}`
    );
    expect(removedUnchosen.status).toBe(200);
    expect(removedUnchosen.json.data.shortlist).toHaveLength(1);
  });

  it('serves GET /api/hosting/past-guests empty by default, then filters seeded past/cancelled occasions newest-first and omits unvoted cancelled plus-ones', async () => {
    const emptyHarness = createHarness();
    await setupCommonRoutes(emptyHarness.page as unknown as Page);
    const emptyPast = await emptyHarness.call('GET', 'http://localhost/api/hosting/past-guests');
    expect(emptyPast.status).toBe(200);
    expect(emptyPast.json.data.occasions).toEqual([]);

    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page, undefined, {
      hostingOccasions: [
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440010',
          supperDate: '2026-04-01',
          status: 'chosen',
          title: 'Spring Dinner',
          participants: [
            {
              name: 'Alex',
              kind: 'household',
              familyMemberId: MOCK_IDS.MEMBER_ALEX,
              dietaryRestrictions: 'no cilantro',
            },
            { name: 'Grandma', kind: 'guest', dietaryRestrictions: 'no peanuts' },
          ],
        },
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440011',
          supperDate: '2026-05-10',
          status: 'cancelled',
          title: 'Cancelled Picnic',
          shortlist: [MOCK_IDS.RECIPE_LASAGNA],
          participants: [
            { id: 'bb0e8400-e29b-41d4-a716-446655440020', name: 'Grandpa', kind: 'guest' },
            {
              id: 'bb0e8400-e29b-41d4-a716-446655440021',
              name: 'Unvoted PlusOne',
              kind: 'guest',
              addedBy: 'bb0e8400-e29b-41d4-a716-446655440020',
            },
            {
              id: 'bb0e8400-e29b-41d4-a716-446655440022',
              name: 'Voted PlusOne',
              kind: 'guest',
              addedBy: 'bb0e8400-e29b-41d4-a716-446655440020',
              votes: { [MOCK_IDS.RECIPE_LASAGNA]: 'like' },
            },
          ],
        },
        {
          id: 'aa0e8400-e29b-41d4-a716-446655440012',
          supperDate: '2026-05-12',
          status: 'open',
          title: 'Future Open Supper',
          participants: [{ name: 'Future Guest', kind: 'guest' }],
        },
      ],
    });

    const allPast = await call('GET', 'http://localhost/api/hosting/past-guests');
    expect(allPast.status).toBe(200);
    expect(allPast.json.data.occasions.map((o: any) => o.title)).toEqual([
      'Cancelled Picnic',
      'Spring Dinner',
    ]);
    expect(allPast.json.data.occasions[0].guests).toEqual([
      { name: 'Grandpa', dietaryRestrictions: null },
      { name: 'Voted PlusOne', dietaryRestrictions: null },
    ]);
    expect(allPast.json.data.occasions[1].guests).toEqual([
      { name: 'Grandma', dietaryRestrictions: 'no peanuts' },
    ]);

    const filtered = await call(
      'GET',
      'http://localhost/api/hosting/past-guests?q=spring&excludeOccasionId=aa0e8400-e29b-41d4-a716-446655440011'
    );
    expect(filtered.json.data.occasions).toHaveLength(1);
    expect(filtered.json.data.occasions[0].title).toBe('Spring Dinner');

    const excluded = await call(
      'GET',
      'http://localhost/api/hosting/past-guests?excludeOccasionId=aa0e8400-e29b-41d4-a716-446655440010'
    );
    expect(excluded.json.data.occasions.map((o: any) => o.title)).toEqual(['Cancelled Picnic']);

    // setup-defaults prefills Alex's dietary note from Spring Dinner
    const defaults = await call('GET', 'http://localhost/api/hosting/setup-defaults');
    expect(
      defaults.json.data.members.find((m: any) => m.familyMemberId === MOCK_IDS.MEMBER_ALEX)
    ).toMatchObject({
      dietaryRestrictions: 'no cilantro',
      dietaryRestrictionsFrom: 'Spring Dinner',
    });
  });

  it('supports atomic displaced-slot resolution on POST /api/hosting (tomorrow, next_week, drop, stale token, empty slot)', async () => {
    const { page, call } = createHarness();
    await setupCommonRoutes(page as unknown as Page);

    // Assign Lasagna on Tue (2026-05-05) and Roast Chicken on Wed (2026-05-06)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 1,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });

    const sched0 = await call(
      'GET',
      'http://localhost/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
    const tueToken = sched0.json.data.days.find((d: any) => d.date === '2026-05-05').removalToken;

    // 1. Stale token -> 409 DATE_OCCUPIED without mutating
    const stale = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-05',
        title: 'Stale',
        displaced: { action: 'tomorrow', expectedPlanToken: `v1.${'A'.repeat(43)}` },
        mutationId: '11111111-1111-4111-8111-111111111101',
      }
    );
    expect(stale.status).toBe(409);
    expect(stale.json.code).toBe('DATE_OCCUPIED');

    // 2. Empty slot with expectedPlanToken -> 409 DATE_OCCUPIED
    const emptyWithToken = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-08',
        title: 'Empty Token',
        displaced: { action: 'drop', expectedPlanToken: `v1.${'A'.repeat(43)}` },
        mutationId: '11111111-1111-4111-8111-111111111102',
      }
    );
    expect(emptyWithToken.status).toBe(409);
    expect(emptyWithToken.json.code).toBe('DATE_OCCUPIED');

    // 3. tomorrow chain shift: Tue -> Wed, Wed -> Thu
    const tomorrowResp = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-05',
        title: 'Tue Hosting',
        displaced: { action: 'tomorrow', expectedPlanToken: tueToken },
        mutationId: '11111111-1111-4111-8111-111111111103',
      }
    );
    expect(tomorrowResp.status).toBe(201);

    const afterTomorrow = await call(
      'GET',
      'http://localhost/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
    const tueAfter = afterTomorrow.json.data.days.find((d: any) => d.date === '2026-05-05');
    const wedAfter = afterTomorrow.json.data.days.find((d: any) => d.date === '2026-05-06');
    const thuAfter = afterTomorrow.json.data.days.find((d: any) => d.date === '2026-05-07');
    expect(tueAfter.plan.kind).toBe('hosting');
    expect(wedAfter.plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(thuAfter.plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);

    // 4. next_week on Wed (2026-05-06) -> moves Lasagna to 2026-05-11 (next Mon)
    const nextWeekResp = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-06',
        title: 'Wed Hosting',
        displaced: { action: 'next_week', expectedPlanToken: wedAfter.removalToken },
        mutationId: '11111111-1111-4111-8111-111111111104',
      }
    );
    expect(nextWeekResp.status).toBe(201);

    const week1 = await call(
      'GET',
      'http://localhost/api/schedule?weekOffset=1&referenceWeekStartDate=2026-05-04'
    );
    const nextMon = week1.json.data.days.find((d: any) => d.date === '2026-05-11');
    expect(nextMon.plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);

    // 5. drop on non-cooking plan (Fri 2026-05-08)
    await call('POST', 'http://localhost/api/schedule/day/2026-05-08/validate', {
      status: 3,
      nonCooking: { kind: 'order_in' },
    });
    const sched0BeforeDrop = await call(
      'GET',
      'http://localhost/api/schedule?weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
    const friToken = sched0BeforeDrop.json.data.days.find(
      (d: any) => d.date === '2026-05-08'
    ).removalToken;

    const dropResp = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-08',
        title: 'Fri Hosting',
        displaced: { action: 'drop', expectedPlanToken: friToken },
        mutationId: '11111111-1111-4111-8111-111111111105',
      }
    );
    expect(dropResp.status).toBe(201);

    // 6. empty slot without displaced -> 201
    const emptyResp = await call(
      'POST',
      'http://localhost/api/hosting?referenceWeekStartDate=2026-05-04',
      {
        supperDate: '2026-05-09',
        title: 'Sat Hosting',
        mutationId: '11111111-1111-4111-8111-111111111106',
      }
    );
    expect(emptyResp.status).toBe(201);
  });
});
