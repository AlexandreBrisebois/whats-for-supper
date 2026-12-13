import type {
  MoveHostingDisplacedDto,
  SupperPlanDto,
} from '../../../../src/lib/api/generated/models/index';
import type { MockCommonContext } from '../../context';
import type { MockScheduleEntry } from '../../schedule/state';
import { dayRecipe } from '../../schedule/plans';

export interface MoveDateValidationError {
  status: number;
  code: string;
  message: string;
}

export interface PendingTomorrowMove {
  landingDate: string;
  movableChain: Array<{ fromDate: string; toDate: string; entry: MockScheduleEntry }>;
  displacedEntry: MockScheduleEntry;
}

export interface PendingNextWeekMove {
  destDate: string;
  movedEntry: MockScheduleEntry;
}

export interface DisplacedPlanResult {
  displacedDestinationDate: string | null;
  changedDates: Set<string>;
  pendingTomorrow: PendingTomorrowMove | null;
  pendingNextWeek: PendingNextWeekMove | null;
}

export function parseDisplacedInput(
  raw: unknown
):
  | { ok: true; value: MoveHostingDisplacedDto | null }
  | { ok: false; error: MoveDateValidationError } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  if (typeof raw !== 'object') {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_DISPLACED',
        message: 'Invalid displaced supper instruction.',
      },
    };
  }
  const rawDisplaced = raw as Record<string, unknown>;
  if (
    rawDisplaced.action !== 'tomorrow' &&
    rawDisplaced.action !== 'next_week' &&
    rawDisplaced.action !== 'drop'
  ) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_DISPLACED',
        message: "Displaced action must be 'tomorrow', 'next_week', or 'drop'.",
      },
    };
  }
  if (
    rawDisplaced.expectedPlanToken !== undefined &&
    rawDisplaced.expectedPlanToken !== null &&
    (typeof rawDisplaced.expectedPlanToken !== 'string' ||
      !/^v1\.[A-Za-z0-9_-]{43}$/.test(rawDisplaced.expectedPlanToken))
  ) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_PLAN_TOKEN',
        message: 'Invalid expectedPlanToken.',
      },
    };
  }
  if (
    rawDisplaced.cookedDisposition !== undefined &&
    rawDisplaced.cookedDisposition !== null &&
    rawDisplaced.cookedDisposition !== 'reset' &&
    rawDisplaced.cookedDisposition !== 'preserve'
  ) {
    return {
      ok: false,
      error: {
        status: 400,
        code: 'INVALID_COOKED_DISPOSITION',
        message: "cookedDisposition must be 'reset' or 'preserve'.",
      },
    };
  }
  return {
    ok: true,
    value: {
      action: rawDisplaced.action,
      expectedPlanToken: (rawDisplaced.expectedPlanToken as string | null | undefined) ?? null,
      cookedDisposition:
        (rawDisplaced.cookedDisposition as
          MoveHostingDisplacedDto['cookedDisposition'] | undefined) ?? null,
    },
  };
}

