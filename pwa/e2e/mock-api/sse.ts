import type { Page, Route } from '@playwright/test';
import type {
  GroceryLineItemDto,
  ScheduleDays,
  ScheduleRecipeDto,
  SupperPlanDto,
} from '../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan } from '../../src/testing/builders';
import { planHeadlineRecipe, syncDayPlan, syncSchedulePlans } from './plan-helpers';

/**
 * Builds a single SSE message frame.
 * Format: "event: <type>\ndata: <json>\n\n"
 */
export function buildSseFrame(eventType: string, payload: object): string {
  return `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
}

/**
 * Builds a full SSE response body from an array of pre-formatted frames.
 */
export function buildSseBody(frames: string[]): string {
  return frames.join('');
}

function buildDefaultConnectedSchedule(): ScheduleDays {
  return builders.scheduleDays() as unknown as ScheduleDays;
}

/**
 * Builds the default `connected` event payload with a 7-day empty schedule
 * anchored to the fixed test Monday (2026-05-04).
 */
function buildConnectedEvent(schedule: ScheduleDays = buildDefaultConnectedSchedule()): string {
  return buildSseFrame('connected', {
    type: 'connected',
    schedule: syncSchedulePlans(schedule as any),
  });
}

export async function mockSseWithConnectedSchedule(
  page: Page,
  schedule: ScheduleDays
): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([buildConnectedEvent(schedule)]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `slot_updated` event after the initial
 * `connected` snapshot. Use this to simulate a recipe being assigned or
 * removed from a specific day slot.
 *
 * @param page - Playwright Page instance
 * @param slotUpdate - The slot update payload: date (YYYY-MM-DD), recipe (or null), status
 */
export async function mockSseWithSlotUpdate(
  page: Page,
  slotUpdate: {
    date: string;
    plan?: SupperPlanDto;
    recipe?: ScheduleRecipeDto | null;
    status: number;
    nonCooking?: { kind?: string | null; customLabel?: string | null } | null;
    occurrenceId?: string | null;
    preparation?: unknown;
    revision?: number;
  }
): Promise<void> {
  const { recipe: legacyRecipe, nonCooking: legacyNonCooking, ...wireFields } = slotUpdate;
  const plan =
    slotUpdate.plan ??
    deriveSupperPlan({
      recipe: legacyRecipe ?? planHeadlineRecipe(slotUpdate.plan),
      status: slotUpdate.status,
      nonCooking: legacyNonCooking,
    });
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('slot_updated', {
          type: 'slot_updated',
          revision: slotUpdate.revision ?? 1,
          ...wireFields,
          plan,
        }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `week_updated` event after the initial
 * `connected` snapshot. Use this to simulate a full week snapshot push
 * (e.g. after lock, voting open, or move).
 *
 * Returns a `triggerWeekUpdated` function. Call it *after* `page.goto()`
 * and after a stable element is visible — this guarantees useScheduleStream
 * is mounted and `window.__sseSource` is set before the event fires,
 * eliminating the mount-race that caused flaky failures on CI.
 *
 * @param page - Playwright Page instance
 * @param schedule - The full ScheduleDays snapshot to push
 * @returns triggerWeekUpdated - call after page navigation to fire the event
 */
export async function mockSseWithWeekUpdate(
  page: Page,
  schedule: ScheduleDays
): Promise<{ triggerWeekUpdated: () => Promise<void> }> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([buildConnectedEvent()]),
    });
  });

  const triggerWeekUpdated = async () => {
    const payloadSchedule = syncSchedulePlans({
      ...schedule,
      revision: schedule.revision ?? 1,
      days: schedule.days?.map((day) => syncDayPlan({ ...day })),
    });
    await page.evaluate(
      (sched) => {
        const source = (window as unknown as Record<string, EventSource>).__sseSource;
        if (!source) throw new Error('__sseSource not found — useScheduleStream not mounted yet');
        const event = new MessageEvent('week_updated', {
          data: JSON.stringify({ type: 'week_updated', schedule: sched }),
        });
        source.dispatchEvent(event);
      },
      payloadSchedule as unknown as Record<string, unknown>
    );
  };

  return { triggerWeekUpdated };
}

/**
 * Mocks the SSE stream to emit a `fill_the_gap_invalidated` event after the
 * initial `connected` snapshot. Use this to simulate a recipe being assigned
 * or removed, invalidating any open Quick Find modal's suggestion list.
 *
 * @param page - Playwright Page instance
 * @param weekOffset - The week offset that was invalidated (defaults to 0)
 */
export async function mockSseWithFillTheGapInvalidated(page: Page, weekOffset = 0): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('fill_the_gap_invalidated', {
          type: 'fill_the_gap_invalidated',
          weekOffset,
          weekStartDate: builders.scheduleDays(weekOffset).weekStartDate,
        }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `recipe_ready` event after the initial
 * `connected` snapshot. Use this to simulate a GOTO recipe synthesis
 * completing — replaces the polling-based GOTO status check.
 *
 * The `connected` event is emitted first so the store is seeded before the
 * `recipe_ready` event arrives. Both frames are sent in a single body string
 * (BS-10: route.fulfill() closes the connection; EventSource reconnects, but
 * the UI state is already set from the first connection's events).
 *
 * @param page     - Playwright Page instance
 * @param recipeId - The recipe ID that has finished synthesis
 * @param readSchedule - Reads current saved state for each connection, including reconnects
 */
export async function mockSseWithRecipeReady(
  page: Page,
  recipeId: string,
  readSchedule: () => ScheduleDays = buildDefaultConnectedSchedule
): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(readSchedule()),
        buildSseFrame('recipe_ready', { type: 'recipe_ready', recipeId }),
      ]),
    });
  });
}

/**
 * Mocks the SSE stream to emit a `vote_updated` event after the initial
 * `connected` snapshot. Use this to simulate a family member voting on a
 * discovery recipe — triggers `hasFamilyInterest` update and re-ranking in
 * `discoveryStore.applyVoteUpdate`.
 *
 * @param page      - Playwright Page instance
 * @param recipeId  - The recipe ID that received the vote
 * @param voteCount - The new total vote count for the recipe
 */
export async function mockSseWithVoteUpdated(
  page: Page,
  recipeId: string,
  voteCount: number
): Promise<void> {
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: {
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      },
      body: buildSseBody([
        buildConnectedEvent(),
        buildSseFrame('vote_updated', { type: 'vote_updated', recipeId, voteCount }),
      ]),
    });
  });
}

/**
 * Hold a native SSE response until the caller has observed the loaded checklist.
 * The schedule GET owns initial state in this fixture; an unrelated empty
 * connected snapshot would overwrite its rows. Deliver one grocery frame only,
 * then answer reconnects with 204 so the finite response cannot replay state.
 */
export async function mockSseWithGroceryUpdated(
  page: Page,
  weekOffset: number,
  groceryState: Record<string, boolean>,
  groceryItems: GroceryLineItemDto[]
): Promise<{ triggerGroceryUpdated: () => Promise<void> }> {
  let requested!: (route: Route) => void;
  const streamRequested = new Promise<Route>((resolve) => {
    requested = resolve;
  });
  let claimed = false;
  await page.route(/\/(?:backend\/)?api\/stream/, async (route) => {
    if (claimed) return route.fulfill({ status: 204 });
    claimed = true;
    requested(route);
  });
  return {
    triggerGroceryUpdated: async () => {
      const route = await streamRequested;
      await route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        headers: {
          'Cache-Control': 'no-cache',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        },
        body: buildSseFrame('grocery_updated', {
          type: 'grocery_updated',
          weekOffset,
          weekStartDate: builders.scheduleDays(weekOffset).weekStartDate,
          groceryState,
          groceryListVersion: '2',
          groceryItems,
        }),
      });
    },
  };
}
