import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCaptureActivity: vi.fn(),
}));

vi.mock('@/lib/api/captures', () => ({
  getCaptureActivity: (...args: unknown[]) => mocks.getCaptureActivity(...args),
}));

import { useCaptureStore, resetCaptureStoreTimersForTests } from './captureStore';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCaptureActivity.mockReset();
  resetCaptureStoreTimersForTests();
  useCaptureStore.setState({
    pendingRecipes: [],
    activityItems: [],
    activityLoaded: false,
    activityLoading: false,
    activityError: null,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('captureStore — addPending', () => {
  it('adds a recipe to the pending queue', () => {
    useCaptureStore.getState().addPending({ recipeId: 'abc-123', name: 'Lasagna' });
    const pending = useCaptureStore.getState().pendingRecipes;
    expect(pending).toHaveLength(1);
    expect(pending[0]?.recipeId).toBe('abc-123');
    expect(pending[0]?.name).toBe('Lasagna');
    expect(pending[0]?.submittedAt).toBeGreaterThan(0);
  });

  it('adds multiple recipes independently', () => {
    useCaptureStore.getState().addPending({ recipeId: 'r1' });
    useCaptureStore.getState().addPending({ recipeId: 'r2', name: 'Tacos' });
    expect(useCaptureStore.getState().pendingRecipes).toHaveLength(2);
  });

  it('works without a name (name is optional)', () => {
    useCaptureStore.getState().addPending({ recipeId: 'no-name' });
    const entry = useCaptureStore.getState().pendingRecipes[0];
    expect(entry).toBeDefined();
    expect(entry?.name).toBeUndefined();
  });
});

describe('captureStore — removePending', () => {
  it('removes the matching recipe from the queue', () => {
    useCaptureStore.getState().addPending({ recipeId: 'r1' });
    useCaptureStore.getState().addPending({ recipeId: 'r2' });
    useCaptureStore.getState().removePending('r1');
    const pending = useCaptureStore.getState().pendingRecipes;
    expect(pending).toHaveLength(1);
    expect(pending[0]?.recipeId).toBe('r2');
  });

  it('is a no-op when the recipeId is not in the queue', () => {
    useCaptureStore.getState().addPending({ recipeId: 'r1' });
    useCaptureStore.getState().removePending('does-not-exist');
    expect(useCaptureStore.getState().pendingRecipes).toHaveLength(1);
  });

  it('leaves the queue empty when the last entry is removed', () => {
    useCaptureStore.getState().addPending({ recipeId: 'only' });
    useCaptureStore.getState().removePending('only');
    expect(useCaptureStore.getState().pendingRecipes).toHaveLength(0);
  });
});

describe('captureStore — getPending', () => {
  it('returns the entry when the recipe is pending', () => {
    useCaptureStore.getState().addPending({ recipeId: 'r1', name: 'Pasta' });
    const entry = useCaptureStore.getState().getPending('r1');
    expect(entry).toBeDefined();
    expect(entry?.name).toBe('Pasta');
  });

  it('returns undefined when the recipe is not pending', () => {
    const entry = useCaptureStore.getState().getPending('not-here');
    expect(entry).toBeUndefined();
  });

  it('returns undefined after the recipe has been removed', () => {
    useCaptureStore.getState().addPending({ recipeId: 'r1' });
    useCaptureStore.getState().removePending('r1');
    expect(useCaptureStore.getState().getPending('r1')).toBeUndefined();
  });
});

describe('captureStore — hydrate coalescing and freshness guard', () => {
  it('coalesces concurrent hydrate calls and skips repeat calls within the short freshness window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const items = [{ id: 'act-1', workflowInstanceId: 'wf-1', status: 'running' }] as any[];
    mocks.getCaptureActivity.mockResolvedValue(items);

    await Promise.all([useCaptureStore.getState().hydrate(), useCaptureStore.getState().hydrate()]);
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);
    expect(useCaptureStore.getState().activityItems).toEqual(items);

    // Immediate sequential call within freshness window should be skipped
    await useCaptureStore.getState().hydrate();
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);

    // After freshness window expires, hydrate fetches again
    vi.advanceTimersByTime(2500);
    await useCaptureStore.getState().hydrate();
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
  });

  it('coalesces a burst of 10 rapid silent hydrate calls within 100ms after initial hydration into at most 1 in-flight + 1 trailing call', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const initialItems = [
      {
        id: 'act-1',
        workflowInstanceId: 'wf-1',
        recipeId: 'r-1',
        stage: 'preparing',
        title: 'Chili',
        stepName: 'extract_recipe',
        retryCount: 0,
        isReady: false,
        isSuspectedDuplicate: false,
        updatedAt: '2026-05-07T12:00:00Z',
      },
    ] as any[];
    const updatedItems = [
      {
        ...initialItems[0],
        stage: 'indexing',
        stepName: 'index_recipe',
        updatedAt: '2026-05-07T12:00:01Z',
      },
    ] as any[];

    mocks.getCaptureActivity.mockResolvedValueOnce(initialItems);
    await useCaptureStore.getState().hydrate();
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);

    mocks.getCaptureActivity.mockResolvedValue(updatedItems);

    const pendingRefreshes: Promise<void>[] = [];
    for (let i = 0; i < 10; i++) {
      pendingRefreshes.push(useCaptureStore.getState().hydrate({ silent: true }));
      await vi.advanceTimersByTimeAsync(10);
    }

    // Within 100ms of initial hydration, no extra eager call fires mid-burst
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);

    // After the ~500ms trailing window elapses, exactly 1 trailing fetch runs
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all(pendingRefreshes);

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
    expect(useCaptureStore.getState().activityItems).toEqual(updatedItems);

    // Burst starting past the throttle window with an in-flight request: at most 1 in-flight + 1 trailing
    await vi.advanceTimersByTimeAsync(600);
    let resolveInflight!: (value: any[]) => void;
    mocks.getCaptureActivity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveInflight = resolve;
        })
    );
    const laterItems = [
      {
        ...updatedItems[0],
        stage: 'enriching',
        isReady: true,
        updatedAt: '2026-05-07T12:00:03Z',
      },
    ] as any[];

    const burst2: Promise<void>[] = [];
    burst2.push(useCaptureStore.getState().hydrate({ silent: true }));
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(3);

    mocks.getCaptureActivity.mockResolvedValue(laterItems);
    for (let i = 0; i < 9; i++) {
      await vi.advanceTimersByTimeAsync(10);
      burst2.push(useCaptureStore.getState().hydrate({ silent: true }));
    }
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(3);

    resolveInflight(updatedItems);
    await vi.advanceTimersByTimeAsync(500);
    await Promise.all(burst2);

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(4);
    expect(useCaptureStore.getState().activityItems).toEqual(laterItems);
  });

  it('keeps activityLoading false throughout silent background refreshes after initial hydration', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const initialItems = [
      {
        id: 'act-1',
        workflowInstanceId: 'wf-1',
        recipeId: 'r-1',
        stage: 'preparing',
        title: 'Chili',
        retryCount: 0,
        isReady: false,
        isSuspectedDuplicate: false,
        updatedAt: '2026-05-07T12:00:00Z',
      },
    ] as any[];
    mocks.getCaptureActivity.mockResolvedValueOnce(initialItems);
    await useCaptureStore.getState().hydrate();
    expect(useCaptureStore.getState().activityLoaded).toBe(true);
    expect(useCaptureStore.getState().activityLoading).toBe(false);

    await vi.advanceTimersByTimeAsync(600);

    let resolveRefresh!: (value: any[]) => void;
    mocks.getCaptureActivity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        })
    );

    const observedLoadingFlags: boolean[] = [];
    const unsubscribe = useCaptureStore.subscribe((state) => {
      observedLoadingFlags.push(state.activityLoading);
    });

    const refreshPromise = useCaptureStore.getState().hydrate({ silent: true });
    expect(useCaptureStore.getState().activityLoading).toBe(false);
    expect(useCaptureStore.getState().activityItems).toEqual(initialItems);

    const nextItems = [{ ...initialItems[0], stage: 'indexing' }] as any[];
    resolveRefresh(nextItems);
    await refreshPromise;
    unsubscribe();

    expect(observedLoadingFlags.every((flag) => flag === false)).toBe(true);
    expect(useCaptureStore.getState().activityLoading).toBe(false);
    expect(useCaptureStore.getState().activityItems).toEqual(nextItems);
  });

  it('skips store state mutation and subscriber notifications when refreshed activity items are structurally unchanged', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const initialItems = [
      {
        id: 'act-1',
        workflowInstanceId: 'wf-1',
        recipeId: 'r-1',
        stage: 'preparing',
        title: 'Chili',
        stepName: 'extract_recipe',
        retryCount: 0,
        isReady: false,
        isSuspectedDuplicate: false,
        updatedAt: '2026-05-07T12:00:00Z',
      },
    ] as any[];
    mocks.getCaptureActivity.mockResolvedValueOnce(initialItems);
    await useCaptureStore.getState().hydrate();

    const storedRef = useCaptureStore.getState().activityItems;
    const subscriber = vi.fn();
    const unsubscribe = useCaptureStore.subscribe(subscriber);

    await vi.advanceTimersByTimeAsync(600);
    // Fresh array + object instances, structurally identical values
    mocks.getCaptureActivity.mockResolvedValueOnce([{ ...initialItems[0] }]);
    await useCaptureStore.getState().hydrate({ silent: true });

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
    expect(subscriber).not.toHaveBeenCalled();
    expect(useCaptureStore.getState().activityItems).toBe(storedRef);

    // When a field changes, subscribers are notified once
    await vi.advanceTimersByTimeAsync(600);
    const changedItems = [{ ...initialItems[0], stepName: 'synthesize_recipe' }] as any[];
    mocks.getCaptureActivity.mockResolvedValueOnce(changedItems);
    await useCaptureStore.getState().hydrate({ silent: true });

    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(useCaptureStore.getState().activityItems).toEqual(changedItems);
    unsubscribe();
  });
});
