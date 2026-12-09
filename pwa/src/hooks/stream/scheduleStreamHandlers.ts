import { demoSession } from '@/lib/api/demo-session';
import { absoluteMonday, civilDate, weekOffsetFor } from '@/lib/deployment-calendar';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { useWeekStore } from '@/store/weekStore';
import { parseStreamPayload } from './parseStreamPayload';

export const scheduleStreamHandlers = {
  demo_reset: (e: MessageEvent) => {
    const payload = parseStreamPayload<{ generation?: string | null }>(e);
    if (!payload) return;
    demoSession.observe(payload.generation);
    useWeekStore.getState().resetRevisionBaseline(payload.generation ?? null);
  },

  // Server sends the current week-0 schedule snapshot on every connect or
  // reconnect, stamped with persisted monotonic schedule revision.
  connected: (e: MessageEvent) => {
    useDiscoveryStore.getState().setConnected?.(true);
    const payload = parseStreamPayload<{
      schedule: Parameters<ReturnType<typeof useWeekStore.getState>['applySnapshot']>[0];
      demoGeneration?: string | null;
    }>(e);
    if (!payload) return;
    const { schedule, demoGeneration } = payload;
    demoSession.observe(demoGeneration);
    if (demoSession.resetRequired) return;

    const weekState = useWeekStore.getState();
    if (demoGeneration && weekState.demoGeneration && weekState.demoGeneration !== demoGeneration) {
      weekState.resetRevisionBaseline(demoGeneration);
    } else if (demoGeneration && !weekState.demoGeneration) {
      useWeekStore.setState({ demoGeneration });
    }
    const connectedWeek = absoluteMonday(schedule?.weekStartDate);
    const selectedWeek = absoluteMonday(weekState.weekStartDate);
    weekState.applySnapshot(schedule);
    if (connectedWeek && selectedWeek && connectedWeek !== selectedWeek) {
      void weekState.sync();
    }
  },

  // A single day's slot changed (assign, validate, remove).
  slot_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{
      date: string;
      plan?: Parameters<ReturnType<typeof useWeekStore.getState>['applySlotUpdate']>[0]['plan'];
      status: number;
      occurrenceId?: string;
      preparation?: Parameters<
        ReturnType<typeof useWeekStore.getState>['applySlotUpdate']
      >[0]['preparation'];
      revision?: number;
    }>(e);
    if (!payload) return;

    const { date, plan, status, occurrenceId, preparation, revision } = payload;
    if (!civilDate(date)) {
      void useWeekStore.getState().syncToday();
      return;
    }
    useWeekStore.getState().applySlotUpdate({
      date,
      ...(plan !== undefined ? { plan } : {}),
      status,
      occurrenceId,
      preparation,
      revision,
    });
    useSearchPromotionStore.getState().invalidate();
  },

  // The whole week changed (lock, voting open, move).
  week_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{
      schedule: Parameters<ReturnType<typeof useWeekStore.getState>['applySnapshot']>[0];
    }>(e);
    if (!payload) return;

    const { schedule } = payload;
    const weekStartDate = absoluteMonday(schedule?.weekStartDate);
    if (weekStartDate) {
      const previous = useWeekStore.getState().ingredientProjectionUpdate;
      useWeekStore.setState({
        ingredientProjectionUpdate: { weekStartDate, sequence: (previous?.sequence ?? 0) + 1 },
      });
    }
    useWeekStore.getState().applySnapshot(schedule);
    useSearchPromotionStore.getState().invalidate();
  },

  // A vote was cast or purged — update vote counts on the planner and
  // re-rank the discovery stack if family interest flipped.
  vote_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{ recipeId: string; voteCount: number }>(e);
    if (!payload) return;
    const { recipeId, voteCount } = payload;
    useWeekStore.getState().applyVoteUpdate({ recipeId, voteCount });
    useDiscoveryStore.getState().applyVoteUpdate({ recipeId, voteCount });
  },

  voting_session_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{
      session: Parameters<ReturnType<typeof useDiscoveryStore.getState>['applySession']>[0];
    }>(e);
    if (!payload) return;
    useDiscoveryStore.getState().applySession(payload.session);
  },

  // Vote crossed the consensus threshold — merge pre-selected recipes into
  // pending slots only (confirmed slots are left untouched).
  smart_defaults_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{
      defaults: Parameters<ReturnType<typeof useWeekStore.getState>['applySmartDefaultsUpdate']>[0];
    }>(e);
    if (!payload) return;

    const { defaults } = payload;
    if (useDiscoveryStore.getState().session) {
      void useDiscoveryStore.getState().refreshSession();
      return;
    }
    const state = useWeekStore.getState();
    if (!absoluteMonday(defaults?.weekStartDate)) {
      void state.sync();
      return;
    }
    if (defaults.weekStartDate === state.weekStartDate) state.applySmartDefaultsUpdate(defaults);
  },

  // A recipe was assigned or removed — any open QuickFindModal should
  // refetch so already-planned recipes disappear from the list.
  fill_the_gap_invalidated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{ weekStartDate?: string; allWeeks?: boolean }>(e);
    if (!payload) return;

    const { weekStartDate, allWeeks } = payload;
    if (allWeeks === true) {
      useDiscoveryStore.getState().invalidateAllSuggestions();
      useSearchPromotionStore.getState().invalidate();
      return;
    }
    if (!absoluteMonday(weekStartDate)) {
      void useWeekStore.getState().sync();
      return;
    }
    const offset = weekOffsetFor(
      weekStartDate,
      useWeekStore.getState().calendar?.referenceWeekStartDate
    );
    if (offset !== null) useDiscoveryStore.getState().invalidateFillTheGap(offset);
    useSearchPromotionStore.getState().invalidate();
  },

  // Grocery check-state changed (item toggled by another family member).
  // Only apply if the event is for the currently-loaded week.
  grocery_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload =
      parseStreamPayload<
        Parameters<ReturnType<typeof useWeekStore.getState>['applyGrocerySnapshot']>[0]
      >(e);
    if (!payload) return;

    const { weekStartDate } = payload;
    const state = useWeekStore.getState();
    if (!absoluteMonday(weekStartDate)) {
      void state.sync();
      return;
    }
    if (
      weekStartDate === state.weekStartDate &&
      weekOffsetFor(weekStartDate, state.calendar?.referenceWeekStartDate) === state.weekOffset
    ) {
      state.applyGrocerySnapshot(payload);
      // Existing event payloads remain compatible: a check-map notification can
      // also mean derived quantities/freshness changed during recomputation.
      void state.refreshGroceries();
    }
  },

  grocery_extras_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{
      weekStartDate?: string;
      groceryExtras?: unknown;
    }>(e);
    if (!payload) return;

    const { weekStartDate, groceryExtras } = payload;
    const state = useWeekStore.getState();
    if (!absoluteMonday(weekStartDate) || !Array.isArray(groceryExtras)) {
      void state.sync();
      return;
    }
    state.applyGroceryExtrasUpdate(weekStartDate as string, groceryExtras);
  },
};
