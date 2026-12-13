import type { Page, Route } from '@playwright/test';
import type {
  GroceryLineItemDto,
  ScheduleDays,
  ScheduleRecipeDto,
  SupperPlanDto,
} from '../../src/lib/api/generated/models/index';
import { builders, deriveSupperPlan } from '../../src/testing/builders';
import { planHeadlineRecipe, syncDayPlan, syncSchedulePlans } from './schedule/plans';

export function buildSseFrame(eventType: string, payload: object): string {
  return `event: ${eventType}\ndata: ${JSON.stringify(payload)}\n\n`;
}

export function buildSseBody(frames: string[]): string {
  return frames.join('');
}

function buildDefaultConnectedSchedule(): ScheduleDays {
  return builders.scheduleDays() as unknown as ScheduleDays;
}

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
