'use client';

import { demoSession } from '@/lib/api/demo-session';
import { publishHostingUpdated, type HostingUpdatedPayload } from '@/lib/api/hosting';
import { useEffect } from 'react';
import { useWeekStore } from '@/store/weekStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useGotoStore } from '@/store/gotoStore';
import { useCaptureStore } from '@/store/captureStore';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { absoluteMonday, civilDate, weekOffsetFor } from '@/lib/deployment-calendar';

/**
 * Singleton SSE hook — mount once at the app layout level.
 *
 * Establishes a persistent EventSource connection to the .NET API's
 * `/api/stream` endpoint and dispatches incoming events to the appropriate
 * Zustand stores. The hook survives page navigation because it lives at the
 * layout level, not inside individual page components.
 *
 * Auth: EventSource cannot send custom headers. The `x-family-member-id` and
 * `h_access` cookies are sent automatically via `withCredentials: true` (BS-4).
 *
 * URL: if `NEXT_PUBLIC_API_BASE_URL` is set, the connection goes to
 * `${NEXT_PUBLIC_API_BASE_URL}/api/stream`. If it is unset (the normal case
 * when Traefik routes `/api/` directly), the hook connects to the relative
 * path `/api/stream` — no warning, no skip.
 *
 * Reconnect: EventSource reconnects automatically on disconnect — no manual
 * handling is needed in `onerror`.
 */
