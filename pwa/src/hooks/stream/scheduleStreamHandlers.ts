import { demoSession } from '@/lib/api/demo-session';
import { absoluteMonday, civilDate, weekOffsetFor } from '@/lib/deployment-calendar';
import { groceryVersion } from '@/lib/grocery/rowState';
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
      const previousVersion =
        state.groceryVersionWeek === weekStartDate
          ? groceryVersion(state.groceryListVersion)
          : null;
      const incomingVersion = groceryVersion(payload.groceryListVersion);
      const isCompletePayload =
        payload.groceryListVersion !== undefined && Array.isArray(payload.groceryItems);
      const applied = state.applyGrocerySnapshot(payload);
      const versionAdvanced =
        incomingVersion !== null && (previousVersion === null || incomingVersion > previousVersion);
      if (!isCompletePayload || !applied || versionAdvanced) {
        void state.refreshGroceries();
      }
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
