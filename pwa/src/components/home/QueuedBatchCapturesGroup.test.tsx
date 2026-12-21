import { describe, it, expect, vi, beforeEach } from 'vitest';
import { getImageUrl } from '@/lib/imageUtils';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { CaptureActivityItem } from '@/lib/api/captures';
import { demoSession } from '@/lib/api/demo-session';

const apiMocks = vi.hoisted(() => ({
  getCaptureActivity: vi.fn(),
  processQueuedCaptureNow: vi.fn(),
  flushCaptureBatch: vi.fn(),
  getCaptureFailureDetails: vi.fn(),
  retryCaptureFailure: vi.fn(),
  clearCaptureFailure: vi.fn(),
}));

vi.mock('@/lib/api/captures', () => ({
  getCaptureActivity: (...args: unknown[]) => apiMocks.getCaptureActivity(...args),
  processQueuedCaptureNow: (...args: unknown[]) => apiMocks.processQueuedCaptureNow(...args),
  flushCaptureBatch: (...args: unknown[]) => apiMocks.flushCaptureBatch(...args),
  getCaptureFailureDetails: (...args: unknown[]) => apiMocks.getCaptureFailureDetails(...args),
  retryCaptureFailure: (...args: unknown[]) => apiMocks.retryCaptureFailure(...args),
  clearCaptureFailure: (...args: unknown[]) => apiMocks.clearCaptureFailure(...args),
}));

let mockLocale: 'en' | 'fr' = 'en';

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: mockLocale, setCurrentLocale: vi.fn() }),
}));