export function planDisplacedSupperMove(
  ctx: MockCommonContext,
  oldDate: string | null,
  newDate: string,
  targetOccupied: boolean,
  targetEntry: MockScheduleEntry | undefined,
  displacedInput: MoveHostingDisplacedDto | null
): { ok: true; plan: DisplacedPlanResult } | { ok: false; error: MoveDateValidationError } {
  const isAnchoredForDisplaced = (d: string): boolean => {
    if (oldDate !== null && d === oldDate) return false;
    if (d === newDate) return true;
    return ctx.isAnchoredScheduleDate(d);
  };
  const isOccupiedForDisplaced = (d: string): boolean => {
    if (oldDate !== null && d === oldDate) return false;
    if (d === newDate) return true;
    return ctx.scheduleEntries.has(d) || ctx.isActiveHostingDate(d);
  };

  let displacedDestinationDate: string | null = null;
  const changedDates = new Set<string>(oldDate !== null ? [oldDate, newDate] : [newDate]);
  let pendingTomorrow: PendingTomorrowMove | null = null;
  let pendingNextWeek: PendingNextWeekMove | null = null;

  if (targetOccupied && targetEntry && displacedInput) {
    if (displacedInput.action === 'tomorrow') {
      let cursor = ctx.addDays(newDate, 1);
      while (isAnchoredForDisplaced(cursor)) {
        cursor = ctx.addDays(cursor, 1);
      }
      const landingDate = cursor;
      const movableChain: Array<{
        fromDate: string;
        toDate: string;
        entry: MockScheduleEntry;
      }> = [];
      let scan = landingDate;
      while (
        (oldDate === null || scan !== oldDate) &&
        ctx.scheduleEntries.has(scan) &&
        ctx.scheduleEntries.get(scan)?.plan?.kind !== 'empty' &&
        !isAnchoredForDisplaced(scan)
      ) {
        const entry = ctx.scheduleEntries.get(scan)!;
        let nextSlot = ctx.addDays(scan, 1);
        while (isAnchoredForDisplaced(nextSlot)) {
          nextSlot = ctx.addDays(nextSlot, 1);
        }
        movableChain.push({ fromDate: scan, toDate: nextSlot, entry });
        scan = nextSlot;
      }
      const displacedHasRecipe = dayRecipe(targetEntry) != null;
      if (
        targetEntry.status === 4 ||
        (displacedHasRecipe && targetEntry.status === 2) ||
        movableChain.some((step) => step.entry.status === 2 || step.entry.status === 4)
      ) {
        return {
          ok: false,
          error: {
            status: 409,
            code: 'DISPLACED_BLOCKED',
            message:
              'A cooked or awaiting-consensus meal blocks moving the displaced supper to tomorrow.',
          },
        };
      }
      displacedDestinationDate = landingDate;
      pendingTomorrow = {
        landingDate,
        movableChain,
        displacedEntry: targetEntry,
      };
      changedDates.add(landingDate);
      for (const step of movableChain) {
        changedDates.add(step.fromDate);
        changedDates.add(step.toDate);
      }
    } else if (displacedInput.action === 'next_week') {
      if (targetEntry.status === 4) {
        return {
          ok: false,
          error: {
            status: 409,
            code: 'DISPLACED_BLOCKED',
            message: 'Meals awaiting consensus cannot be deferred.',
          },
        };
      }
      let dest = ctx.addDays(ctx.mondayOf(newDate), 7);
      while (isOccupiedForDisplaced(dest)) {
        dest = ctx.addDays(dest, 1);
      }
      let movedEntry: MockScheduleEntry;
      if (targetEntry.plan?.kind === 'meal') {
        const wasCooked = targetEntry.status === 2;
        const sourceDishes: Array<{ role: string; recipe: any; preparation?: any }> = Array.isArray(
          (targetEntry.plan as any).dishes
        )
          ? (targetEntry.plan as any).dishes
          : [];
        const hasAnyPrepared = wasCooked || sourceDishes.some((dish) => dish.preparation != null);
        const preservePrepared = hasAnyPrepared && displacedInput.cookedDisposition === 'preserve';
        const preserveCooked = wasCooked && preservePrepared;
        movedEntry = {
          plan: {
            kind: 'meal',
            dishes: sourceDishes.map((dish) => ({
              ...dish,
              preparation: preservePrepared ? (dish.preparation ?? null) : null,
            })),
          } as SupperPlanDto,
          status: preserveCooked ? 2 : 0,
          ...(preserveCooked && targetEntry.preparation
            ? { preparation: targetEntry.preparation }
            : {}),
        };
      } else {
        movedEntry = {
          plan: structuredClone(targetEntry.plan),
          status: targetEntry.status,
        };
      }
      if (ctx.entryIds.has(targetEntry)) {
        ctx.entryIds.set(movedEntry, ctx.entryIds.get(targetEntry)!);
      }
      displacedDestinationDate = dest;
      pendingNextWeek = { destDate: dest, movedEntry };
      changedDates.add(dest);
    } else if (displacedInput.action === 'drop') {
      displacedDestinationDate = null;
    }
  }

  return {
    ok: true,
    plan: {
      displacedDestinationDate,
      changedDates,
      pendingTomorrow,
      pendingNextWeek,
    },
  };
}

export function computeAffectedWeekOffsets(
  ctx: MockCommonContext,
  changedDateList: string[],
  refMonday: string
): number[] {
  return [
    ...new Set(
      changedDateList.map((d) =>
        Math.round(
          (Date.parse(`${ctx.mondayOf(d)}T00:00:00Z`) - Date.parse(`${refMonday}T00:00:00Z`)) /
            (7 * 86400000)
        )
      )
    ),
  ].sort((a, b) => a - b);
}
