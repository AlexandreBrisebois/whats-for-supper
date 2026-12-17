import { create } from 'zustand';
import {
  flushCaptureBatch,
  getCaptureActivity,
  processQueuedCaptureNow,
  type CaptureActivityItem,
  type CaptureProcessNowResult,
} from '@/lib/api/captures';

interface PendingRecipe {
  recipeId: string;
  name?: string;
  submittedAt: number;
}

interface CaptureState {
  pendingRecipes: PendingRecipe[];
  activityItems: CaptureActivityItem[];
  activityLoaded: boolean;
  activityLoading: boolean;
  activityError: string | null;

  addPending: (entry: { recipeId: string; name?: string }) => void;

  removePending: (recipeId: string) => void;

  getPending: (recipeId: string) => PendingRecipe | undefined;

  hydrate: (options?: { silent?: boolean; force?: boolean }) => Promise<void>;

  processQueuedCapture: (id: string) => Promise<CaptureProcessNowResult>;

  flushQueuedBatch: () => Promise<{ flushedBuckets: number; flushedItems: number }>;

  applyActivityItems: (items: CaptureActivityItem[]) => void;

  removeActivityItem: (id: string) => void;
}

const HYDRATE_FRESHNESS_MS = 2_000;
const HYDRATE_THROTTLE_MS = 500;

let inflightHydrate: Promise<void> | null = null;
let hydrateSeq = 0;
let lastHydratedAt = 0;
let lastSilentAttemptAt = 0;
let hasSilentAttempt = false;
let trailingTimer: ReturnType<typeof setTimeout> | null = null;
let trailingPromise: Promise<void> | null = null;
let resolveTrailing: (() => void) | null = null;
let trailingPending = false;

