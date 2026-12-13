import { createHash } from 'node:crypto';
import { builders, toDateStr } from '../../../src/testing/builders';
import { MOCK_IDS } from '../../../src/testing/mock-ids';
import { dayRecipe, dayAllRecipes } from './plans';
import type { MockExtra } from '../grocery/state';
import type { MockCommonContext } from '../context';
import type { ScheduleDays, SupperPlanDto } from '../../../src/lib/api/generated/models/index';

export type MockScheduleEntry = {
  plan: SupperPlanDto;
  status: number;
  preparation?: any;
};

export interface MockScheduleState {
  scheduleEntries: Map<string, MockScheduleEntry>;
  entryIds: WeakMap<object, number>;
  entrySequence: number;
  weekStatuses: Map<string, number>;
  scheduleRevision: number;
  entryOccurrenceId: (entry: object) => string;
  removalToken: (date: string, entry: object) => string;
  readReference: (url: URL) => string | null;
  isActiveHostingDate: (date: string) => boolean;
  isAnchoredScheduleDate: (date: string) => boolean;
  makeSchedule: (
    weekOffset: number,
    reference: string
  ) => ReturnType<typeof builders.scheduleDays> &
    Pick<ScheduleDays, 'groceryRefresh' | 'groceryItems'>;
  emitSchedule: (weekOffset: number, reference: string) => Promise<void>;
}

export function createScheduleState(ctx: MockCommonContext): MockScheduleState {
  const { page } = ctx;
  const scheduleEntries = new Map<string, MockScheduleEntry>();
  const entryIds = new WeakMap<object, number>();
  const weekStatuses = new Map<string, number>();

  return {
    scheduleEntries,
    entryIds,
    entrySequence: 0,
    weekStatuses,
    scheduleRevision: 0,

    entryOccurrenceId: (entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++ctx.entrySequence);
      return `${MOCK_IDS.SUPPER_OCCURRENCE.slice(0, -6)}${String(entryIds.get(entry)).padStart(6, '0')}`;
    },

    removalToken: (date: string, entry: object) => {
      if (!entryIds.has(entry)) entryIds.set(entry, ++ctx.entrySequence);
      return (
        'v1.' +
        createHash('sha256')
          .update(JSON.stringify({ date, id: entryIds.get(entry), entry }))
          .digest('base64url')
      );
    },

    readReference: (url: URL): string | null => {
      const reference =
        url.searchParams.get('referenceWeekStartDate') ??
        ctx.scheduleCalendar.referenceWeekStartDate;
      const date = new Date(`${reference}T00:00:00Z`);
      return /^\d{4}-\d{2}-\d{2}$/.test(reference) &&
        Number.isFinite(date.getTime()) &&
        toDateStr(date) === reference &&
        date.getUTCDay() === 1
        ? reference
        : null;
    },

    isActiveHostingDate: (date: string): boolean => {
      const entry = scheduleEntries.get(date);
      if (entry?.plan?.kind === 'hosting') return true;
      return [...ctx.hostingOccasions.values()].some(
        (occ) => occ.supperDate === date && occ.status !== 'cancelled'
      );
    },

    isAnchoredScheduleDate: (date: string): boolean => {
      if (ctx.isActiveHostingDate(date)) return true;
      const entry = scheduleEntries.get(date);
      if (!entry) return false;
      if (entry.plan?.kind === 'notCooking' || entry.plan?.kind === 'mystery') return true;
      if (entry.status === 3 && !dayRecipe(entry)) return true;
      return false;
    },

    makeSchedule: (weekOffset: number, reference: string) => {
      const schedule: ReturnType<typeof builders.scheduleDays> &
        Pick<ScheduleDays, 'groceryRefresh' | 'groceryItems'> = builders.scheduleDays(
        weekOffset,
        {
          ...ctx.scheduleCalendar,
          referenceWeekStartDate: reference,
        },
        ctx.scheduleRevision
      );
      schedule.groceryState = { ...(ctx.groceryChecks.get(schedule.weekStartDate) ?? {}) };
      schedule.status = weekStatuses.get(schedule.weekStartDate) ?? 0;
      schedule.locked = schedule.status === 2;
      schedule.votingRoundId =
        ctx.roundIds.get(schedule.weekStartDate) ??
        ctx.closeReceipts.get(schedule.weekStartDate) ??
        (!ctx.activeRoundWeek || ctx.activeRoundWeek === schedule.weekStartDate
          ? ctx.activeRoundId
          : null);
      for (const day of schedule.days) {
        const entry = scheduleEntries.get(day.date);
        if (entry)
          Object.assign(day, {
            plan: entry.plan,
            status: entry.status,
            preparation: entry.preparation ?? null,
            removalToken: ctx.removalToken(day.date, entry),
            occurrenceId: ctx.entryOccurrenceId(entry),
          });
      }
      schedule.groceryItems = builders
        .groceryItems([
          ...new Set(
            schedule.days.flatMap((day) =>
              dayAllRecipes(day).flatMap((recipe) => recipe.ingredients ?? [])
            )
          ),
        ])
        .map((row) => ({
          ...row,
          recipeIds: [
            ...new Set(
              schedule.days.flatMap((day) =>
                dayAllRecipes(day).flatMap((recipe) =>
                  recipe.id && recipe.ingredients?.includes(row.displayName) ? [recipe.id] : []
                )
              )
            ),
          ],
        }));
      const selectedMonday = ctx.addDays(reference, weekOffset * 7);
      const currentMonday = ctx.scheduleCalendar.currentWeekStartDate;
      (schedule as typeof schedule & { groceryExtras: MockExtra[] }).groceryExtras = [
        ...ctx.groceryExtras.values(),
      ]
        .filter((extra) => {
          if (extra.removed) return false;
          if (selectedMonday === currentMonday)
            return extra.occurrenceWeekStartDate === currentMonday;
          if (selectedMonday > currentMonday)
            return extra.occurrenceWeekStartDate === currentMonday && !extra.checked;
          return extra.occurrenceWeekStartDate === selectedMonday;
        })
        .map((extra) => ({
          ...extra,
          readOnly: selectedMonday < currentMonday,
        })) as any;
      return schedule;
    },

    emitSchedule: async (weekOffset: number, reference: string) => {
      const schedule = ctx.makeSchedule(weekOffset, reference);
      ctx.servingMock.decorateSchedule(schedule);
      try {
        await page.evaluate((schedule) => {
          const source = (window as any).__sseSource as EventSource | undefined;
          source?.dispatchEvent(
            new MessageEvent('week_updated', {
              data: JSON.stringify({ type: 'week_updated', schedule }),
            })
          );
        }, schedule);
      } catch (error) {
        if (!ctx.droppedNotification(error)) throw error;
      }
      if (!ctx.activeRoundWeek || ctx.activeRoundWeek === ctx.addDays(reference, weekOffset * 7))
        await ctx.emitSession();
    },
  };
}
