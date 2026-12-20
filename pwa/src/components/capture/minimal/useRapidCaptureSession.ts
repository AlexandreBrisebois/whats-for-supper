'use client';

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from 'react';
import { readCapturePace, type CapturePace } from '@/lib/api/settings';

export interface RapidCaptureSession {
  processingPace: CapturePace;
  isPrepareNow: boolean;
  setPrepareNow: (checked: boolean) => void;
}

export function useRapidCaptureSession(enabled = true): RapidCaptureSession {
  const [defaultPace, setDefaultPace] = useState<CapturePace>('economy');
  const [userOverride, setUserOverride] = useState<CapturePace | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void readCapturePace()
      .then((pace) => {
        if (!cancelled) {
          setDefaultPace(pace);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const processingPace: CapturePace = userOverride ?? defaultPace;
  const isPrepareNow = processingPace === 'fast';

  const setPrepareNow = useCallback((checked: boolean) => {
    setUserOverride(checked ? 'fast' : 'economy');
  }, []);

  return {
    processingPace,
    isPrepareNow,
    setPrepareNow,
  };
}

const RapidCaptureSessionContext = createContext<RapidCaptureSession | null>(null);

export function RapidCaptureSessionProvider({
  enabled = true,
  children,
}: {
  enabled?: boolean;
  children: ReactNode;
}) {
  const session = useRapidCaptureSession(enabled);
  return createElement(RapidCaptureSessionContext.Provider, { value: session }, children);
}

export function useSharedRapidCaptureSession(enabled = true): RapidCaptureSession {
  const contextSession = useContext(RapidCaptureSessionContext);
  const localSession = useRapidCaptureSession(contextSession ? false : enabled);
  return contextSession ?? localSession;
}