function areRecordsEqual(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false;
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

function areActivityItemsEqual(a: CaptureActivityItem[], b: CaptureActivityItem[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const left = a[i];
    const right = b[i];
    if (!left || !right) return false;
    if (!areRecordsEqual(left as Record<string, unknown>, right as Record<string, unknown>)) {
      return false;
    }
  }
  return true;
}

function resolvePendingTrailing(): void {
  if (!trailingPending && !trailingTimer) {
    const resolve = resolveTrailing;
    resolveTrailing = null;
    trailingPromise = null;
    resolve?.();
  }
}

export function resetCaptureStoreTimersForTests(): void {
  if (trailingTimer) {
    clearTimeout(trailingTimer);
    trailingTimer = null;
  }
  trailingPending = false;
  inflightHydrate = null;
  hydrateSeq = 0;
  lastHydratedAt = 0;
  lastSilentAttemptAt = 0;
  hasSilentAttempt = false;
  const resolve = resolveTrailing;
  resolveTrailing = null;
  trailingPromise = null;
  resolve?.();
}

type SetCaptureState = (
  partial: Partial<CaptureState> | ((state: CaptureState) => Partial<CaptureState>)
) => void;
type GetCaptureState = () => CaptureState;

function scheduleTrailingHydrate(
  delayMs: number,
  set: SetCaptureState,
  get: GetCaptureState
): Promise<void> {
  trailingPending = true;
  if (!trailingPromise) {
    trailingPromise = new Promise<void>((resolve) => {
      resolveTrailing = resolve;
    });
  }
  if (!trailingTimer) {
    trailingTimer = setTimeout(
      () => {
        trailingTimer = null;
        if (inflightHydrate) {
          return;
        }
        if (!trailingPending) {
          resolvePendingTrailing();
          return;
        }
        trailingPending = false;
        void executeHydrate(true, false, set, get).finally(resolvePendingTrailing);
      },
      Math.max(0, delayMs)
    );
  }
  return trailingPromise;
}

async function executeHydrate(
  silent: boolean,
  force: boolean,
  set: SetCaptureState,
  get: GetCaptureState
): Promise<void> {
  if (!force && inflightHydrate) {
    await inflightHydrate;
    return;
  }

  const showLoading = !silent && !get().activityLoaded;
  if (showLoading) {
    set({ activityLoading: true, activityError: null });
  }

  lastSilentAttemptAt = Date.now();
  hasSilentAttempt = true;
  const seq = ++hydrateSeq;

  let pending!: Promise<void>;
  pending = (async () => {
    try {
      const items = await getCaptureActivity();
      if (seq !== hydrateSeq) {
        return;
      }
      lastHydratedAt = Date.now();
      const current = get();
      const unchanged =
        current.activityLoaded && areActivityItemsEqual(current.activityItems, items);
      if (unchanged && !current.activityLoading && current.activityError === null) {
        return;
      }
      set({
        ...(unchanged ? {} : { activityItems: items }),
        activityLoaded: true,
        activityLoading: false,
        activityError: null,
      });
    } catch (err) {
      if (seq !== hydrateSeq) {
        return;
      }
      const message = err instanceof Error ? err.message : 'Failed to load capture activity';
      if (showLoading || !get().activityLoaded || get().activityLoading) {
        set({ activityLoading: false, activityError: message });
      } else {
        set({ activityError: message });
      }
    } finally {
      if (inflightHydrate === pending) {
        inflightHydrate = null;
      }
    }
  })();

  inflightHydrate = pending;
  await pending;

  if (trailingPending && !trailingTimer) {
    const elapsed = Date.now() - lastSilentAttemptAt;
    if (elapsed >= HYDRATE_THROTTLE_MS) {
      trailingPending = false;
      await executeHydrate(true, false, set, get);
      resolvePendingTrailing();
    } else {
      scheduleTrailingHydrate(HYDRATE_THROTTLE_MS - elapsed, set, get);
    }
  }
}

export const useCaptureStore = create<CaptureState>((set, get) => ({
  pendingRecipes: [],
  activityItems: [],
  activityLoaded: false,
  activityLoading: false,
  activityError: null,

  addPending({ recipeId, name }) {
    lastHydratedAt = 0;
    set((s) => ({
      pendingRecipes: s.pendingRecipes.some((r) => r.recipeId === recipeId)
        ? s.pendingRecipes
        : [...s.pendingRecipes, { recipeId, name, submittedAt: Date.now() }],
    }));
  },

  removePending(recipeId) {
    lastHydratedAt = 0;
    set((s) => ({
      pendingRecipes: s.pendingRecipes.filter((r) => r.recipeId !== recipeId),
    }));
  },

  getPending(recipeId) {
    return get().pendingRecipes.find((r) => r.recipeId === recipeId);
  },

  applyActivityItems(items) {
    const now = Date.now();
    hydrateSeq += 1;
    lastHydratedAt = now;
    lastSilentAttemptAt = now;
    hasSilentAttempt = true;
    const current = get();
    const unchanged = current.activityLoaded && areActivityItemsEqual(current.activityItems, items);
    if (unchanged && !current.activityLoading && current.activityError === null) {
      return;
    }
    set({
      ...(unchanged ? {} : { activityItems: items }),
      activityLoaded: true,
      activityError: null,
    });
  },

  removeActivityItem(id) {
    hydrateSeq += 1;
    set((s) => ({
      activityItems: s.activityItems.filter(
        (item) => item.id !== id && item.workflowInstanceId !== id
      ),
    }));
  },

  async processQueuedCapture(id) {
    const result = await processQueuedCaptureNow(id);
    lastHydratedAt = 0;
    hydrateSeq += 1;
    await get().hydrate({ force: true });
    return result;
  },

  async flushQueuedBatch() {
    const result = await flushCaptureBatch();
    lastHydratedAt = 0;
    hydrateSeq += 1;
    await get().hydrate({ force: true });
    return result;
  },

  async hydrate(options) {
    const force = options?.force === true;
    const silent = options?.silent === true;
    if (force) {
      if (trailingTimer) {
        clearTimeout(trailingTimer);
        trailingTimer = null;
      }
      trailingPending = false;
      await executeHydrate(true, true, set, get);
      resolvePendingTrailing();
      return;
    }
    if (!silent) {
      if (inflightHydrate) return inflightHydrate;
      if (
        get().activityLoaded &&
        lastHydratedAt > 0 &&
        Date.now() - lastHydratedAt < HYDRATE_FRESHNESS_MS
      ) {
        return;
      }
      if (trailingTimer) {
        clearTimeout(trailingTimer);
        trailingTimer = null;
      }
      trailingPending = false;
      await executeHydrate(false, false, set, get);
      resolvePendingTrailing();
      return;
    }

    const elapsed = hasSilentAttempt ? Date.now() - lastSilentAttemptAt : HYDRATE_THROTTLE_MS;
    if (inflightHydrate) {
      return scheduleTrailingHydrate(Math.max(0, HYDRATE_THROTTLE_MS - elapsed), set, get);
    }
    if (hasSilentAttempt && elapsed < HYDRATE_THROTTLE_MS) {
      return scheduleTrailingHydrate(HYDRATE_THROTTLE_MS - elapsed, set, get);
    }
    return executeHydrate(true, false, set, get);
  },
}));

useCaptureStore.subscribe((state, prevState) => {
  if (prevState.activityLoaded && !state.activityLoaded) {
    resetCaptureStoreTimersForTests();
  }
});
