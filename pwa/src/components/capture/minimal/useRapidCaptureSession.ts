'use client';

import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { flushCaptureBatch } from '@/lib/api/captures';
import { readCapturePace, type CapturePace } from '@/lib/api/settings';

export interface RapidCaptureSession {
  processingPace: CapturePace;
  isNoRush: boolean;
  showPrepareNowHint: boolean;
  savedCount: number;
  setNoRush: (checked: boolean) => void;
  recordSaved: (pace: CapturePace, incrementCounter: boolean) => void;
  flushIfNeeded: () => void;
}

export function useRapidCaptureSession(enabled = true): RapidCaptureSession {
  const [defaultPace, setDefaultPace] = useState<CapturePace>('economy');
  const [userOverride, setUserOverride] = useState<CapturePace | null>(null);
  const [savedCount, setSavedCount] = useState(0);
  const hasEconomySavesRef = useRef(false);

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
  const isNoRush = processingPace === 'economy';
  const showPrepareNowHint = defaultPace === 'economy' && isNoRush;

  const setNoRush = useCallback((checked: boolean) => {
    setUserOverride(checked ? 'economy' : 'fast');
  }, []);

  const recordSaved = useCallback((pace: CapturePace, incrementCounter: boolean) => {
    if (pace === 'economy') {
      hasEconomySavesRef.current = true;
    }
    if (incrementCounter) {
      setSavedCount((count) => count + 1);
    }
  }, []);

  const flushIfNeeded = useCallback(() => {
    if (!hasEconomySavesRef.current) return;
    hasEconomySavesRef.current = false;
    void flushCaptureBatch().catch(() => {});
  }, []);

  return {
    processingPace,
    isNoRush,
    showPrepareNowHint,
    savedCount,
    setNoRush,
    recordSaved,
    flushIfNeeded,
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
