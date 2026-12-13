import { createGroceryRowState } from './row-state';
import type { MockCommonContext } from '../context';

export type MockExtra = {
  id: string;
  lineageId: string;
  name: string;
  normalizedKey: string;
  grocerySection: string;
  checked: boolean;
  occurrenceWeekStartDate: string;
  readOnly: boolean;
  source: string;
  version: number;
  removed?: boolean;
};

export interface MockGroceryState {
  groceryChecks: Map<string, Record<string, boolean>>;
  groceryRows: ReturnType<typeof createGroceryRowState>;
  groceryExtras: Map<string, MockExtra>;
  extraSubmissions: Map<string, { id: string; name: string; week: string }>;
  extraHistory: string[];
  emitExtras: () => Promise<void>;
  processGroceryWrite: (operation: () => Promise<void>) => Promise<void>;
}

export function createGroceryState(ctx: MockCommonContext): MockGroceryState {
  const { page } = ctx;
  const groceryChecks = new Map<string, Record<string, boolean>>();
  const groceryRows = createGroceryRowState(groceryChecks);
  const groceryExtras = new Map<string, MockExtra>();
  const extraSubmissions = new Map<string, { id: string; name: string; week: string }>();
  const extraHistory: string[] = [];

  let groceryWrites = Promise.resolve();

  return {
    groceryChecks,
    groceryRows,
    groceryExtras,
    extraSubmissions,
    extraHistory,

    emitExtras: async () => {
      const weekStartDate = ctx.scheduleCalendar.currentWeekStartDate;
      const visible = [...groceryExtras.values()].filter((extra) => !extra.removed);
      try {
        await page.evaluate(
          ({ week, extras }) => {
            const source = (window as any).__sseSource as EventSource | undefined;
            source?.dispatchEvent(
              new MessageEvent('grocery_extras_updated', {
                data: JSON.stringify({
                  type: 'grocery_extras_updated',
                  weekStartDate: week,
                  groceryExtras: extras,
                }),
              })
            );
          },
          { week: weekStartDate, extras: visible }
        );
      } catch (error) {
        if (!ctx.droppedNotification(error)) throw error;
      }
    },

    processGroceryWrite: (operation: () => Promise<void>) => {
      const next = groceryWrites.then(operation);
      groceryWrites = next.catch(() => {});
      return next;
    },
  };
}
