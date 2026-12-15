import { useEffect } from 'react';

interface WakeLockSentinelLike {
  released?: boolean;
  release: () => Promise<void>;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

export function useScreenWakeLock(enabled = true) {
  useEffect(() => {
    if (!enabled || typeof navigator === 'undefined') return;
    const wakeLockApi = (navigator as NavigatorWithWakeLock).wakeLock;
    if (!wakeLockApi || typeof wakeLockApi.request !== 'function') return;

    let active = true;
    let sentinel: WakeLockSentinelLike | null = null;

    const acquire = async () => {
      if (!active) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (sentinel && !sentinel.released) return;
      try {
        const nextSentinel = await wakeLockApi.request('screen');
        if (!active) {
          await nextSentinel.release().catch(() => {});
          return;
        }
        sentinel = nextSentinel;
      } catch {
        return;
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquire();
      }
    };

    void acquire();
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      const current = sentinel;
      sentinel = null;
      if (current) {
        void current.release().catch(() => {});
      }
    };
  }, [enabled]);
}
