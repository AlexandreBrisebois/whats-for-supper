import { test, expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';
import { generateSecretToken } from './auth-utils';

test.skip(
  !process.env.RECIPE_PLANNING_API_URL,
  'Requires the isolated recipe planning PostgreSQL live host.'
);
test.use({ timezoneId: 'Asia/Tokyo' });
test.describe.configure({ mode: 'serial' });

const recipeId = '660e8400-e29b-41d4-a716-446655440012';
const other = '660e8400-e29b-41d4-a716-446655440011';

function createClients(request: APIRequestContext) {
  const api = process.env.RECIPE_PLANNING_API_URL!;
  const headers = { 'X-Hearth-Secret': process.env.HEARTH_SECRET! };
  const readJson = async (path: string) => {
    const response = await request.get(api + path, { headers });
    expect(response.ok()).toBe(true);
    return response.json();
  };
  const counts = async () => (await readJson('/_test/planning/requests')) as Record<string, number>;
  const readWeek = async (offset: number) =>
    (await readJson(`/api/schedule?weekOffset=${offset}&referenceWeekStartDate=2026-10-05`)).data;
  return { api, headers, readJson, counts, readWeek };
}

async function setupSession(
  page: Page,
  browser: Browser,
  request: APIRequestContext,
  baseURL: string
) {
  const { api, headers } = createClients(request);
  const member = (await (await request.get(`${api}/api/family`, { headers })).json()).data[0];
  const cookies = [
    {
      name: 'h_access',
      value: await generateSecretToken(process.env.HEARTH_SECRET!),
      url: baseURL,
    },
    { name: 'x-family-member-id', value: member.id, url: baseURL, httpOnly: true },
  ];
  await page.context().addCookies(cookies);
  const initialize = () => {
    localStorage.setItem('locale', 'en');
  };
  await page.addInitScript(initialize);
  const observerContext = await browser.newContext({ baseURL });
  await observerContext.addCookies(cookies);
  await observerContext.addInitScript(initialize);
  const observer = await observerContext.newPage();
  return { observerContext, observer };
}

test('automatic recommendation avoids earlier weekdays and dated detail save and conflict preserve winner', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const { api, headers, readJson, readWeek } = createClients(request);
  const { observerContext, observer } = await setupSession(page, browser, request, baseURL!);
  try {
    const target = `/recipes?addToDay=2&weekOffset=0&referenceWeekStartDate=2026-10-05&open=${recipeId}`;
    // Toronto is still Sunday while this browser is already on Monday.
    // Earlier empty weekdays must never become an automatic recommendation.
    const automaticBefore = await readJson('/_test/planning/requests');
    await page.goto('/recipes?open=' + recipeId);
    const openWeeks = await Promise.all(
      Array.from({ length: 4 }, (_, offset) =>
        readJson('/api/schedule?weekOffset=' + offset + '&referenceWeekStartDate=2026-10-05')
      )
    );
    const eligible = openWeeks
      .flatMap((week) => week.data.days)
      .find(
        (day) =>
          day.date >= openWeeks[0].data.calendar.today &&
          day.status === 0 &&
          day.plan?.kind === 'empty' &&
          !day.removalToken
      );
    expect(eligible).toBeTruthy();
    const expectedLabel = new Intl.DateTimeFormat('en-US', {
      weekday: 'long',
      month: 'long',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(eligible.date + 'T12:00:00Z'));
    await expect(page.getByTestId('action-add-to-day')).toContainText(expectedLabel);
    expect(await readJson('/_test/planning/requests')).toEqual(automaticBefore);
    await page.getByTestId('action-close-sheet').click();

    await observer.goto('/planner?weekOffset=0&referenceWeekStartDate=2026-10-05');
    await page.goto(target);
    const sent = page.waitForRequest(
      (r) => r.method() === 'POST' && new URL(r.url()).pathname === '/api/schedule/assign'
    );
    await page.getByTestId('action-add-to-day').click();
    const save = await sent;
    expect(save.postDataJSON()).toMatchObject({
      requireEmpty: true,
      weekOffset: 0,
      dayIndex: 2,
      recipeId,
    });
    expect(new URL(save.url()).searchParams.get('referenceWeekStartDate')).toBe('2026-10-05');
    await expect(page.getByTestId('toast')).toContainText('October 7');
    const saved = await readWeek(0);
    expect(saved.days[2]).toMatchObject({
      date: '2026-10-07',
      plan: { kind: 'meal', dishes: [{ role: 'main', recipe: { id: recipeId } }] },
    });
    expect(JSON.stringify(saved.groceryItems).toLowerCase()).toContain('potato');
    await observer.reload();
    await expect(observer.locator('#day-card-2')).toContainText('Chain Lasagna');

    // Another member fills Thursday after detail's authoritative pre-read.
    await page.goto(target.replace('addToDay=2', 'addToDay=3'));
    let injected = false;
    await page.route('**/api/schedule/assign**', async (route) => {
      if (!injected) {
        injected = true;
        const competing = await request.post(
          `${api}/api/schedule/assign?referenceWeekStartDate=2026-10-05`,
          { headers, data: { weekOffset: 0, dayIndex: 3, recipeId: other, requireEmpty: true } }
        );
        expect(competing.ok()).toBe(true);
      }
      await route.continue();
    });
    try {
      await page.getByTestId('action-add-to-day').click();
      await expect(page.getByTestId('recipe-detail-sheet').getByRole('alert')).toContainText(
        'Your plan changed'
      );
      const conflict = await readWeek(0);
      expect(conflict.days[3].plan.dishes[0].recipe.id).toBe(other);
      await observer.reload();
      await expect(observer.locator('#day-card-3')).toContainText('Sunday Chicken');
    } finally {
      await page.unroute('**/api/schedule/assign**');
    }
  } finally {
    await observerContext.close();
  }
});

test('full-week spill, aborted replies, and second-client disposition conflict recover with SSE', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const { api, headers, counts, readWeek } = createClients(request);
  const { observerContext, observer } = await setupSession(page, browser, request, baseURL!);
  try {
    const startObserver = async () => {
      await observer.goto('/welcome');
      await observer.evaluate(() => {
        const events: any[] = [];
        (window as any).__planningEvents = events;
        const stream = new EventSource('/api/stream');
        (window as any).__planningStream = stream;
        stream.addEventListener('connected', () => {
          (window as any).__planningConnected = true;
        });
        stream.addEventListener('week_updated', (event) =>
          events.push(JSON.parse((event as MessageEvent).data).schedule)
        );
      });
      await expect
        .poll(() => observer.evaluate(() => (window as any).__planningConnected))
        .toBe(true);
    };
    const openRecovery = async (index: number, offset = 1, chosen = other) => {
      await page.goto(
        `/recipes?addToDay=${index}&weekOffset=${offset}&referenceWeekStartDate=2026-10-05&open=${chosen}`
      );
      await page.getByTestId('action-add-to-day').click();
      await expect(page.getByTestId('recovery-action-next-week')).toBeVisible();
    };
    const proveObserver = async (date: string, recipe: string, offset: number, index: number) => {
      await expect
        .poll(() =>
          observer.evaluate(
            ({ date, recipe }) =>
              (window as any).__planningEvents.some((event: any) =>
                event.days.some(
                  (day: any) => day.date === date && day.plan?.dishes?.[0]?.recipe?.id === recipe
                )
              ),
            { date, recipe }
          )
        )
        .toBe(true);
      await observer.goto(`/planner?weekOffset=${offset}&referenceWeekStartDate=2026-10-05`);
      await expect(observer.locator(`#day-card-${index}`)).toContainText(
        (await readWeek(offset)).days[index].plan.dishes[0].recipe.name
      );
    };

    // Full following week spills into October 26. A rejected save retries only assignment.
    await startObserver();
    const before = await counts();
    await request.post(`${api}/_test/planning/reject-next`, { headers });
    await openRecovery(0);
    await page.getByTestId('recovery-action-next-week').click();
    await expect(page.getByTestId('recovery-retry-save')).toBeVisible();
    await expect(page.getByTestId('replacement-recovery')).toContainText('October 26');
    await page.getByTestId('recovery-retry-save').click();
    await expect(page.getByTestId('planner-planning-confirmation')).toContainText(
      'following week was full'
    );
    const after = await counts();
    expect((after.defer ?? 0) - (before.defer ?? 0)).toBe(1);
    expect((after.assign ?? 0) - (before.assign ?? 0)).toBe(2);
    expect((await readWeek(1)).days[0].plan.dishes[0].recipe.id).toBe(other);
    expect((await readWeek(3)).days[0].plan.dishes[0].recipe.id).toBe(recipeId);
    expect(JSON.stringify((await readWeek(3)).groceryItems).toLowerCase()).toContain('potato');
    await proveObserver('2026-10-12', other, 1, 0);

    // Real persistence, then an aborted browser response at each non-idempotent seam.
    for (const [stage, index] of [
      ['assign', 1],
      ['remove', 2],
      ['defer', 3],
      ['move', 4],
    ] as const) {
      await startObserver();
      const baseline = await counts();
      let intercepted = 0;
      const pattern =
        stage === 'remove' ? '**/api/schedule/day/*/remove**' : `**/api/schedule/${stage}**`;
      await page.route(pattern, async (route) => {
        if (intercepted++) return route.continue();
        const committed = await route.fetch();
        expect(committed.ok()).toBe(true);
        await route.abort('failed');
      });
      try {
        await openRecovery(index, 1, stage === 'defer' ? recipeId : other);
        await page
          .getByTestId(
            stage === 'defer'
              ? 'recovery-action-next-week'
              : stage === 'move'
                ? 'recovery-action-tomorrow'
                : 'recovery-action-drop'
          )
          .click();
        if (stage === 'remove') {
          await expect(page.getByTestId('recovery-retry-save')).toBeVisible();
          await page.getByTestId('recovery-retry-save').click();
        }
        if (stage === 'defer' || stage === 'move') {
          await expect(page.getByTestId('recovery-retry-check')).toBeVisible();
          await page.getByTestId('recovery-retry-check').click();
          await expect(page.getByTestId('replacement-feedback')).toContainText(
            'could not be confirmed'
          );
          await page.getByTestId('recovery-review-plan').click();
          await expect(page.getByTestId('replacement-feedback')).toContainText('unconfirmed');
          await page.getByTestId('recovery-abandon').click();
          const updated = await counts();
          expect(updated.assign ?? 0).toBe(baseline.assign ?? 0);
          const destinationOffset = stage === 'defer' ? 3 : 1;
          const destinationIndex = stage === 'defer' ? 1 : 5;
          expect(
            (await readWeek(destinationOffset)).days[destinationIndex].plan.dishes[0].recipe.id
          ).toBe(stage === 'move' ? recipeId : other);
          await proveObserver(
            stage === 'defer' ? '2026-10-27' : '2026-10-17',
            stage === 'move' ? recipeId : other,
            destinationOffset,
            destinationIndex
          );
        } else {
          await expect(page.getByTestId('toast')).toContainText(`October ${12 + index}`);
          expect((await readWeek(1)).days[index].plan.dishes[0].recipe.id).toBe(other);
          const date = `2026-10-${12 + index}`;
          await proveObserver(date, other, 1, index);
        }
        const updated = await counts();
        expect((updated[stage] ?? 0) - (baseline[stage] ?? 0)).toBe(1);
        expect(intercepted).toBe(1);
        expect(JSON.stringify((await readWeek(1)).groceryState)).toContain('carrot');
      } finally {
        await page.unroute(pattern);
      }
    }

    // A second client wins after acknowledged disposition and before replacement.
    await startObserver();
    const beforeConflict = await counts();
    let filled = false;
    await page.route('**/api/schedule/assign**', async (route) => {
      if (!filled) {
        filled = true;
        const competing = await request.post(
          `${api}/api/schedule/assign?referenceWeekStartDate=2026-10-05`,
          { headers, data: { weekOffset: 1, dayIndex: 5, recipeId, requireEmpty: true } }
        );
        expect(competing.ok()).toBe(true);
      }
      await route.continue();
    });
    try {
      await openRecovery(5);
      const acknowledged = page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' &&
          new URL(response.url()).pathname === '/api/schedule/move' &&
          response.request().postDataJSON()?.intent === 'defer'
      );
      await page.getByTestId('recovery-action-next-week').click();
      const disposition = (await (await acknowledged).json()).data;
      await expect(page.getByTestId('replacement-feedback')).toContainText('Your plan changed');
      expect((await readWeek(1)).days[5].plan.dishes[0].recipe.id).toBe(recipeId);
      const destinationIndex =
        (new Date(disposition.destinationDate + 'T00:00:00Z').getUTCDay() + 6) % 7;
      expect(
        (await readWeek(disposition.scheduledWeekOffset)).days[destinationIndex].plan.dishes[0]
          .recipe.id
      ).toBe(recipeId);
      expect(((await counts()).move ?? 0) - (beforeConflict.move ?? 0)).toBe(1);
      await proveObserver('2026-10-17', recipeId, 1, 5);
      await page.getByTestId('recovery-review-plan').click();
      await page.getByTestId('recovery-abandon').click();
      await expect(page.locator('#day-card-5')).toContainText(
        (await readWeek(1)).days[5].plan.dishes[0].recipe.name
      );
    } finally {
      await page.unroute('**/api/schedule/assign**');
    }
  } finally {
    await observerContext.close();
  }
});

