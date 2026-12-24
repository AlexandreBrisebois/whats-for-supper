'use client';

import { useSyncExternalStore } from 'react';

const TABLET_MEDIA_QUERY = '(min-width: 768px)';

function subscribe(callback: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {};
  }
  const mql = window.matchMedia(TABLET_MEDIA_QUERY);
  mql.addEventListener('change', callback);
  return () => mql.removeEventListener('change', callback);
}

function getSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(TABLET_MEDIA_QUERY).matches;
}

function getServerSnapshot(): boolean {
  return false;
}

export function useIsTabletOrWider(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}
