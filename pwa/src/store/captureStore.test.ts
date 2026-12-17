import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getCaptureActivity: vi.fn(),
  processQueuedCaptureNow: vi.fn(),
  flushCaptureBatch: vi.fn(),
}));

vi.mock('@/lib/api/captures', () => ({
  getCaptureActivity: (...args: unknown[]) => mocks.getCaptureActivity(...args),
  processQueuedCaptureNow: (...args: unknown[]) => mocks.processQueuedCaptureNow(...args),
  flushCaptureBatch: (...args: unknown[]) => mocks.flushCaptureBatch(...args),
}));

import { useCaptureStore, resetCaptureStoreTimersForTests } from './captureStore';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.getCaptureActivity.mockReset();
  mocks.processQueuedCaptureNow.mockReset();
  mocks.flushCaptureBatch.mockReset();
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

describe('captureStore — hydrate coalescing and freshness guard', () => {
  it('coalesces concurrent hydrate calls and skips repeat calls within the short freshness window', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const items = [{ id: 'act-1', workflowInstanceId: 'wf-1', status: 'running' }] as any[];
    mocks.getCaptureActivity.mockResolvedValue(items);

    await Promise.all([useCaptureStore.getState().hydrate(), useCaptureStore.getState().hydrate()]);
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);
    expect(useCaptureStore.getState().activityItems).toEqual(items);

    await useCaptureStore.getState().hydrate();
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);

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

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(500);
    await Promise.all(pendingRefreshes);

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
    expect(useCaptureStore.getState().activityItems).toEqual(updatedItems);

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
    mocks.getCaptureActivity.mockResolvedValueOnce([{ ...initialItems[0] }]);
    await useCaptureStore.getState().hydrate({ silent: true });

    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
    expect(subscriber).not.toHaveBeenCalled();
    expect(useCaptureStore.getState().activityItems).toBe(storedRef);

    await vi.advanceTimersByTimeAsync(600);
    const changedItems = [{ ...initialItems[0], stepName: 'synthesize_recipe' }] as any[];
    mocks.getCaptureActivity.mockResolvedValueOnce(changedItems);
    await useCaptureStore.getState().hydrate({ silent: true });

    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(useCaptureStore.getState().activityItems).toEqual(changedItems);
    unsubscribe();
  });
});

describe('captureStore — queued_batch promotion, flush, and stale-hydrate ordering', () => {
  const queuedItem = {
    id: 'q-1',
    workflowInstanceId: 'wf-q1',
    recipeId: 'rec-q1',
    stage: 'queued_batch' as const,
    batchSubstate: 'collecting' as const,
    canProcessNow: true,
    imageCount: 1,
    title: 'Tourtière',
    retryCount: 0,
    isReady: false,
    isSuspectedDuplicate: false,
    updatedAt: '2026-12-16T10:00:00Z',
  };

  it('processQueuedCapture promotes via API and force-hydrates past freshness window', async () => {
    mocks.getCaptureActivity.mockResolvedValueOnce([queuedItem]);
    await useCaptureStore.getState().hydrate();

    const preparingItem = {
      ...queuedItem,
      stage: 'preparing' as const,
      batchSubstate: null,
      canProcessNow: false,
      stepName: 'generate_hero',
    };
    mocks.processQueuedCaptureNow.mockResolvedValueOnce({
      promoted: true,
      workflowInstanceId: 'wf-q1',
      recipeId: 'rec-q1',
    });
    mocks.getCaptureActivity.mockResolvedValueOnce([preparingItem]);

    await useCaptureStore.getState().processQueuedCapture('wf-q1');

    expect(mocks.processQueuedCaptureNow).toHaveBeenCalledWith('wf-q1');
    expect(mocks.getCaptureActivity).toHaveBeenCalledTimes(2);
    expect(useCaptureStore.getState().activityItems).toEqual([preparingItem]);
  });

  it('processQueuedCapture propagates errors without clearing existing activityItems', async () => {
    useCaptureStore.getState().applyActivityItems([queuedItem]);
    mocks.processQueuedCaptureNow.mockRejectedValueOnce(new Error('409 Conflict'));

    await expect(useCaptureStore.getState().processQueuedCapture('wf-q1')).rejects.toThrow(
      '409 Conflict'
    );
    expect(useCaptureStore.getState().activityItems).toEqual([queuedItem]);
  });

  it('flushQueuedBatch handles 0 flushed items as success and force-hydrates to submitted', async () => {
    useCaptureStore.getState().applyActivityItems([queuedItem]);
    mocks.flushCaptureBatch.mockResolvedValueOnce({ flushedBuckets: 0, flushedItems: 0 });
    const submittedItem = { ...queuedItem, batchSubstate: 'submitted' as const };
    mocks.getCaptureActivity.mockResolvedValueOnce([submittedItem]);

    const res = await useCaptureStore.getState().flushQueuedBatch();

    expect(res).toEqual({ flushedBuckets: 0, flushedItems: 0 });
    expect(mocks.flushCaptureBatch).toHaveBeenCalledTimes(1);
    expect(useCaptureStore.getState().activityItems).toEqual([submittedItem]);
  });

  it('flushQueuedBatch propagates error without mutating activityItems', async () => {
    useCaptureStore.getState().applyActivityItems([queuedItem]);
    mocks.flushCaptureBatch.mockRejectedValueOnce(new Error('503 Busy'));

    await expect(useCaptureStore.getState().flushQueuedBatch()).rejects.toThrow('503 Busy');
    expect(useCaptureStore.getState().activityItems).toEqual([queuedItem]);
  });

  it('prevents an older in-flight hydrate from resurrecting a promoted item as queued_batch', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-16T10:00:00Z'));
    useCaptureStore.getState().applyActivityItems([queuedItem]);
    await vi.advanceTimersByTimeAsync(600);

    let resolveStale!: (items: unknown[]) => void;
    mocks.getCaptureActivity.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStale = resolve;
        })
    );

    const staleHydratePromise = useCaptureStore.getState().hydrate({ silent: true });
    expect(resolveStale).toBeDefined();

    const promotedItem = {
      ...queuedItem,
      stage: 'preparing' as const,
      batchSubstate: null,
      canProcessNow: false,
    };
    mocks.processQueuedCaptureNow.mockResolvedValueOnce({
      promoted: true,
      workflowInstanceId: 'wf-q1',
      recipeId: 'rec-q1',
    });
    mocks.getCaptureActivity.mockResolvedValueOnce([promotedItem]);

    await useCaptureStore.getState().processQueuedCapture('wf-q1');
    expect(useCaptureStore.getState().activityItems[0]?.stage).toBe('preparing');

    resolveStale([queuedItem]);
    await staleHydratePromise;

    expect(useCaptureStore.getState().activityItems[0]?.stage).toBe('preparing');
  });
});
