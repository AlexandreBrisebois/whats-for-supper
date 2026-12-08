import { demoSession } from '@/lib/api/demo-session';
import { publishHostingUpdated, type HostingUpdatedPayload } from '@/lib/api/hosting';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useGotoStore } from '@/store/gotoStore';
import { useWeekStore } from '@/store/weekStore';
import { parseStreamPayload } from './parseStreamPayload';

export const activityAndHostingStreamHandlers = {
  // Recipe preparation finished; refresh household capture activity quietly
  // on Home, mark the recipe ready for GOTO, and update collecting-round
  // discovery cues locally without a voting-session HTTP read.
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

  // Search-stage & capture step progress
  hydrateCapture: () => {
    if (demoSession.resetRequired) return;
    void useCaptureStore.getState().hydrate({ silent: true });
  },

  // Workflow failed; sync Home Capture Activity Bar & Sheet cleanly without
  // launching global off-Home banners.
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

  // A hosting occasion changed (vote, participant, dish, status, or opening).
  // Notify active hosting views and refresh schedule when schedule revision advanced.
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
