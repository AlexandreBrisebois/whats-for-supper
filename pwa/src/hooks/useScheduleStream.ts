'use client';

import { useEffect } from 'react';
import { demoSession } from '@/lib/api/demo-session';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';
import {
  normalizeAiPausedReason,
  normalizeAiStatus,
  useAiCapabilityStore,
} from '@/components/ai/AiCapabilityProvider';
import { activityAndHostingStreamHandlers } from './stream/activityAndHostingStreamHandlers';
import { scheduleStreamHandlers } from './stream/scheduleStreamHandlers';

const RESUME_COALESCE_MS = 100;
const BACKOFF_DELAYS_MS = [2000, 4000, 8000, 16000, 30000] as const;

function isClosedSource(es: EventSource | null): boolean {
  const closedState =
    typeof EventSource !== 'undefined' && typeof EventSource.CLOSED === 'number'
      ? EventSource.CLOSED
      : 2;
  return es !== null && es.readyState === closedState;
}

export function useScheduleStream() {
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);

  useEffect(() => {
    const baseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;

    const url = baseUrl ? `${baseUrl}/api/stream` : '/api/stream';

    let source: EventSource | null = null;
    let disposed = false;
    let hasOpened = false;
    let reconnectAttempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let lastResumeAt = -Infinity;

    const clearReconnectTimer = () => {
      if (reconnectTimer !== null) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      const base = BACKOFF_DELAYS_MS[Math.min(reconnectAttempt, BACKOFF_DELAYS_MS.length - 1)]!;
      const delay = base + Math.floor(Math.random() * Math.floor(base * 0.25));
      reconnectAttempt += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        if (disposed) return;
        connect(false);
      }, delay);
    };

    const connect = (isInitial = false): boolean => {
      if (disposed) return false;
      if (source) {
        source.onopen = null;
        source.onerror = null;
        source.close();
        source = null;
      }
      let nextSource: EventSource;
      try {
        nextSource = new EventSource(url, { withCredentials: true });
      } catch (err) {
        console.error('[SSE] Failed to construct EventSource:', err);
        if (!isInitial) scheduleReconnect();
        return false;
      }
      source = nextSource;

      nextSource.onopen = () => {
        if (disposed || source !== nextSource) return;
        reconnectAttempt = 0;
        clearReconnectTimer();
        useDiscoveryStore.getState().setConnected?.(true);
        if (!hasOpened) {
          hasOpened = true;
          return;
        }
        if (demoSession.resetRequired) return;
        void useDiscoveryStore.getState().refreshSession();
        void useCaptureStore.getState().hydrate({ silent: true });
      };
      nextSource.onerror = (e) => {
        if (disposed || source !== nextSource) return;
        useDiscoveryStore.getState().setConnected?.(false);
        console.error('[SSE] Connection error:', e);
        if (isClosedSource(nextSource) && reconnectTimer === null) {
          scheduleReconnect();
        }
      };
      if (typeof window !== 'undefined') (window as any).__sseSource = nextSource;

      nextSource.addEventListener('demo_reset', scheduleStreamHandlers.demo_reset);
      nextSource.addEventListener('connected', scheduleStreamHandlers.connected);
      nextSource.addEventListener('slot_updated', scheduleStreamHandlers.slot_updated);
      nextSource.addEventListener('week_updated', scheduleStreamHandlers.week_updated);
      nextSource.addEventListener('vote_updated', scheduleStreamHandlers.vote_updated);
      nextSource.addEventListener(
        'voting_session_updated',
        scheduleStreamHandlers.voting_session_updated
      );
      nextSource.addEventListener(
        'smart_defaults_updated',
        scheduleStreamHandlers.smart_defaults_updated
      );
      nextSource.addEventListener(
        'fill_the_gap_invalidated',
        scheduleStreamHandlers.fill_the_gap_invalidated
      );
      nextSource.addEventListener('grocery_updated', scheduleStreamHandlers.grocery_updated);
      nextSource.addEventListener(
        'grocery_extras_updated',
        scheduleStreamHandlers.grocery_extras_updated
      );
      nextSource.addEventListener('recipe_ready', activityAndHostingStreamHandlers.recipe_ready);
      nextSource.addEventListener(
        'recipe_searchable',
        activityAndHostingStreamHandlers.hydrateCapture
      );
      nextSource.addEventListener(
        'recipe_enriched',
        activityAndHostingStreamHandlers.hydrateCapture
      );
      nextSource.addEventListener(
        'recipe_enrichment_failed',
        activityAndHostingStreamHandlers.hydrateCapture
      );
      nextSource.addEventListener(
        'capture_step_updated',
        activityAndHostingStreamHandlers.hydrateCapture
      );
      nextSource.addEventListener('recipe_failed', activityAndHostingStreamHandlers.recipe_failed);
      nextSource.addEventListener('hero_updated', activityAndHostingStreamHandlers.hero_updated);
      nextSource.addEventListener(
        'hosting_updated',
        activityAndHostingStreamHandlers.hosting_updated
      );
      nextSource.addEventListener('ai_status_changed', (event: MessageEvent) => {
        try {
          const payload = JSON.parse(event.data || '{}') as {
            aiStatus?: unknown;
            aiPausedReason?: unknown;
          };
          useAiCapabilityStore
            .getState()
            .setAiCapability(
              normalizeAiStatus(payload.aiStatus),
              normalizeAiPausedReason(payload.aiPausedReason)
            );
        } catch {
          return;
        }
      });
      return true;
    };

    if (!connect(true)) return;

    const ensureStreamAlive = () => {
      if (!disposed && (!source || isClosedSource(source))) {
        clearReconnectTimer();
        reconnectAttempt = 0;
        connect(false);
      }
    };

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
      if (event.persisted && !demoSession.resetRequired) {
        ensureStreamAlive();
        onResume();
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && !demoSession.resetRequired) {
        ensureStreamAlive();
        onResume();
      }
    };
    const onOnline = () => {
      if (demoSession.resetRequired) return;
      ensureStreamAlive();
      const now = Date.now();
      if (now - lastResumeAt < RESUME_COALESCE_MS) return;
      lastResumeAt = now;
      void useWeekStore.getState().refreshGroceries();
      void useDiscoveryStore.getState().refreshSession();
      void useCaptureStore.getState().hydrate({ silent: true });
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('pageshow', onPageShow);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      disposed = true;
      clearReconnectTimer();
      useDiscoveryStore.getState().setConnected?.(false);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibility);
      if (source) {
        source.onopen = null;
        source.onerror = null;
        source.close();
        source = null;
      }
    };
  }, [selectedFamilyMemberId]);
}
