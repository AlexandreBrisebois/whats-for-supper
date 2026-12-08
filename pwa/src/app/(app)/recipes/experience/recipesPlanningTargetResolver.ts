import {
  calendarAnchorIsFresh,
  CalendarUnavailableError,
  loadCalendarSnapshot,
} from '@/lib/deployment-calendar';
import {
  findFirstOpenPlannerSlot,
  getPlannerSlot,
  type PlannerSlot,
} from '@/lib/planner/slotAssignment';
import { t } from '@/locales';

export type CalendarSnapshot = Awaited<ReturnType<typeof loadCalendarSnapshot>>;

export type AutomaticCalendarCache = Pick<CalendarSnapshot, 'calendar' | 'anchor'> | null;

/**
 * Loads the deployment calendar snapshot for automatic target resolution,
 * rejecting stale anchors or backwards clock/date regressions.
 */
export async function readAutomaticCalendarSnapshot(cacheRef: {
  current: AutomaticCalendarCache;
}): Promise<CalendarSnapshot> {
  const snapshot = await loadCalendarSnapshot();
  const previous = cacheRef.current;
  if (previous?.calendar.timeZone === snapshot.calendar.timeZone) {
    if (
      snapshot.calendar.today < previous.calendar.today ||
      (!calendarAnchorIsFresh(previous.anchor) &&
        snapshot.calendar.today === previous.calendar.today)
    ) {
      throw new CalendarUnavailableError();
    }
    if (
      Date.parse(snapshot.calendar.capturedAtUtc) <= Date.parse(previous.calendar.capturedAtUtc)
    ) {
      snapshot.anchor = previous.anchor;
    }
  }
  if (!calendarAnchorIsFresh(snapshot.anchor)) {
    throw new CalendarUnavailableError();
  }
  cacheRef.current = { calendar: snapshot.calendar, anchor: snapshot.anchor };
  return snapshot;
}

export interface ResolveTargetSlotParams {
  chosenTarget: PlannerSlot | null;
  hasPlanningTarget: boolean;
  validTarget: boolean;
  targetWeek: number;
  targetDay: number;
  suppliedReference: string | null | undefined;
  referenceWeekStartDate: string;
}

/**
 * Resolves the concrete planner slot for a recipe detail action from either
 * the user-chosen slot, an explicit URL planning target, or the first open slot.
 */
export async function resolveTargetSlot({
  chosenTarget,
  hasPlanningTarget,
  validTarget,
  targetWeek,
  targetDay,
  suppliedReference,
  referenceWeekStartDate,
}: ResolveTargetSlotParams): Promise<PlannerSlot> {
  if (hasPlanningTarget && !validTarget && !chosenTarget) {
    throw new Error(
      t(
        'recipes.invalidPlanningDay',
        'Invalid planning day. Choose a day in Planner and try again.'
      )
    );
  }

  let slot: PlannerSlot | null;
  if (chosenTarget) {
    slot = await getPlannerSlot(
      chosenTarget.weekOffset,
      chosenTarget.dayIndex,
      chosenTarget.referenceWeekStartDate
    );
  } else if (hasPlanningTarget) {
    slot = await getPlannerSlot(targetWeek, targetDay, suppliedReference ?? referenceWeekStartDate);
  } else {
    const candidate = await findFirstOpenPlannerSlot(0, 0, 520, referenceWeekStartDate);
    if (!candidate) {
      throw new Error(
        t('recipes.noOpenDay', 'No open supper found. Choose a day to review your plan.')
      );
    }
    slot = await getPlannerSlot(
      candidate.weekOffset,
      candidate.dayIndex,
      candidate.referenceWeekStartDate
    );
  }

  if (!slot) {
    throw new Error(
      t('recipes.checkPlanFailed', 'Could not confirm this meal. Retry check before saving.')
    );
  }

  return slot;
}
