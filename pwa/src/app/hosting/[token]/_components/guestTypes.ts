import type { MutableRefObject } from 'react';
import type {
  HostingGuestDish,
  HostingGuestVoteChoice,
  HostingHandoffGrant,
} from '@/lib/api/hosting-guest';

export interface QueuedVoteMutation {
  recipeId: string;
  vote: HostingGuestVoteChoice;
  mutationId: string;
  attempts: number;
}

export type QueuedBorrowedMutation =
  | {
      kind: 'dietary';
      dietaryRestrictions: string | null;
      mutationId: string;
      grant: string;
      attempts: number;
    }
  | {
      kind: 'vote';
      recipeId: string;
      vote: HostingGuestVoteChoice;
      mutationId: string;
      grant: string;
      attempts: number;
    };

export interface BorrowedTurnState {
  grant: HostingHandoffGrant;
  dishes: HostingGuestDish[];
  currentDishIndex: number;
  completed: boolean;
}

export function createMutationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function isGrantExpired(expiresAtUtc: string): boolean {
  if (!expiresAtUtc) return false;
  const expiresMs = Date.parse(expiresAtUtc);
  return Number.isFinite(expiresMs) && Date.now() >= expiresMs;
}

export function clearRetryTimer(
  timerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>,
  resolveRef: MutableRefObject<(() => void) | null>
) {
  if (timerRef.current !== null) {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }
  const resolvePending = resolveRef.current;
  resolveRef.current = null;
  resolvePending?.();
}

export function waitBackoff(
  timerRef: MutableRefObject<ReturnType<typeof setTimeout> | null>,
  resolveRef: MutableRefObject<(() => void) | null>,
  attempts: number
): Promise<void> {
  const delayMs = Math.min(2000 * attempts, 5000);
  return new Promise<void>((resolve) => {
    resolveRef.current = resolve;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      resolveRef.current = null;
      resolve();
    }, delayMs);
  });
}
