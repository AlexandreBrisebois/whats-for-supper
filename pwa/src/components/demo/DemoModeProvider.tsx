'use client';

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { apiClient } from '@/lib/api/api-client';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';

type DemoModeState = { mode: boolean | null; loading: boolean; error: boolean; retry: () => void };
const normalMode: DemoModeState = { mode: false, loading: false, error: false, retry: () => {} };
const DemoModeContext = createContext<DemoModeState>(normalMode);

export const useDemoMode = () => useContext(DemoModeContext);

export function DemoModeProvider({ children }: { children: ReactNode }) {
  const bootstrapStatus = useShellBootstrapStore((s) => s.status);
  const bootstrapDemoMode = useShellBootstrapStore((s) => s.demoMode);
  const [attempt, setAttempt] = useState(0);
  const [fallbackState, setFallbackState] = useState<Omit<DemoModeState, 'retry'>>({
    mode: null,
    loading: true,
    error: false,
  });
  const pending = useRef<Promise<boolean> | null>(null);

  const bootstrapResolved =
    attempt === 0 && bootstrapStatus === 'ready' && typeof bootstrapDemoMode === 'boolean';
  const waitingOnBootstrap = attempt === 0 && bootstrapStatus === 'loading';

  useEffect(() => {
    const liveStatus = useShellBootstrapStore.getState().status;
    const liveDemoMode = useShellBootstrapStore.getState().demoMode;
    if (
      waitingOnBootstrap ||
      bootstrapResolved ||
      (attempt === 0 &&
        (liveStatus === 'loading' || (liveStatus === 'ready' && typeof liveDemoMode === 'boolean')))
    ) {
      return;
    }

    let active = true;
    pending.current ??= Promise.resolve()
      .then(() => apiClient.api.health.get())
      .then((health) => {
        if (typeof health?.demoMode !== 'boolean') throw new Error('Demo status unavailable');
        return health.demoMode;
      })
      .finally(() => {
        pending.current = null;
      });
    void pending.current
      .then((mode) => {
        if (active) setFallbackState({ mode, loading: false, error: false });
      })
      .catch(() => {
        if (active) setFallbackState({ mode: null, loading: false, error: true });
      });
    return () => {
      active = false;
    };
  }, [attempt, waitingOnBootstrap, bootstrapResolved]);

  const effectiveState: Omit<DemoModeState, 'retry'> = waitingOnBootstrap
    ? { mode: null, loading: true, error: false }
    : bootstrapResolved
      ? { mode: bootstrapDemoMode, loading: false, error: false }
      : fallbackState;

  return (
    <DemoModeContext.Provider
      value={{
        ...effectiveState,
        retry: () => {
          setFallbackState({ mode: null, loading: true, error: false });
          setAttempt((value) => value + 1);
        },
      }}
    >
      {children}
    </DemoModeContext.Provider>
  );
}