vi.mock('next/link', () => ({
  default: ({ children, href, ...rest }: any) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import { useCaptureStore, resetCaptureStoreTimersForTests } from '@/store/captureStore';
import { CaptureActivitySheet } from './CaptureActivitySheet';
import { QueuedBatchCapturesGroup } from './QueuedBatchCapturesGroup';

function createDemoAiUnavailableError() {
  const message =
    'AI recipe import and generation are unavailable in Demo Mode. Explore the prepared recipes instead.';
  return Object.assign(new Error(message), {
    responseStatusCode: 403,
    status: 403,
    code: 'DEMO_AI_UNAVAILABLE' as const,
    messageEscaped: message,
  });
}

function buildQueuedItem(overrides: Partial<CaptureActivityItem> = {}): CaptureActivityItem {
  return {
    id: 'q-1',
    workflowInstanceId: 'wf-q1',
    recipeId: 'rec-q1',
    stage: 'queued_batch',
    batchSubstate: 'collecting',
    canProcessNow: true,
    imageCount: 2,
    title: 'Aunt Marie’s Tourtière',
    sourceWorkflowId: 'recipe-import',
    sourceType: 'photos',
    stepName: null,
    stepLabel: null,
    previewText: null,
    friendlyReason: null,
    retryCount: 0,
    isReady: false,
    isSuspectedDuplicate: false,
    updatedAt: '2026-12-16T10:00:00Z',
    ...overrides,
  };
}

describe('QueuedBatchCapturesGroup (with real captureStore)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocale = 'en';
    demoSession.generation = null;
    demoSession.resetRequired = false;
    resetCaptureStoreTimersForTests();
    useCaptureStore.setState({
      pendingRecipes: [],
      activityItems: [],
      activityLoaded: true,
      activityLoading: false,
      activityError: null,
    });
  });

  it('renders Queued overnight (N), thumbnail only when imageCount > 0, and honest substate copy', () => {
    const items = [
      buildQueuedItem({
        id: 'q-photo',
        workflowInstanceId: 'wf-photo',
        recipeId: 'rec-photo',
        batchSubstate: 'collecting',
        imageCount: 2,
        title: 'Aunt Marie’s Tourtière',
      }),
      buildQueuedItem({
        id: 'q-url',
        workflowInstanceId: 'wf-url',
        recipeId: 'rec-url',
        batchSubstate: 'submitted',
        imageCount: 0,
        title: 'Maple Glazed Salmon',
      }),
      buildQueuedItem({
        id: 'q-null',
        workflowInstanceId: 'wf-null',
        recipeId: 'rec-null',
        batchSubstate: null,
        imageCount: 0,
        title: 'Mystery Stew',
      }),
    ];
    useCaptureStore.getState().applyActivityItems(items);

    const { container } = render(<QueuedBatchCapturesGroup items={items} />);

    expect(screen.getByRole('heading', { name: 'Queued overnight (3)' })).toBeInTheDocument();
    expect(container.querySelector('.animate-spin')).toBeNull();

    const thumb = screen.getByTestId('queued-batch-thumb-rec-photo');
    expect(thumb).toHaveAttribute('src', getImageUrl('/api/recipes/rec-photo/original/0'));
    expect(screen.queryByTestId('queued-batch-thumb-rec-url')).toBeNull();

    expect(screen.getByTestId('queued-batch-row-wf-photo')).toHaveTextContent(
      'Waiting for next batch'
    );
    expect(screen.getByTestId('queued-batch-row-wf-url')).toHaveTextContent(
      'Queued for tonight · Ready within 24h'
    );
    expect(screen.queryByTestId('queued-batch-substate-wf-null')).toBeNull();
  });

  it('appends demoGeneration to original/0 thumbnail URL in Demo Mode', () => {
    demoSession.generation = 'demo-gen-7';
    const items = [buildQueuedItem({ imageCount: 1, recipeId: 'rec-demo' })];
    render(<QueuedBatchCapturesGroup items={items} />);

    expect(screen.getByTestId('queued-batch-thumb-rec-demo')).toHaveAttribute(
      'src',
      getImageUrl('/api/recipes/rec-demo/original/0?demoGeneration=demo-gen-7')
    );
  });

  it('shows Start overnight run only when at least one item is collecting and hides Process now when canProcessNow is false', () => {
    const submittedOnly = [
      buildQueuedItem({
        id: 'q-1',
        workflowInstanceId: 'wf-1',
        batchSubstate: 'submitted',
        canProcessNow: false,
      }),
      buildQueuedItem({
        id: 'q-2',
        workflowInstanceId: 'wf-2',
        batchSubstate: null,
        canProcessNow: true,
      }),
    ];

    const { rerender } = render(<QueuedBatchCapturesGroup items={submittedOnly} />);
    expect(screen.queryByTestId('action-start-overnight-run')).toBeNull();
    expect(screen.queryByTestId('action-process-now-wf-1')).toBeNull();

    const procBtn = screen.getByTestId('action-process-now-wf-2');
    expect(procBtn).toHaveClass('min-h-12', 'w-full', 'text-hearth-ink');
    expect(procBtn.className).not.toContain('garden');

    const withCollecting = [
      ...submittedOnly,
      buildQueuedItem({
        id: 'q-3',
        workflowInstanceId: 'wf-3',
        batchSubstate: 'collecting',
        canProcessNow: true,
      }),
    ];
    rerender(<QueuedBatchCapturesGroup items={withCollecting} />);
    const flushBtn = screen.getByTestId('action-start-overnight-run');
    expect(flushBtn).toHaveClass('min-h-12', 'text-hearth-ink');
    expect(flushBtn.className).not.toContain('garden');
  });

  it('locks against double taps on Process now, preserves layout, and re-hydrates item into Preparing', async () => {
    const queued = buildQueuedItem({
      id: 'act-q1',
      workflowInstanceId: 'wf-q1',
      recipeId: 'rec-q1',
      title: 'Aunt Marie’s Tourtière',
    });
    useCaptureStore.getState().applyActivityItems([queued]);

    let resolveProcess!: (v: unknown) => void;
    apiMocks.processQueuedCaptureNow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveProcess = resolve;
        })
    );
    apiMocks.getCaptureActivity.mockResolvedValueOnce([
      {
        ...queued,
        stage: 'preparing',
        batchSubstate: null,
        canProcessNow: false,
        stepName: 'generate_hero',
        stepLabel: 'Creating photo',
      },
    ]);

    render(<CaptureActivitySheet open onClose={vi.fn()} />);

    const btn = screen.getByTestId('action-process-now-wf-q1');
    act(() => {
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      btn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(apiMocks.processQueuedCaptureNow).toHaveBeenCalledTimes(1);
    expect(apiMocks.processQueuedCaptureNow).toHaveBeenCalledWith('wf-q1');
    expect(btn).toBeDisabled();
    expect(btn).toHaveTextContent('Starting now…');
    expect(btn.querySelector('.animate-spin')).toBeNull();

    resolveProcess({ promoted: true, workflowInstanceId: 'wf-q1', recipeId: 'rec-q1' });

    await waitFor(() => {
      expect(screen.getByTestId('activity-preparing-act-q1')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('queued-batch-group')).toBeNull();
  });

  it('keeps row, shows inline alert, and allows retry when Process now fails (including 403 DemoAiUnavailable)', async () => {
    const queued = buildQueuedItem({ id: 'act-q1', workflowInstanceId: 'wf-q1' });
    useCaptureStore.getState().applyActivityItems([queued]);

    apiMocks.processQueuedCaptureNow
      .mockRejectedValueOnce(createDemoAiUnavailableError())
      .mockResolvedValueOnce({ promoted: true, workflowInstanceId: 'wf-q1', recipeId: 'rec-q1' });
    apiMocks.getCaptureActivity.mockResolvedValueOnce([
      { ...queued, stage: 'preparing', batchSubstate: null, canProcessNow: false },
    ]);

    render(<QueuedBatchCapturesGroup items={[queued]} />);

    const btn = screen.getByTestId('action-process-now-wf-q1');
    fireEvent.click(btn);

    const alert = await screen.findByTestId('process-now-error-wf-q1');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(alert).toHaveClass('text-hearth-ink');
    expect(screen.getByTestId('queued-batch-row-wf-q1')).toBeInTheDocument();
    expect(btn).not.toBeDisabled();

    fireEvent.click(btn);
    await waitFor(() => expect(apiMocks.processQueuedCaptureNow).toHaveBeenCalledTimes(2));
  });

  it('locks Start overnight run against double taps, treats 0 flushed items as success, and updates collecting to submitted', async () => {
    const queued = buildQueuedItem({
      id: 'act-q1',
      workflowInstanceId: 'wf-q1',
      batchSubstate: 'collecting',
    });
    useCaptureStore.getState().applyActivityItems([queued]);

    let resolveFlush!: (v: unknown) => void;
    apiMocks.flushCaptureBatch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFlush = resolve;
        })
    );
    apiMocks.getCaptureActivity.mockResolvedValueOnce([{ ...queued, batchSubstate: 'submitted' }]);

    render(<CaptureActivitySheet open onClose={vi.fn()} />);

    const flushBtn = screen.getByTestId('action-start-overnight-run');
    act(() => {
      flushBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      flushBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(apiMocks.flushCaptureBatch).toHaveBeenCalledTimes(1);
    expect(flushBtn).toBeDisabled();
    expect(flushBtn).toHaveTextContent('Starting overnight run…');

    resolveFlush({ flushedBuckets: 0, flushedItems: 0 });

    await waitFor(() => {
      expect(screen.getByTestId('queued-batch-row-wf-q1')).toHaveTextContent(
        'Queued for tonight · Ready within 24h'
      );
    });
    expect(screen.queryByTestId('flush-batch-error')).toBeNull();
    expect(screen.queryByTestId('action-start-overnight-run')).toBeNull();
  });

  it('shows inline alert and preserves items when Start overnight run fails', async () => {
    const queued = buildQueuedItem({ workflowInstanceId: 'wf-q1', batchSubstate: 'collecting' });
    useCaptureStore.getState().applyActivityItems([queued]);
    apiMocks.flushCaptureBatch.mockRejectedValueOnce(new Error('503 Busy'));

    render(<QueuedBatchCapturesGroup items={[queued]} />);

    fireEvent.click(screen.getByTestId('action-start-overnight-run'));

    const alert = await screen.findByTestId('flush-batch-error');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(screen.getByTestId('queued-batch-row-wf-q1')).toHaveTextContent(
      'Waiting for next batch'
    );
  });

  it('renders natural Canadian French copy', () => {
    mockLocale = 'fr';
    const items = [
      buildQueuedItem({ workflowInstanceId: 'wf-1', batchSubstate: 'collecting' }),
      buildQueuedItem({ id: 'q-2', workflowInstanceId: 'wf-2', batchSubstate: 'submitted' }),
    ];

    render(<QueuedBatchCapturesGroup items={items} />);

    expect(screen.getByRole('heading', { name: 'En file pour la nuit (2)' })).toBeInTheDocument();
    expect(screen.getByTestId('action-start-overnight-run')).toHaveTextContent(
      'Lancer le traitement (24 h)'
    );
    expect(screen.getByTestId('action-process-now-wf-1')).toHaveTextContent(
      'Préparer maintenant (~2 min)'
    );
    expect(screen.getByTestId('queued-batch-row-wf-1')).toHaveTextContent(
      'En attente du prochain lot'
    );
    expect(screen.getByTestId('queued-batch-row-wf-2')).toHaveTextContent(
      'En cours pour demain · Prête sous 24 h'
    );
  });
});
