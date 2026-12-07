import { describe, expect, it } from 'vitest';
import type { Page } from '@playwright/test';
import { MOCK_IDS, setupCommonRoutes } from '../../e2e/mock-api';
import { createHostingHarness } from './mock-api-hosting-harness';

describe('hosting occasion Slice 4 mock routes', () => {
  it('validates POST /api/hosting/{id}/date inputs, status, and 409 conflict codes without mutating state', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440101',
      supperDate: '2026-05-09',
      status: 'open',
      title: "Grandma's Birthday",
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
      ],
    });
    const otherOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440102',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Sunday Brunch',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const cancelledOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440103',
      supperDate: '2026-05-12',
      status: 'cancelled',
      title: 'Cancelled Dinner',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });

    // Assign a supper on 2026-05-06 (Wed)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const sched0 = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    const wedToken = sched0.days[2].removalToken;

    // Guest bearer rejected with 401
    expect(
      (
        await call(
          'POST',
          `http://localhost/api/hosting/${openOcc.id}/date`,
          { date: '2026-05-08', mutationId: 'dd0e8400-e29b-41d4-a716-446655440001' },
          { authorization: 'Bearer t_mock_guest' }
        )
      ).status
    ).toBe(401);

    // Past date rejected with 400
    const pastRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-03',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440002',
    });
    expect(pastRes.status).toBe(400);
    expect(pastRes.json.code).toBe('INVALID_SUPPER_DATE');

    // Same date rejected with 400
    const sameRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-09',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440003',
    });
    expect(sameRes.status).toBe(400);
    expect(sameRes.json.code).toBe('SAME_DATE');

    // Cancelled occasion refused with 409
    const cancelledRes = await call(
      'POST',
      `http://localhost/api/hosting/${cancelledOcc.id}/date`,
      {
        date: '2026-05-13',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440004',
      }
    );
    expect(cancelledRes.status).toBe(409);
    expect(cancelledRes.json.code).toBe('OCCASION_CANCELLED');

    // Target date holding another active occasion refused with 409 TARGET_DATE_HAS_OCCASION
    const hasOccRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: otherOcc.supperDate,
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440005',
    });
    expect(hasOccRes.status).toBe(409);
    expect(hasOccRes.json.code).toBe('TARGET_DATE_HAS_OCCASION');

    // Target date occupied without displaced -> 409 TARGET_DATE_OCCUPIED without mutation
    const noDisplacedRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-06',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440006',
    });
    expect(noDisplacedRes.status).toBe(409);
    expect(noDisplacedRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // Stale expectedPlanToken -> 409 TARGET_DATE_OCCUPIED without mutation
    const staleTokenRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-06',
      displaced: {
        action: 'drop',
        expectedPlanToken: `v1.${'A'.repeat(43)}`,
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440007',
    });
    expect(staleTokenRes.status).toBe(409);
    expect(staleTokenRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // Stale expectedPlanToken on an empty date -> 409 TARGET_DATE_OCCUPIED
    const staleOnEmptyRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-08',
      displaced: {
        action: 'drop',
        expectedPlanToken: wedToken,
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440008',
    });
    expect(staleOnEmptyRes.status).toBe(409);
    expect(staleOnEmptyRes.json.code).toBe('TARGET_DATE_OCCUPIED');

    // State untouched across all failed calls
    expect(
      (await call('GET', `http://localhost/api/hosting/${openOcc.id}`)).json.data.supperDate
    ).toBe('2026-05-09');
    const schedAfter = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(schedAfter.days[2].plan.kind).toBe('meal');
    expect(schedAfter.days[5].plan.kind).toBe('hosting');
    expect(schedAfter.days[6].plan.kind).toBe('hosting');

    // Moving onto a cancelled occasion's date (2026-05-12) succeeds!
    const ontoCancelledDate = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/date`,
      {
        date: '2026-05-12',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440009',
      }
    );
    expect(ontoCancelledDate.status).toBe(200);
    expect(ontoCancelledDate.json.data.overview.supperDate).toBe('2026-05-12');
    expect(ontoCancelledDate.json.data.displacedDestinationDate).toBeNull();
  });

  it('moves Open and Chosen occasions (with sides) to free dates, moves portions, preserves issuedForDate semantics, and emits SSE for both weeks', async () => {
    const { page, evaluate, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const openOcc = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440110',
      supperDate: '2026-05-09',
      status: 'open',
      title: 'Saturday Vote',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [
        { name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX },
        { name: 'Grandma', kind: 'guest' },
        { name: 'Grandpa', kind: 'guest' },
        { name: 'Aunt May', kind: 'guest' },
      ],
    });
    const grandma = openOcc.participants.find((p) => p.name === 'Grandma')!;
    const grandpa = openOcc.participants.find((p) => p.name === 'Grandpa')!;
    const auntMay = openOcc.participants.find((p) => p.name === 'Aunt May')!;

    // Issue link for Grandma (before move) and issue+open for Grandpa (before move); leave Aunt May unissued
    const grandmaLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${grandma.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440010' }
    );
    const grandpaLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${grandpa.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440011' }
    );
    const grandpaFirstOpen = await call(
      'GET',
      `http://localhost/api/hosting/guest/${grandpaLink.json.data.token}`,
      undefined,
      {}
    );
    expect(grandpaFirstOpen.json.data.occasion.dateChanged).toBe(false);

    // Move Open occasion from week 0 (2026-05-09) to week 1 (2026-05-15)
    evaluate.mockClear();
    const moveRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-15',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440012',
    });
    expect(moveRes.status).toBe(200);
    expect(moveRes.json.data.displacedDestinationDate).toBeNull();
    expect(moveRes.json.data.overview).toMatchObject({
      id: openOcc.id,
      supperDate: '2026-05-15',
      headcount: 4,
      portions: 4,
    });

    // Idempotent replay returns same result without changing version
    const replayRes = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-15',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440012',
    });
    expect(replayRes.status).toBe(200);
    expect(replayRes.json.data.overview.version).toBe(moveRes.json.data.overview.version);

    // SSE emitted hosting_updated + week_updated for both week 0 (2026-05-04) and week 1 (2026-05-11)
    const hostingEvents = evaluate.mock.calls
      .map(([, arg]) => arg as any)
      .filter((p) => p?.type === 'hosting_updated');
    const weekUpdatedMondays = evaluate.mock.calls
      .map(([, arg]) => arg as any)
      .filter((p) => Array.isArray(p?.days))
      .map((p) => p.weekStartDate);
    expect(hostingEvents).toHaveLength(1);
    expect(hostingEvents[0]).toMatchObject({
      occasionId: openOcc.id,
      supperDate: '2026-05-15',
      weekStartDate: '2026-05-11',
    });
    expect(weekUpdatedMondays).toEqual(expect.arrayContaining(['2026-05-04', '2026-05-11']));

    // Portions moved from 2026-05-09 to 2026-05-15 and vacated override cleared on 2026-05-09
    const serv0 = (await call('GET', 'http://localhost/api/schedule/servings?weekOffset=0')).json
      .data;
    const serv1 = (await call('GET', 'http://localhost/api/schedule/servings?weekOffset=1')).json
      .data;
    expect(serv0.days.find((d: any) => d.date === '2026-05-09')).toMatchObject({
      overrideServings: null,
      editable: true,
    });
    expect(serv1.days.find((d: any) => d.date === '2026-05-15')).toMatchObject({
      servings: 4,
      overrideServings: 4,
      editable: false,
    });

    // Grandma (issued before move) and Grandpa (opened before move) see dateChanged: true
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${grandmaLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: true });
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${grandpaLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: true });

    // Aunt May (never issued/opened before move) gets dateChanged: false even after issuing & opening now
    const auntMayLink = await call(
      'POST',
      `http://localhost/api/hosting/${openOcc.id}/participants/${auntMay.id}/link`,
      { mutationId: 'dd0e8400-e29b-41d4-a716-446655440013' }
    );
    expect(
      (
        await call(
          'GET',
          `http://localhost/api/hosting/guest/${auntMayLink.json.data.token}`,
          undefined,
          {}
        )
      ).json.data.occasion
    ).toMatchObject({ supperDate: '2026-05-15', dateChanged: false });

    // Choose winner, add a side, then move Chosen occasion to 2026-05-16 -> dishes & sides move together
    await call('POST', `http://localhost/api/hosting/${openOcc.id}/choose`, {
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
      expectedStatus: 'open',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440014',
    });
    const sched1Before = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json
      .data;
    const friDay = sched1Before.days.find((d: any) => d.date === '2026-05-15');
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-15/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: friDay.occurrenceId,
      }
    );

    const moveChosen = await call('POST', `http://localhost/api/hosting/${openOcc.id}/date`, {
      date: '2026-05-16',
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440015',
    });
    expect(moveChosen.status).toBe(200);

    const sched1After = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data;
    expect(sched1After.days.find((d: any) => d.date === '2026-05-15').plan).toEqual({
      kind: 'empty',
    });
    const satAfter = sched1After.days.find((d: any) => d.date === '2026-05-16');
    expect(satAfter.occurrenceId).toBe(friDay.occurrenceId);
    expect(satAfter.plan.kind).toBe('hosting');
    expect(satAfter.plan.status).toBe('chosen');
    expect(satAfter.plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
  });

  it('handles displaced suppers atomically across tomorrow (with anchored skip), next_week (with cookedDisposition), and drop', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    const occ = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440120',
      supperDate: '2026-05-05',
      status: 'open',
      title: 'Moved Supper',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    // Another active hosting occasion (Cooked Chosen) on Sat 2026-05-09
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440121',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Anchored Chosen Hosting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-09/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });

    // Wed 2026-05-06: multi-dish meal (LASAGNA + CHICKEN)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    const wedOccId = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[2].occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-06/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: wedOccId,
      }
    );

    // Thu 2026-05-07: Mystery (anchored!)
    await call('POST', 'http://localhost/api/schedule/day/2026-05-07/validate', {
      status: 3,
      nonCooking: { kind: 'mystery', customLabel: null },
    });
    // Fri 2026-05-08: movable meal (CARBONARA)
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 4,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });
    // Sat 2026-05-09: Cooked Chosen Hosting (anchored!)
    // Sun 2026-05-10: empty!

    const wedToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[2].removalToken;

    // 1. Displaced 'tomorrow': occ moves to 2026-05-06; multi-dish Wed skips Thu Mystery -> lands Fri 2026-05-08; Fri Carbonara skips Sat Cooked Hosting -> lands Sun 2026-05-10!
    const moveTomorrowRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-06',
      displaced: { action: 'tomorrow', expectedPlanToken: wedToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440020',
    });
    expect(moveTomorrowRes.status).toBe(200);
    expect(moveTomorrowRes.json.data.displacedDestinationDate).toBe('2026-05-08');

    const afterTomorrow = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(afterTomorrow.days[1].plan).toEqual({ kind: 'empty' });
    expect(afterTomorrow.days[2].plan.kind).toBe('hosting');
    expect(afterTomorrow.days[3].plan).toEqual({ kind: 'mystery' });
    expect(afterTomorrow.days[4].plan.dishes.map((d: any) => d.recipe.id)).toEqual([
      MOCK_IDS.RECIPE_LASAGNA,
      MOCK_IDS.RECIPE_CHICKEN,
    ]);
    expect(afterTomorrow.days[5].plan.kind).toBe('hosting');
    expect(afterTomorrow.days[6].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CARBONARA);

    // 2. Displaced 'next_week' with cookedDisposition: 'preserve' vs 'reset'
    // Mark Sun 2026-05-10 (CARBONARA) Cooked, occupy Mon 2026-05-11 with a meal, and put an active hosting occasion on Tue 2026-05-12
    await call('POST', 'http://localhost/api/schedule/day/2026-05-10/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 1,
      dayIndex: 0,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440122',
      supperDate: '2026-05-12',
      status: 'open',
      title: 'Tuesday Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const sunToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[6].removalToken;

    // Cooked meal on Sun cannot be moved with displaced 'tomorrow' -> 409 without mutating
    const cookedTomorrowFail = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-10',
      displaced: { action: 'tomorrow', expectedPlanToken: sunToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440021',
    });
    expect(cookedTomorrowFail.status).toBe(409);

    // Displaced 'next_week' with cookedDisposition: 'preserve' skips Mon (occupied) and Tue (hosting) -> lands Wed 2026-05-13 keeping status: 2
    const moveNextWeekRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-10',
      displaced: {
        action: 'next_week',
        expectedPlanToken: sunToken,
        cookedDisposition: 'preserve',
      },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440022',
    });
    expect(moveNextWeekRes.status).toBe(200);
    expect(moveNextWeekRes.json.data.displacedDestinationDate).toBe('2026-05-13');

    const sched1 = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data;
    expect(sched1.days[2].date).toBe('2026-05-13');
    expect(sched1.days[2].status).toBe(2);
    expect(sched1.days[2].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CARBONARA);

    // 3. Displaced 'drop' on Fri 2026-05-08 (currently multi-dish meal)
    const friToken = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[4].removalToken;
    const dropRes = await call('POST', `http://localhost/api/hosting/${occ.id}/date`, {
      date: '2026-05-08',
      displaced: { action: 'drop', expectedPlanToken: friToken },
      mutationId: 'dd0e8400-e29b-41d4-a716-446655440023',
    });
    expect(dropRes.status).toBe(200);
    expect(dropRes.json.data.displacedDestinationDate).toBeNull();

    const finalSched0 = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data;
    expect(finalSched0.days[6].plan).toEqual({ kind: 'empty' });
    expect(finalSched0.days[4].plan.kind).toBe('hosting');
    expect(finalSched0.days[4].plan.occasionId).toBe(occ.id);

    // 4. Moving a chosen hosting occasion with prepared dishes honors top-level cookedDisposition ('preserve' vs 'reset')
    const chosenWithPrep = mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440129',
      supperDate: '2026-05-09',
      status: 'chosen',
      title: 'Prepped Hosting',
      shortlist: [MOCK_IDS.RECIPE_LASAGNA, MOCK_IDS.RECIPE_CHICKEN],
      chosenRecipeId: MOCK_IDS.RECIPE_LASAGNA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    const satDay = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[5];
    const satOccId = satDay.occurrenceId;
    await call(
      'PUT',
      `http://localhost/api/schedule/day/2026-05-09/dishes/${MOCK_IDS.RECIPE_CHICKEN}`,
      {
        occurrenceId: satOccId,
      }
    );
    const satAfterDish = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json.data
      .days[5];
    const projRes = await call(
      'GET',
      `http://localhost/api/recipes/${MOCK_IDS.RECIPE_CHICKEN}/ingredient-projection?context=assigned&supperDate=2026-05-09&occurrenceId=${satOccId}`
    );
    const prepRes = await call('POST', 'http://localhost/api/schedule/day/2026-05-09/prepare', {
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
      expectedOccurrenceId: satOccId,
      expectedPlanToken: satAfterDish.removalToken,
      expectedServingVersion: projRes.json.preparationServingVersion,
    });
    expect(prepRes.status).toBe(200);

    const preserveHostMove = await call(
      'POST',
      `http://localhost/api/hosting/${chosenWithPrep.id}/date`,
      {
        date: '2026-05-10',
        cookedDisposition: 'preserve',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440024',
      }
    );
    expect(preserveHostMove.status).toBe(200);
    const afterPreserve = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data.days[6];
    expect(afterPreserve.plan.dishes[1].preparation).toBeTruthy();

    const resetHostMove = await call(
      'POST',
      `http://localhost/api/hosting/${chosenWithPrep.id}/date`,
      {
        date: '2026-05-14',
        cookedDisposition: 'reset',
        mutationId: 'dd0e8400-e29b-41d4-a716-446655440025',
      }
    );
    expect(resetHostMove.status).toBe(200);
    const afterReset = (await call('GET', 'http://localhost/api/schedule?weekOffset=1')).json.data
      .days[3];
    expect(afterReset.plan.dishes[1].preparation ?? null).toBeNull();
  });

  it('keeps hosting days anchored during POST /api/schedule/move (tomorrow skip + actual destinationDate, defer 409/skip, swap 409)', async () => {
    const { page, call } = createHostingHarness();
    const mock = await setupCommonRoutes(page as unknown as Page);

    // Seed Open hosting on Tue 2026-05-05 and Cooked Chosen hosting on Sun 2026-05-10
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440130',
      supperDate: '2026-05-05',
      status: 'open',
      title: 'Tuesday Open Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440131',
      supperDate: '2026-05-10',
      status: 'chosen',
      title: 'Sunday Chosen Hosting',
      shortlist: [MOCK_IDS.RECIPE_CARBONARA],
      chosenRecipeId: MOCK_IDS.RECIPE_CARBONARA,
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-10/validate', {
      status: 2,
      recipeId: MOCK_IDS.RECIPE_CARBONARA,
    });

    // Next week Mon 2026-05-11 has an Open hosting occasion too (so defer skips it)
    mock.seedHostingOccasion({
      id: 'aa0e8400-e29b-41d4-a716-446655440132',
      supperDate: '2026-05-11',
      status: 'open',
      title: 'Next Monday Hosting',
      participants: [{ name: 'Alex', kind: 'household', familyMemberId: MOCK_IDS.MEMBER_ALEX }],
    });

    // Assign LASAGNA on Mon 2026-05-04, CHICKEN on Wed 2026-05-06, Order In on Sat 2026-05-09, LASAGNA on Fri 2026-05-08
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 0,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 2,
      recipeId: MOCK_IDS.RECIPE_CHICKEN,
    });
    await call('POST', 'http://localhost/api/schedule/assign?referenceWeekStartDate=2026-05-04', {
      weekOffset: 0,
      dayIndex: 4,
      recipeId: MOCK_IDS.RECIPE_LASAGNA,
    });
    await call('POST', 'http://localhost/api/schedule/day/2026-05-09/validate', {
      status: 3,
      nonCooking: { kind: 'order_in', customLabel: null },
    });

    // 1. Swap refuses Open source (dayIndex 1), Chosen source (dayIndex 6), and hosting targets with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          toIndex: 3,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 6,
          toIndex: 3,
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 0,
          toIndex: 1,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'swap',
        })
      ).status
    ).toBe(409);

    // 2. Defer refuses Open or Chosen hosting source with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          sourceDate: '2026-05-05',
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'defer',
        })
      ).status
    ).toBe(409);
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 6,
          sourceDate: '2026-05-10',
          recipeId: MOCK_IDS.RECIPE_CARBONARA,
          intent: 'defer',
        })
      ).status
    ).toBe(409);

    // 3. Tomorrow refuses hosting source with 409
    expect(
      (
        await call('POST', 'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04', {
          weekOffset: 0,
          fromIndex: 1,
          toIndex: 2,
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          intent: 'tomorrow',
        })
      ).status
    ).toBe(409);

    // 4. Tomorrow from Mon 2026-05-04 jumps over Tue Hosting (2026-05-05) -> lands on Wed 2026-05-06, pushing Wed CHICKEN to Thu 2026-05-07!
    const monTomorrow = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 0,
        toIndex: 1,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        intent: 'tomorrow',
      }
    );
    expect(monTomorrow.status).toBe(200);
    expect(monTomorrow.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-04',
      destinationDate: '2026-05-06',
    });

    const schedAfterMon = (await call('GET', 'http://localhost/api/schedule?weekOffset=0')).json
      .data;
    expect(schedAfterMon.days[0].plan).toEqual({ kind: 'empty' });
    expect(schedAfterMon.days[1].plan.kind).toBe('hosting');
    expect(schedAfterMon.days[2].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(schedAfterMon.days[3].plan.dishes[0].recipe.id).toBe(MOCK_IDS.RECIPE_CHICKEN);

    // 5. Tomorrow from Fri 2026-05-08 jumps over Sat Order In, Sun Cooked Chosen Hosting, AND Mon Next-Week Hosting -> lands Tue 2026-05-12!
    const friTomorrow = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 4,
        toIndex: 5,
        recipeId: MOCK_IDS.RECIPE_LASAGNA,
        intent: 'tomorrow',
      }
    );
    expect(friTomorrow.status).toBe(200);
    expect(friTomorrow.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-08',
      destinationDate: '2026-05-12',
      affectedWeekStartDates: ['2026-05-04', '2026-05-11'],
    });

    // 6. Defer from Thu 2026-05-07 (CHICKEN) skips Mon Next-Week Hosting (2026-05-11) and Tue occupied (2026-05-12) -> lands Wed 2026-05-13!
    const thuDefer = await call(
      'POST',
      'http://localhost/api/schedule/move?referenceWeekStartDate=2026-05-04',
      {
        weekOffset: 0,
        fromIndex: 3,
        sourceDate: '2026-05-07',
        recipeId: MOCK_IDS.RECIPE_CHICKEN,
        intent: 'defer',
      }
    );
    expect(thuDefer.status).toBe(200);
    expect(thuDefer.json.data).toMatchObject({
      moved: true,
      sourceDate: '2026-05-07',
      destinationDate: '2026-05-13',
      scheduledWeekOffset: 1,
    });
  });
});
