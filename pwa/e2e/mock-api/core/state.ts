import type { Route } from '@playwright/test';
import type { CalendarContext } from '../../../src/lib/deployment-calendar';
import { builders, toDateStr } from '../../../src/testing/builders';
import type { MockCommonContext } from '../context';

export interface MockCoreState {
  scheduleCalendar: CalendarContext;
  generation: () => string | undefined;
  fulfill: (route: Route, options: Parameters<Route['fulfill']>[0]) => ReturnType<Route['fulfill']>;
  addDays: (date: string, days: number) => string;
  mondayOf: (date: string) => string;
  droppedNotification: (error: unknown) => boolean;
}

export function createCoreState(ctx: MockCommonContext): MockCoreState {
  const scheduleCalendar = ctx.calendarContext ?? builders.deploymentCalendar();

  return {
    scheduleCalendar,

    generation: () =>
      ctx.recoveryOptions.demoMode
        ? (ctx.recoveryOptions.demoGeneration?.() ?? '00000000-0000-0000-0000-000000000000')
        : undefined,

    fulfill: (route: Route, options: Parameters<Route['fulfill']>[0]) => {
      const gen = ctx.generation();
      return route.fulfill({
        ...options,
        headers: {
          ...options?.headers,
          ...(gen ? { 'X-Demo-Generation': gen } : {}),
        },
      });
    },

    addDays: (date: string, days: number) =>
      toDateStr(new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000)),

    mondayOf: (date: string): string => {
      const d = new Date(`${date}T00:00:00Z`);
      const dayOfWeek = (d.getUTCDay() + 6) % 7;
      return ctx.addDays(date, -dayOfWeek);
    },

    droppedNotification: (error: unknown) => {
      const message =
        error instanceof Error ? (error.message.split('\n', 1)[0] ?? '').replace(/\.$/, '') : '';
      return (
        message ===
          'page.evaluate: Execution context was destroyed, most likely because of a navigation' ||
        message === 'page.evaluate: Target page, context or browser has been closed'
      );
    },
  };
}
