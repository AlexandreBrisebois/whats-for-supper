'use client';

import { useEffect } from 'react';
import { demoSession } from '@/lib/api/demo-session';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';
import { activityAndHostingStreamHandlers } from './stream/activityAndHostingStreamHandlers';
import { scheduleStreamHandlers } from './stream/scheduleStreamHandlers';

const RESUME_COALESCE_MS = 100;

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
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

    // When NEXT_PUBLIC_API_BASE_URL is set, use it as the origin.
    // When it is unset (Traefik routes /api/ directly), fall back to the
    // relative path — EventSource accepts relative URLs in browser contexts.
    const url = baseUrl ? `${baseUrl}/api/stream` : '/api/stream';

    let source: EventSource;
    try {
      source = new EventSource(url, { withCredentials: true });
    } catch (err) {
      console.error('[SSE] Failed to construct EventSource:', err);
      return;
    }

    let hasOpened = false;
    source.onopen = () => {
      useDiscoveryStore.getState().setConnected?.(true);
      if (!hasOpened) {
        hasOpened = true;
        return;
      }
      if (demoSession.resetRequired) return;
      void useDiscoveryStore.getState().refreshSession();
      void useCaptureStore.getState().hydrate({ silent: true });
    };
    source.onerror = (e) => {
      useDiscoveryStore.getState().setConnected?.(false);
      console.error('[SSE] Connection error:', e);
    };
    // Expose for E2E tests that need to trigger a reconnect after swapping the route mock.
    if (typeof window !== 'undefined') (window as any).__sseSource = source;

    let lastResumeAt = -Infinity;
    const onResume = () => {
      if (demoSession.resetRequired) return;
      const now = Date.now();
      if (now - lastResumeAt < RESUME_COALESCE_MS) return;
      lastResumeAt = now;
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

    source.addEventListener('demo_reset', scheduleStreamHandlers.demo_reset);
    source.addEventListener('connected', scheduleStreamHandlers.connected);
    source.addEventListener('slot_updated', scheduleStreamHandlers.slot_updated);
    source.addEventListener('week_updated', scheduleStreamHandlers.week_updated);
    source.addEventListener('vote_updated', scheduleStreamHandlers.vote_updated);
    source.addEventListener(
      'voting_session_updated',
      scheduleStreamHandlers.voting_session_updated
    );
    source.addEventListener(
      'smart_defaults_updated',
      scheduleStreamHandlers.smart_defaults_updated
    );
    source.addEventListener(
      'fill_the_gap_invalidated',
      scheduleStreamHandlers.fill_the_gap_invalidated
    );
    source.addEventListener('grocery_updated', scheduleStreamHandlers.grocery_updated);
    source.addEventListener(
      'grocery_extras_updated',
      scheduleStreamHandlers.grocery_extras_updated
    );
    source.addEventListener('recipe_ready', activityAndHostingStreamHandlers.recipe_ready);
    source.addEventListener('recipe_searchable', activityAndHostingStreamHandlers.hydrateCapture);
    source.addEventListener('recipe_enriched', activityAndHostingStreamHandlers.hydrateCapture);
    source.addEventListener(
      'recipe_enrichment_failed',
      activityAndHostingStreamHandlers.hydrateCapture
    );
    source.addEventListener(
      'capture_step_updated',
      activityAndHostingStreamHandlers.hydrateCapture
    );
    source.addEventListener('recipe_failed', activityAndHostingStreamHandlers.recipe_failed);
    source.addEventListener('hosting_updated', activityAndHostingStreamHandlers.hosting_updated);

    return () => {
      useDiscoveryStore.getState().setConnected?.(false);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      source.close();
    };
  }, [selectedFamilyMemberId]);
}
