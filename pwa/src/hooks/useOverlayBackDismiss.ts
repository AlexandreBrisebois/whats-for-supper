'use client';

import { useEffect, useLayoutEffect, useRef } from 'react';
import {
  createOverlayToken,
  registerOverlay,
  unregisterOverlay,
  updateOverlayHandlers,
} from '@/lib/navigation/overlayHistory';

export interface UseOverlayBackDismissOptions {
  enabled?: boolean;
  onDismiss: () => void;
  canDismiss?: () => boolean;
}

export function useOverlayBackDismiss({
  enabled = true,
  onDismiss,
  canDismiss,
}: UseOverlayBackDismissOptions) {
  const onDismissRef = useRef(onDismiss);
  const canDismissRef = useRef(canDismiss);
  const tokenRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    onDismissRef.current = onDismiss;
    canDismissRef.current = canDismiss;
    if (enabled && tokenRef.current) {
      updateOverlayHandlers(
        tokenRef.current,
        () => onDismissRef.current(),
        () => canDismissRef.current?.() ?? true
      );
    }
  });

  useEffect(() => {
    if (!enabled) return;
    if (!tokenRef.current) {
      tokenRef.current = createOverlayToken();
    }
    const token = tokenRef.current;
    registerOverlay({
      token,
      onDismiss: () => onDismissRef.current(),
      canDismiss: () => canDismissRef.current?.() ?? true,
    });
    return () => {
      unregisterOverlay(token);
    };
  }, [enabled]);
}