test('recommendation proposal, alternate occurrence, changed occurrence, and non-cooking replacement persist', async ({
  page,
  browser,
  request,
  baseURL,
}) => {
  test.setTimeout(90_000);
  const { api, headers, counts, readWeek } = createClients(request);
  const { observerContext, observer } = await setupSession(page, browser, request, baseURL!);
  try {
    const displayDate = (date: string) =>
      new Intl.DateTimeFormat('en-CA', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(
        new Date(`${date}T12:00:00Z`)
      );
    // Independent authoritative traversal establishes the recommendation expectation.
    const current = await readWeek(0);
    const todayIndex = (new Date(`${current.calendar.today}T00:00:00Z`).getUTCDay() + 6) % 7;
    let proposed: { offset: number; index: number; date: string } | undefined;
    for (let offset = 0; offset < 8 && !proposed; offset++) {
      const week = await readWeek(offset);
      const index = week.days.findIndex(
        (day: any, idx: number) =>
          idx >= (offset === 0 ? todayIndex : 0) &&
          day.status === 0 &&
          day.plan?.kind === 'empty' &&
          !day.removalToken
      );
      if (index >= 0) proposed = { offset, index, date: week.days[index].date };
    }
    expect(proposed).toBeDefined();
    const beforeProposal = await counts();
    await page.goto(`/recipes?open=${other}`);
    await expect(page.getByTestId('action-add-to-day')).toContainText(displayDate(proposed!.date));
    expect((await counts()).assign).toBe(beforeProposal.assign);
    await page.getByTestId('action-change-day').click();
    await page.getByTestId('planning-day-close').click();
    await expect(page.getByTestId('action-add-to-day')).toContainText(displayDate(proposed!.date));
    expect((await counts()).assign).toBe(beforeProposal.assign);
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('toast')).toContainText(displayDate(proposed!.date));
    expect((await readWeek(proposed!.offset)).days[proposed!.index].plan.dishes[0].recipe.id).toBe(
      other
    );
    expect(((await counts()).assign ?? 0) - (beforeProposal.assign ?? 0)).toBe(1);

    // Choose a different occurrence from dated detail and retain its source context.
    const beforeAlternate = await counts();
    await page.goto(
      `/recipes?addToDay=0&weekOffset=5&referenceWeekStartDate=2026-10-05&open=${recipeId}`
    );
    await page.getByTestId('action-change-day').click();
    await expect(page.getByTestId('planning-day-2')).toContainText('November 11');
    await page.getByTestId('planning-day-2').click();
    await expect(page.getByTestId('action-add-to-day')).toContainText('November 11');
    expect((await counts()).assign).toBe(beforeAlternate.assign);
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('toast')).toContainText('November 11');
    expect((await readWeek(5)).days[2].plan.dishes[0].recipe.id).toBe(recipeId);
    expect(JSON.stringify((await readWeek(5)).groceryItems).toLowerCase()).toContain('potato');
    expect(((await counts()).assign ?? 0) - (beforeAlternate.assign ?? 0)).toBe(1);

    // A changed source occurrence cannot keep a stale Planned claim.
    const priorOccurrence = (await readWeek(5)).days[2];
    const changedRemoval = await request.delete(
      `${api}/api/schedule/day/2026-11-11/remove?expectedPlanToken=${encodeURIComponent(priorOccurrence.removalToken)}`,
      { headers }
    );
    expect(changedRemoval.ok()).toBe(true);
    const changedAssignment = await request.post(
      `${api}/api/schedule/assign?referenceWeekStartDate=2026-10-05`,
      { headers, data: { weekOffset: 5, dayIndex: 2, recipeId: other, requireEmpty: true } }
    );
    expect(changedAssignment.ok()).toBe(true);
    await page.goto(
      `/recipes?addToDay=2&weekOffset=5&referenceWeekStartDate=2026-10-05&open=${recipeId}`
    );
    await expect(page.getByTestId('recipe-detail-name')).toBeVisible();
    await expect(page.getByTestId('action-planned')).toHaveCount(0);
    expect((await readWeek(5)).days[2].plan.dishes[0].recipe.id).toBe(other);

    const nonCookingSeed = await request.post(`${api}/api/schedule/day/2026-11-12/validate`, {
      headers,
      data: { status: 3, nonCooking: { kind: 'custom', customLabel: 'Birthday dinner' } },
    });
    expect(nonCookingSeed.ok()).toBe(true);
    const originalNonCooking = (await readWeek(5)).days[3];
    const beforeConsent = await counts();
    await page.goto(
      `/recipes?addToDay=3&weekOffset=5&referenceWeekStartDate=2026-10-05&open=${recipeId}`
    );
    await page.getByTestId('action-add-to-day').click();
    await expect(page.getByTestId('non-cooking-confirmation')).toContainText('Birthday dinner');
    await page.getByTestId('non-cooking-cancel').click();
    expect((await counts()).remove).toBe(beforeConsent.remove);
    expect((await counts()).assign).toBe(beforeConsent.assign);
    expect((await readWeek(5)).days[3].removalToken).toBe(originalNonCooking.removalToken);
    await page.getByTestId('action-add-to-day').click();
    const guardedDelete = page.waitForRequest(
      (r) => r.method() === 'DELETE' && r.url().includes('/remove')
    );
    await page.getByTestId('non-cooking-confirm').click();
    expect(new URL((await guardedDelete).url()).searchParams.get('expectedPlanToken')).toBe(
      originalNonCooking.removalToken
    );
    await expect(page.getByTestId('toast')).toContainText('November 12');
    const replacedNonCooking = (await readWeek(5)).days[3];
    expect(replacedNonCooking.plan).toMatchObject({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: { id: recipeId } }],
    });
    expect(((await counts()).remove ?? 0) - (beforeConsent.remove ?? 0)).toBe(1);
    expect(((await counts()).assign ?? 0) - (beforeConsent.assign ?? 0)).toBe(1);
    await observer.goto('/planner?weekOffset=5&referenceWeekStartDate=2026-10-05');
    await expect(observer.locator('#day-card-3')).toContainText('Chain Lasagna');
  } finally {
    await observerContext.close();
  }
});
