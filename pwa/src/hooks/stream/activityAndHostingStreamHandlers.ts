import { demoSession } from '@/lib/api/demo-session';
import { publishHostingUpdated, type HostingUpdatedPayload } from '@/lib/api/hosting';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useGotoStore } from '@/store/gotoStore';
import { useHeroMediaStore, type HeroUpdatedPayload } from '@/store/heroMediaStore';
import { useWeekStore } from '@/store/weekStore';
import { parseStreamPayload } from './parseStreamPayload';

export const activityAndHostingStreamHandlers = {
  recipe_ready: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{ recipeId: string }>(e);
    if (!payload) return;

    const { recipeId } = payload;
    const captureStore = useCaptureStore.getState();
    if (captureStore.getPending(recipeId)) {
      captureStore.removePending(recipeId);
    }
    useGotoStore.getState().markReady(recipeId);
    useDiscoveryStore
      .getState()
      .markPendingDiscoveryMembers(
        useFamilyStore.getState().familyMembers.map((member) => member.id)
      );
    void captureStore.hydrate({ silent: true });
  },

  hydrateCapture: () => {
    if (demoSession.resetRequired) return;
    void useCaptureStore.getState().hydrate({ silent: true });
  },

  recipe_failed: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<{ recipeId: string }>(e);
    if (!payload) return;

    const { recipeId } = payload;
    const captureStore = useCaptureStore.getState();
    if (captureStore.getPending(recipeId)) {
      captureStore.removePending(recipeId);
    }
    void captureStore.hydrate({ silent: true });
  },

  hero_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<HeroUpdatedPayload>(e);
    if (!payload?.recipeId) return;
    useHeroMediaStore.getState().applyHeroUpdated(payload);
  },

  hosting_updated: (e: MessageEvent) => {
    if (demoSession.resetRequired) return;
    const payload = parseStreamPayload<HostingUpdatedPayload>(e);
    if (!payload?.occasionId) return;
    publishHostingUpdated(payload);

    const weekState = useWeekStore.getState();
    if (typeof payload.revision === 'number' && payload.revision > weekState.acceptedRevision) {
      const eventMonday = absoluteMonday(payload.weekStartDate);
      if (!eventMonday || eventMonday === weekState.weekStartDate) {
        void weekState.sync();
      }
      if (weekState.weekOffset !== 0) {
        const currentMonday = weekState.calendar?.currentWeekStartDate ?? null;
        const touchesCurrentWeek =
          payload.supperDate === weekState.calendar?.today ||
          Boolean(currentMonday && eventMonday === currentMonday) ||
          Boolean(
            weekState.pinnedCurrentWeek?.days?.some(
              (day) =>
                (day.date && String(day.date) === payload.supperDate) ||
                (day.plan?.kind === 'hosting' &&
                  String(day.plan.occasionId) === String(payload.occasionId))
            )
          );
        if (touchesCurrentWeek) {
          void weekState.syncToday();
        }
      }
    }
  },
};
