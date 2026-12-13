'use client';

import { useSyncExternalStore } from 'react';

const neverChanges = () => () => {};

export function useIsBrowser(): boolean {
  return useSyncExternalStore(
    neverChanges,
    () => true,
    () => false
  );
}
