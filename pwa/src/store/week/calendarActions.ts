import {
  CALENDAR_ERROR,
  CalendarUnavailableError,
  absoluteMonday,
  anchorCalendar,
  calendarAnchorIsFresh,
  calendarTime,
  loadCalendarSnapshot,
  readCalendar,
} from '@/lib/deployment-calendar';
import { getSchedule, getSmartDefaults } from '@/lib/api/planner';
import { useDiscoveryStore } from '@/store/discoveryStore';
import type { WeekMutationCoordinator } from './mutationCoordinator';
import {
  buildPinnedDays,
  buildScheduleDays,
  hasPendingMutationsForWeek,
  isStaleRevision,
  nextRevision,
  reconcileExtras,
} from './projections';
import type { WeekState, WeekStoreGet, WeekStoreSet } from './types';

export function createCalendarActions(
  set: WeekStoreSet,
  get: WeekStoreGet,
  coord: WeekMutationCoordinator
): Pick<
  WeekState,
  | 'calendarIsFresh'
  | 'invalidateCalendar'
  | 'ensureCalendar'
  | 'retryCalendarAction'
  | 'hydrateFromBootstrap'
  | 'resetRevisionBaseline'
  | 'init'
  | 'sync'
  | 'syncToday'
> {
  return {
    // ── Shared Calendar Actions ──────────────────────────────────────────────
    calendarIsFresh: () => get().calendar !== null && calendarAnchorIsFresh(get().calendarAnchor),

    invalidateCalendar() {
      set((state) => ({ calendarAnchor: null, calendarVersion: state.calendarVersion + 1 }));
      coord.setCalendarRefresh(null);
    },

    ensureCalendar(force = false) {
      if (!force && get().calendarIsFresh()) return Promise.resolve(get().calendar!);
      const existingRefresh = coord.getCalendarRefresh();
      if (existingRefresh) return existingRefresh;
      const version = get().calendarVersion;
      const pending = loadCalendarSnapshot()
        .then((snapshot) => {
          if (version !== get().calendarVersion) {
            if (get().calendarIsFresh()) return get().calendar!;
            throw new CalendarUnavailableError();
          }
          if (!calendarAnchorIsFresh(snapshot.anchor)) throw new CalendarUnavailableError();
          if (!coord.acceptCalendarContext(snapshot.calendar, snapshot.anchor, snapshot.schedule)) {
            if (get().calendarIsFresh()) return get().calendar!;
            throw new CalendarUnavailableError();
          }
          return get().calendar!;
        })
        .catch((error) => {
          set({ calendarError: CALENDAR_ERROR });
          throw error instanceof CalendarUnavailableError
            ? error
            : new CalendarUnavailableError(error);
        })
        .finally(() => {
          if (coord.getCalendarRefresh() === pending) coord.setCalendarRefresh(null);
        });
      coord.setCalendarRefresh(pending);
      return pending;
    },

    async retryCalendarAction() {
      const pending = get().pendingCalendarAction;
      if (pending?.kind === 'assign') {
        get().assignTonightRecipe(pending.recipe);
        return;
      }
      if (pending?.kind === 'order_in') {
        get().markOrderedIn();
        return;
      }
      try {
        await get().ensureCalendar();
        set({ calendarError: null });
      } catch {
        // Error notice stays visible
      }
    },

    // ── Bootstrap & Demo Reset ────────────────────────────────────────────────
    hydrateFromBootstrap(week, calendarStarted, calendarReceived) {
      const context = readCalendar(week.calendar);
      const started = calendarStarted ?? calendarTime.elapsed();
      const received = calendarReceived ?? started;
      const anchor = context ? anchorCalendar(context, started, received) : null;

      if (isStaleRevision(week.revision, get().acceptedRevision)) {
        if (context && anchor) coord.acceptCalendarContext(context, anchor, null);
        set({ isLoading: false });
        return;
      }

      if (context && anchor) {
        coord.acceptCalendarContext(context, anchor, week);
      }

      const monday = absoluteMonday(week.weekStartDate);
      if (monday && get().weekOffset === 0) {
        if (Array.isArray(week.groceryExtras)) {
          set({
            groceryExtras: reconcileExtras(
              get().groceryExtras,
              week.groceryExtras,
              get().pendingGroceryExtraIds,
              monday,
              context?.currentWeekStartDate ?? monday
            ),
          });
        }
        get().applySnapshot(week);
      }
      set({ isLoading: false });
    },

    resetRevisionBaseline(generation) {
      set({
        acceptedRevision: 0,
        deferredWeekSnapshot: null,
        pendingMutations: {},
        ...(generation !== undefined ? { demoGeneration: generation ?? null } : {}),
      });
    },

    // ── init ──────────────────────────────────────────────────────────────────
    async init(weekOffset, referenceWeekStartDate) {
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const frame = coord.nextLoadingFrame();
      const initialStatus = get().status;
      const initialRound = get().votingRoundId;
      const initialSession = useDiscoveryStore.getState().session;
      set({ weekOffset, isLoading: true });
      try {
        const started = calendarTime.elapsed();
        const scheduleData = await getSchedule(weekOffset, referenceWeekStartDate);
        const received = calendarTime.elapsed();

        if (get().weekOffset !== weekOffset || !coord.isLoadingFrame(frame)) return;

        if (!scheduleData) {
          set({ isLoading: false });
          return;
        }

        if (isStaleRevision(scheduleData.revision, get().acceptedRevision)) {
          set({ isLoading: false });
          return;
        }

        const calendar = readCalendar(scheduleData.calendar);
        const weekStartDate = absoluteMonday(scheduleData.weekStartDate);
        if (!calendar || !weekStartDate) return;
        if (
          get().calendar?.timeZone === calendar.timeZone &&
          get().calendar!.today > calendar.today
        )
          return;
        const status = (scheduleData.status ?? 0) as 0 | 1 | 2;

        const candidateDefaults =
          status === 1 ? await getSmartDefaults(weekOffset, calendar.referenceWeekStartDate) : null;
        const defaultsData =
          candidateDefaults && absoluteMonday(candidateDefaults.weekStartDate) === weekStartDate
            ? candidateDefaults
            : null;
        if (candidateDefaults && !absoluteMonday(candidateDefaults.weekStartDate))
          void get().sync();

        if (get().weekOffset !== weekOffset || !coord.isLoadingFrame(frame)) return;
        if (isStaleRevision(scheduleData.revision, get().acceptedRevision)) return;

        const session = useDiscoveryStore.getState().session;
        if (
          (get().status !== initialStatus && get().status !== status) ||
          (get().votingRoundId !== initialRound &&
            get().votingRoundId !== (scheduleData.votingRoundId ?? null)) ||
          (session !== initialSession &&
            status === 1 &&
            session &&
            (session.phase === 'unowned' || session.roundId !== scheduleData.votingRoundId))
        )
          return;

        const mergedDays = buildScheduleDays(
          scheduleData,
          defaultsData ?? undefined,
          get().schedule
        );

        const nextRev = nextRevision(scheduleData.revision, get().acceptedRevision);
        const anchor = anchorCalendar(calendar, started, received);
        coord.acceptCalendarContext(calendar, anchor, scheduleData);

        set({
          calendar,
          weekStartDate,
          acceptedRevision: nextRev,
          votingRoundId: scheduleData.votingRoundId ?? null,
          schedule: mergedDays,
          groceryExtras: reconcileExtras(
            get().groceryExtras,
            scheduleData.groceryExtras ?? [],
            get().pendingGroceryExtraIds,
            weekStartDate,
            calendar.currentWeekStartDate
          ),
          status,
          lastSyncedAt: calendarTime.instant(),
          isLoading: false,
        });
        get().applyGrocerySnapshot(scheduleData, { expectedPresentationEpoch });
      } catch {
        // Existing initialization failure leaves the current schedule available.
      } finally {
        if (coord.isLoadingFrame(frame) && get().weekOffset === weekOffset)
          set({ isLoading: false });
      }
    },
    // ── sync (displayed week) ─────────────────────────────────────────────────
    async sync() {
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const { weekOffset, calendar, weekStartDate } = get();
      const initialStatus = get().status;
      const initialSession = useDiscoveryStore.getState().session;
      const initialRound = get().votingRoundId;
      set({ isLoading: true });
      try {
        const started = calendarTime.elapsed();
        const data = await getSchedule(weekOffset, calendar?.referenceWeekStartDate);
        const received = calendarTime.elapsed();
        if (
          !data ||
          isStaleRevision(data.revision, get().acceptedRevision) ||
          get().weekOffset !== weekOffset ||
          get().weekStartDate !== weekStartDate ||
          (get().status !== initialStatus && get().status !== data.status) ||
          (get().votingRoundId !== initialRound &&
            get().votingRoundId !== (data.votingRoundId ?? null))
        )
          return;
        const monday = absoluteMonday(data.weekStartDate);
        const context = readCalendar(data.calendar);
        if (!monday || !context || (weekStartDate && monday !== weekStartDate)) return;
        if (get().calendar?.timeZone === context.timeZone && get().calendar!.today > context.today)
          return;

        const nextRev = nextRevision(data.revision, get().acceptedRevision);
        const anchor = anchorCalendar(context, started, received);
        coord.acceptCalendarContext(context, anchor, null);

        set({
          calendar: context,
          calendarAnchor: anchor,
          weekStartDate: monday,
          acceptedRevision: nextRev,
          votingRoundId: data.votingRoundId ?? null,
          groceryExtras: reconcileExtras(
            get().groceryExtras,
            data.groceryExtras ?? [],
            get().pendingGroceryExtraIds,
            monday,
            context.currentWeekStartDate
          ),
        });
        get().applyGrocerySnapshot(data, { expectedPresentationEpoch });

        const hasPendingForMonday = hasPendingMutationsForWeek(get().pendingMutations, monday);
        const status = ((data as any).status ?? 0) as 0 | 1 | 2;

        if (!hasPendingForMonday) {
          const defaultsData =
            status === 1
              ? await getSmartDefaults(weekOffset, context.referenceWeekStartDate)
              : undefined;
          const session = useDiscoveryStore.getState().session;
          if (
            isStaleRevision(data.revision, get().acceptedRevision) ||
            get().weekStartDate !== monday ||
            get().votingRoundId !== (data.votingRoundId ?? null) ||
            (get().status !== initialStatus && get().status !== status) ||
            (session !== initialSession &&
              status === 1 &&
              session &&
              (session.phase === 'unowned' || session.roundId !== data.votingRoundId))
          )
            return;
          const defaults =
            defaultsData && absoluteMonday(defaultsData.weekStartDate) === monday
              ? defaultsData
              : undefined;
          const isCurrentWeek = monday === context.currentWeekStartDate;
          set((state) => ({
            schedule: buildScheduleDays(data, defaults, state.schedule),
            status,
            lastSyncedAt: calendarTime.instant(),
            ...(isCurrentWeek
              ? {
                  pinnedCurrentWeek: {
                    weekStartDate: monday,
                    status,
                    locked: Boolean(data.locked),
                    votingRoundId: data.votingRoundId ?? null,
                    days: buildPinnedDays(data, state.pinnedCurrentWeek?.days),
                    revision: nextRevision(data.revision, state.acceptedRevision),
                  },
                }
              : {}),
          }));
        } else {
          set({
            status,
            lastSyncedAt: calendarTime.instant(),
          });
        }
      } catch {
        // silent
      } finally {
        set({ isLoading: false });
      }
    },

    // ── syncToday (reconciles week 0 / pinnedCurrentWeek without shifting Planner offset) ─
    async syncToday(options) {
      const silent = options?.silent === true;
      if (get().weekOffset === 0 && !silent) {
        await get().sync();
        return;
      }
      if (!silent) {
        set({ isLoading: true });
      }
      const version = get().calendarVersion;
      try {
        const snapshot = await loadCalendarSnapshot();
        if (version !== get().calendarVersion) return;
        const schedule = snapshot.schedule;
        if (schedule && isStaleRevision(schedule.revision, get().acceptedRevision)) return;
        if (!coord.acceptCalendarContext(snapshot.calendar, snapshot.anchor, schedule ?? null))
          return;
        const nextCal = snapshot.calendar;
        let todaysEntry = schedule?.days?.find((day) => day.date === nextCal.today);
        let winningSchedule = schedule;
        if (schedule && todaysEntry === undefined) {
          for (const offset of [-1, 1] as const) {
            const adjacent = await getSchedule(offset, nextCal.referenceWeekStartDate);
            if (!adjacent) continue;
            if (isStaleRevision(adjacent.revision, get().acceptedRevision)) continue;
            const match = adjacent.days?.find((day) => day.date === nextCal.today);
            if (match !== undefined) {
              todaysEntry = match;
              winningSchedule = adjacent;
              break;
            }
          }
        }
        if (version !== get().calendarVersion) return;
        const targetMonday =
          absoluteMonday(winningSchedule?.weekStartDate) ?? nextCal.currentWeekStartDate;
        if (
          winningSchedule &&
          !isStaleRevision(winningSchedule.revision, get().acceptedRevision) &&
          !hasPendingMutationsForWeek(get().pendingMutations, targetMonday)
        ) {
          const nextRev = nextRevision(winningSchedule.revision, get().acceptedRevision);
          set((state) => ({
            acceptedRevision: nextRev,
            lastSyncedAt: calendarTime.instant(),
            pinnedCurrentWeek: {
              weekStartDate: targetMonday,
              status: (winningSchedule!.status ?? 0) as 0 | 1 | 2,
              locked: Boolean(winningSchedule!.locked),
              votingRoundId: winningSchedule!.votingRoundId ?? null,
              days: buildPinnedDays(winningSchedule!, state.pinnedCurrentWeek?.days),
              revision: nextRev,
            },
            ...(state.weekStartDate === targetMonday
              ? {
                  schedule: buildScheduleDays(winningSchedule!, undefined, state.schedule),
                }
              : {}),
          }));
        }
      } catch {
        // silent
      } finally {
        if (!silent) {
          set({ isLoading: false });
        }
      }
    },
  };
}
