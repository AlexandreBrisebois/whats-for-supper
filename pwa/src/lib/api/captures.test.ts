import { RetryHandlerOptions } from '@microsoft/kiota-http-fetchlibrary';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { flushCaptureBatch, getCaptureActivity, processQueuedCaptureNow } from './captures';

const mockFlushPost = vi.fn();
const mockActivityGet = vi.fn();
const mockProcessNowPost = vi.fn();
const mockById = vi.fn((_id: string) => ({
  processNow: {
    post: (...args: unknown[]) => mockProcessNowPost(...args),
  },
}));

vi.mock('./api-client', () => ({
  apiClient: {
    api: {
      captures: {
        activity: {
          get: (...args: unknown[]) => mockActivityGet(...args),
        },
        batch: {
          flush: {
            post: (...args: unknown[]) => mockFlushPost(...args),
          },
        },
        byId: (id: string) => mockById(id),
      },
    },
  },
}));

describe('flushCaptureBatch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('posts to /api/captures/batch/flush with noReplay and returns flushed counts', async () => {
    mockFlushPost.mockResolvedValueOnce({
      data: { flushedBuckets: 2, flushedItems: 7 },
    });

    const result = await flushCaptureBatch();

    expect(mockFlushPost).toHaveBeenCalledTimes(1);
    const config = mockFlushPost.mock.calls[0]?.[0] as { options?: unknown[] } | undefined;
    expect(config?.options?.[0]).toBeInstanceOf(RetryHandlerOptions);
    expect((config?.options?.[0] as RetryHandlerOptions).maxRetries).toBe(0);
    expect(result).toEqual({ flushedBuckets: 2, flushedItems: 7 });
  });

  it('defaults missing counts to zero', async () => {
    mockFlushPost.mockResolvedValueOnce(undefined);

    const result = await flushCaptureBatch();

    expect(result).toEqual({ flushedBuckets: 0, flushedItems: 0 });
  });
});

describe('getCaptureActivity', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('maps queued_batch items with batchSubstate, canProcessNow, and imageCount', async () => {
    mockActivityGet.mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'act-1',
            workflowInstanceId: 'wf-1',
            recipeId: 'rec-1',
            stage: 'queued_batch',
            batchSubstate: 'collecting',
            canProcessNow: true,
            imageCount: 3,
            title: 'Aunt Marie Tourtiere',
            retryCount: 0,
            isReady: false,
            isSuspectedDuplicate: false,
            updatedAt: new Date('2026-12-16T10:00:00Z'),
          },
          {
            id: 'act-2',
            workflowInstanceId: 'wf-2',
            recipeId: 'rec-2',
            stage: 'queued_batch',
            batchSubstate: 'submitted',
            canProcessNow: false,
            imageCount: 0,
            title: 'Maple Salmon',
            retryCount: 0,
            isReady: false,
            isSuspectedDuplicate: false,
            updatedAt: '2026-12-16T11:00:00Z',
          },
        ],
      },
    });

    const items = await getCaptureActivity();

    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: 'act-1',
      workflowInstanceId: 'wf-1',
      recipeId: 'rec-1',
      stage: 'queued_batch',
      batchSubstate: 'collecting',
      canProcessNow: true,
      imageCount: 3,
      updatedAt: '2026-12-16T10:00:00.000Z',
    });
    expect(items[1]).toMatchObject({
      id: 'act-2',
      stage: 'queued_batch',
      batchSubstate: 'submitted',
      canProcessNow: false,
      imageCount: 0,
    });
  });

  it('normalizes invalid batchSubstate, negative imageCount, and missing stage safely', async () => {
    mockActivityGet.mockResolvedValueOnce({
      data: {
        items: [
          {
            id: 'act-3',
            stage: '',
            batchSubstate: 'unexpected',
            imageCount: -5,
            title: 'Fallback item',
          },
          {
            id: 'act-4',
            stage: 'future_stage',
            batchSubstate: null,
            imageCount: Number.NaN,
            title: 'Unknown stage item',
          },
        ],
      },
    });

    const items = await getCaptureActivity();

    expect(items[0]).toMatchObject({
      stage: 'preparing',
      batchSubstate: null,
      canProcessNow: false,
      imageCount: 0,
    });
    expect(items[1]).toMatchObject({
      stage: 'future_stage',
      batchSubstate: null,
      canProcessNow: false,
      imageCount: 0,
    });
  });
});

describe('processQueuedCaptureNow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('posts to /api/captures/{id}/process-now with noReplay and maps response', async () => {
    mockProcessNowPost.mockResolvedValueOnce({
      data: {
        promoted: true,
        workflowInstanceId: 'wf-99',
        recipeId: 'rec-99',
      },
    });

    const result = await processQueuedCaptureNow('wf-99');

    expect(mockById).toHaveBeenCalledWith('wf-99');
    expect(mockProcessNowPost).toHaveBeenCalledTimes(1);
    const config = mockProcessNowPost.mock.calls[0]?.[0] as { options?: unknown[] } | undefined;
    expect(config?.options?.[0]).toBeInstanceOf(RetryHandlerOptions);
    expect((config?.options?.[0] as RetryHandlerOptions).maxRetries).toBe(0);
    expect(result).toEqual({
      promoted: true,
      workflowInstanceId: 'wf-99',
      recipeId: 'rec-99',
    });
  });

  it('defaults missing response fields safely', async () => {
    mockProcessNowPost.mockResolvedValueOnce(undefined);

    const result = await processQueuedCaptureNow('wf-100');

    expect(result).toEqual({
      promoted: false,
      workflowInstanceId: 'wf-100',
      recipeId: null,
    });
  });
});