export function useScheduleStream() {
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);

  useEffect(() => {
    console.log('[SSE] Hook effect mounting');
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

    // When NEXT_PUBLIC_API_BASE_URL is set, use it as the origin.
    // When it is unset (Traefik routes /api/ directly), fall back to the
    // relative path — EventSource accepts relative URLs in browser contexts.
    const url = baseUrl ? `${baseUrl}/api/stream` : '/api/stream';
    console.log('[SSE] Attempting connection to:', url);

    let source: EventSource;
    try {
      source = new EventSource(url, { withCredentials: true });
    } catch (err) {
      console.error('[SSE] Failed to construct EventSource:', err);
      return;
    }

    let hasOpened = false;
    source.onopen = () => {
      console.log('[SSE] Connection opened successfully');
      useDiscoveryStore.getState().setConnected?.(true);
      if (!hasOpened) {
        hasOpened = true;
        return;
      }
      void useDiscoveryStore.getState().refreshSession();
      void useCaptureStore.getState().hydrate({ silent: true });
    };
    source.onerror = (e) => {
      useDiscoveryStore.getState().setConnected?.(false);
      console.error('[SSE] Connection error:', e);
    };
    // Expose for E2E tests that need to trigger a reconnect after swapping the route mock.
    if (typeof window !== 'undefined') (window as any).__sseSource = source;

    const onResume = () => {
      void useDiscoveryStore.getState().refreshSession();
      void useCaptureStore.getState().hydrate({ silent: true });
      const weekState = useWeekStore.getState();
      weekState.invalidateCalendar();
      void weekState.sync();
      if (weekState.weekOffset !== 0) {
        void weekState.syncToday();
      }
    };
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) onResume();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') onResume();
    };
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);

    source.addEventListener('demo_reset', (e: MessageEvent) => {
      const { generation } = JSON.parse(e.data);
      demoSession.observe(generation);
      useWeekStore.getState().resetRevisionBaseline(generation);
    });

    // ── connected ──────────────────────────────────────────────────────────
    // Server sends the current week-0 schedule snapshot on every connect or
    // reconnect, stamped with persisted monotonic schedule revision.
    source.addEventListener('connected', (e: MessageEvent) => {
      console.log('[SSE] Received "connected" event');
      useDiscoveryStore.getState().setConnected?.(true);
      const { schedule, demoGeneration } = JSON.parse(e.data);
      demoSession.observe(demoGeneration);
      if (demoSession.resetRequired) return;
      const weekState = useWeekStore.getState();
      if (
        demoGeneration &&
        weekState.demoGeneration &&
        weekState.demoGeneration !== demoGeneration
      ) {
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
    });

    // ── slot_updated ───────────────────────────────────────────────────────
    // A single day's slot changed (assign, validate, remove).
    // applySlotUpdate reconciles both pinnedCurrentWeek and displayed schedule.
    source.addEventListener('slot_updated', (e: MessageEvent) => {
      console.log('[SSE] Received "slot_updated" event');
      const { date, plan, status, occurrenceId, preparation, revision } = JSON.parse(e.data);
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
    });

    // ── week_updated ───────────────────────────────────────────────────────
    // The whole week changed (lock, voting open, move).
    source.addEventListener('week_updated', (e: MessageEvent) => {
      console.log('[SSE] Received "week_updated" event');
      const { schedule } = JSON.parse(e.data);
      const weekStartDate = absoluteMonday(schedule?.weekStartDate);
      if (weekStartDate) {
        const previous = useWeekStore.getState().ingredientProjectionUpdate;
        useWeekStore.setState({
          ingredientProjectionUpdate: { weekStartDate, sequence: (previous?.sequence ?? 0) + 1 },
        });
      }
      useWeekStore.getState().applySnapshot(schedule);
      useSearchPromotionStore.getState().invalidate();
    });

    // ── vote_updated ───────────────────────────────────────────────────────
    // A vote was cast or purged — update vote counts on the planner and
    // re-rank the discovery stack if family interest flipped.
    source.addEventListener('vote_updated', (e: MessageEvent) => {
      console.log('[SSE] Received "vote_updated" event');
      const { recipeId, voteCount } = JSON.parse(e.data);
      useWeekStore.getState().applyVoteUpdate({ recipeId, voteCount });
      useDiscoveryStore.getState().applyVoteUpdate({ recipeId, voteCount });
    });

    source.addEventListener('voting_session_updated', (e: MessageEvent) => {
      const { session } = JSON.parse(e.data);
      useDiscoveryStore.getState().applySession(session);
    });

    // ── smart_defaults_updated ─────────────────────────────────────────────
    // Vote crossed the consensus threshold — merge pre-selected recipes into
    // pending slots only (confirmed slots are left untouched).
    source.addEventListener('smart_defaults_updated', (e: MessageEvent) => {
      console.log('[SSE] Received "smart_defaults_updated" event');
      const { defaults } = JSON.parse(e.data);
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
    });

    // ── fill_the_gap_invalidated ───────────────────────────────────────────
    // A recipe was assigned or removed — any open QuickFindModal should
    // refetch so already-planned recipes disappear from the list.
    source.addEventListener('fill_the_gap_invalidated', (e: MessageEvent) => {
      console.log('[SSE] Received "fill_the_gap_invalidated" event');
      const { weekStartDate, allWeeks } = JSON.parse(e.data);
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
    });

    // ── recipe_ready ───────────────────────────────────────────────────────
    // Recipe preparation finished; refresh household capture activity quietly
    // on Home, mark the recipe ready for GOTO, and update collecting-round
    // discovery cues locally without a voting-session HTTP read.
    source.addEventListener('recipe_ready', (e: MessageEvent) => {
      console.log('[SSE] Received "recipe_ready" event');
      const { recipeId } = JSON.parse(e.data);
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
    });

    // ── search-stage & capture step progress ───────────────────────────────
    source.addEventListener('recipe_searchable', () => {
      void useCaptureStore.getState().hydrate({ silent: true });
    });

    source.addEventListener('recipe_enriched', () => {
      void useCaptureStore.getState().hydrate({ silent: true });
    });

    source.addEventListener('recipe_enrichment_failed', () => {
      void useCaptureStore.getState().hydrate({ silent: true });
    });

    source.addEventListener('capture_step_updated', () => {
      void useCaptureStore.getState().hydrate({ silent: true });
    });

    // ── recipe_failed ──────────────────────────────────────────────────────
    // Workflow failed; sync Home Capture Activity Bar & Sheet cleanly without
    // launching global off-Home banners.
    source.addEventListener('recipe_failed', (e: MessageEvent) => {
      console.log('[SSE] Received "recipe_failed" event');
      const { recipeId } = JSON.parse(e.data);
      const captureStore = useCaptureStore.getState();
      if (captureStore.getPending(recipeId)) {
        captureStore.removePending(recipeId);
      }
      void captureStore.hydrate({ silent: true });
    });

    // ── grocery_updated ────────────────────────────────────────────────────
    // Grocery check-state changed (item toggled by another family member).
    // Only apply if the event is for the currently-loaded week.
    source.addEventListener('grocery_updated', (e: MessageEvent) => {
      console.log('[SSE] Received "grocery_updated" event');
      const payload = JSON.parse(e.data);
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
    });

    source.addEventListener('grocery_extras_updated', (e: MessageEvent) => {
      const { weekStartDate, groceryExtras } = JSON.parse(e.data);
      const state = useWeekStore.getState();
      if (!absoluteMonday(weekStartDate) || !Array.isArray(groceryExtras)) {
        void state.sync();
        return;
      }
      state.applyGroceryExtrasUpdate(weekStartDate, groceryExtras);
    });

    // ── hosting_updated ────────────────────────────────────────────────────
    // A hosting occasion changed (vote, participant, dish, status, or opening).
    // Notify active hosting views and refresh schedule when schedule revision advanced.
    source.addEventListener('hosting_updated', (e: MessageEvent) => {
      const payload = JSON.parse(e.data) as HostingUpdatedPayload;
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
    });

    // ── cleanup ────────────────────────────────────────────────────────────
    return () => {
      console.log('[SSE] Hook effect cleanup (closing connection)');
      useDiscoveryStore.getState().setConnected?.(false);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      source.close();
    };
  }, [selectedFamilyMemberId]);
}
