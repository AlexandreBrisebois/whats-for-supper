import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { CaptureActivityItem } from '@/lib/api/captures';

const mockHydrate = vi.fn().mockResolvedValue(undefined);
const mockRemoveActivityItem = vi.fn();

let mockState = {
  pendingRecipes: [] as Array<{ recipeId: string; name?: string; submittedAt: number }>,
  activityItems: [] as CaptureActivityItem[],
  activityLoaded: true,
  activityLoading: false,
  activityError: null as string | null,
  hydrate: mockHydrate,
  applyActivityItems: vi.fn(),
  removeActivityItem: mockRemoveActivityItem,
  addPending: vi.fn(),
  removePending: vi.fn(),
  getPending: vi.fn(),
};

vi.mock('@/store/captureStore', () => ({
  useCaptureStore: Object.assign(
    (selector: (state: typeof mockState) => unknown) => selector(mockState),
    { getState: () => mockState }
  ),
}));

let mockLocale: 'en' | 'fr' = 'en';

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: mockLocale, setCurrentLocale: vi.fn() }),
}));

vi.mock('@/components/home/CaptureActivitySheet', () => ({
  CaptureActivitySheet: ({ open, onClose }: { open: boolean; onClose: () => void }) =>
    open ? (
      <div data-testid="capture-activity-sheet-mock">
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    ) : null,
}));

import { CaptureActivityBar } from './CaptureActivityBar';

function buildItem(overrides: Partial<CaptureActivityItem> = {}): CaptureActivityItem {
  return {
    id: 'act-1',
    workflowInstanceId: 'wf-1',
    recipeId: 'rec-1',
    stage: 'preparing',
    batchSubstate: null,
    canProcessNow: false,
    imageCount: 0,
    title: 'Grandma Chili',
    sourceWorkflowId: 'goto-synthesis',
    sourceType: 'description',
    stepName: 'synthesize_recipe',
    stepLabel: 'Writing recipe',
    previewText: 'Grandma slow chili',
    friendlyReason: null,
    retryCount: 0,
    isReady: false,
    isSuspectedDuplicate: false,
    updatedAt: '2026-11-24T12:00:00Z',
    ...overrides,
  };
}

describe('CaptureActivityBar', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockLocale = 'en';
    mockState = {
      ...mockState,
      pendingRecipes: [],
      activityItems: [],
    };
  });

  it('renders nothing when no captures exist without fetching on mount', () => {
    const { container } = render(<CaptureActivityBar />);
    expect(mockHydrate).not.toHaveBeenCalled();
    expect(container.firstChild).toBeNull();
  });

  it('renders single preparing item with step label, progress bar, and zero + Add another button', () => {
    mockState.activityItems = [buildItem()];
    const { container } = render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toBeInTheDocument();
    expect(bar).toHaveTextContent('Grandma Chili');
    expect(bar).toHaveTextContent('Writing recipe');
    expect(screen.getByTestId('capture-activity-progress')).toBeInTheDocument();
    expect(screen.getByTestId('capture-activity-progress-fill').className).toContain(
      'motion-reduce:animate-none'
    );
    expect(screen.queryByTestId('capture-in-flight-add-another')).toBeNull();
    expect(container.textContent).not.toMatch(/[✓✔✅]/);
  });

  it('renders parallel summary and progress bar for multiple active items', () => {
    mockState.activityItems = [
      buildItem({ id: 'a1', stage: 'preparing', title: 'Chili' }),
      buildItem({ id: 'a2', stage: 'indexing', title: 'Lemon Pasta', isReady: true }),
      buildItem({ id: 'a3', stage: 'enriching', title: 'Tacos', isReady: true }),
    ];
    render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toHaveTextContent(/Preparing 3 recipes/i);
    expect(screen.getByTestId('capture-activity-progress')).toBeInTheDocument();
    expect(screen.queryByTestId('capture-in-flight-add-another')).toBeNull();
  });

  it('prioritizes compact 2-line white-surface Hearth bar without progress bar when failures exist', () => {
    mockState.activityItems = [
      buildItem({
        id: 'fail-1',
        stage: 'failed',
        title: 'Burnt Tart',
        friendlyReason: 'Couldn’t read the page.',
      }),
      buildItem({ id: 'a2', stage: 'preparing', title: 'Soup' }),
    ];
    render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toHaveClass('bg-white', 'border-hearth-line');
    expect(bar).toHaveTextContent(/1 needs attention/i);
    expect(screen.queryByTestId('capture-activity-progress')).toBeNull();
  });

  it('renders Garden Searchable · Still enriching bar when only vector enrichment remains', () => {
    mockState.activityItems = [
      buildItem({
        id: 'e1',
        stage: 'enriching',
        title: 'Roasted Cauliflower Tacos',
        isReady: true,
      }),
    ];
    render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toHaveClass('bg-sage-50', 'border-garden-line', 'text-garden-ink');
    expect(bar).toHaveTextContent(/Searchable/i);
    expect(bar).toHaveTextContent(/Still enriching/i);
  });

  it('opens CaptureActivitySheet when clicked', () => {
    mockState.activityItems = [buildItem()];
    render(<CaptureActivityBar />);

    expect(screen.queryByTestId('capture-activity-sheet-mock')).toBeNull();
    fireEvent.click(screen.getByTestId('capture-activity-bar'));
    expect(screen.getByTestId('capture-activity-sheet-mock')).toBeInTheDocument();
  });

  it('renders calm static Garden bar with zero spinner or progress bar when only queued_batch items exist (plural & singular)', () => {
    mockState.activityItems = Array.from({ length: 14 }, (_, idx) =>
      buildItem({
        id: `q-${idx}`,
        stage: 'queued_batch',
        batchSubstate: 'collecting',
        canProcessNow: true,
        imageCount: 1,
        title: `Card ${idx}`,
      })
    );
    const { container, rerender } = render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toHaveClass('bg-sage-50', 'border-garden-line', 'text-garden-ink');
    expect(bar).toHaveTextContent('14 recipes queued');
    expect(bar).toHaveTextContent('Usually ready overnight · Tap to inspect');
    expect(screen.queryByTestId('capture-activity-progress')).toBeNull();
    expect(container.querySelector('.animate-spin, .animate-ping, .animate-pulse')).toBeNull();

    fireEvent.click(bar);
    expect(screen.getByTestId('capture-activity-sheet-mock')).toBeInTheDocument();

    mockState.activityItems = [
      buildItem({
        id: 'q-single',
        stage: 'queued_batch',
        batchSubstate: 'submitted',
        canProcessNow: true,
        imageCount: 1,
        title: 'Tourtière',
      }),
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent('1 recipe queued');
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      'Usually ready overnight · Tap to inspect'
    );
  });

  it('keeps Hearth progress bar for active captures with calm Garden footer when mixed with queued_batch', () => {
    mockState.activityItems = [
      buildItem({ id: 'a1', stage: 'preparing', title: 'Chili' }),
      buildItem({ id: 'a2', stage: 'indexing', title: 'Pasta', isReady: true }),
      ...Array.from({ length: 12 }, (_, idx) =>
        buildItem({
          id: `q-${idx}`,
          stage: 'queued_batch',
          batchSubstate: 'collecting',
          canProcessNow: true,
          imageCount: 1,
          title: `Card ${idx}`,
        })
      ),
    ];
    const { rerender } = render(<CaptureActivityBar />);

    const bar = screen.getByTestId('capture-activity-bar');
    expect(bar).toHaveTextContent('Preparing 2 recipes');
    expect(bar).not.toHaveTextContent('Preparing 14 recipes');
    expect(screen.getByTestId('capture-activity-progress')).toBeInTheDocument();

    const footer = screen.getByTestId('capture-activity-queued-footer');
    expect(footer).toHaveClass('text-garden-ink');
    expect(footer).toHaveTextContent('12 queued overnight · Usually ready by morning');

    mockState.activityItems = [
      buildItem({ id: 'a1', stage: 'preparing', title: 'Chili' }),
      buildItem({
        id: 'q-one',
        stage: 'queued_batch',
        batchSubstate: 'submitted',
        canProcessNow: true,
        imageCount: 1,
        title: 'Salmon',
      }),
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent('Preparing Chili');
    expect(screen.getByTestId('capture-activity-queued-footer')).toHaveTextContent(
      '1 queued overnight · Usually ready by morning'
    );
  });

  it('follows strict priority order failed > active > enrichment_paused > enriching > queued_batch and preserves unknown stage fallback', () => {
    mockState.activityItems = [
      buildItem({ id: 'e1', stage: 'enriching', title: 'Tacos', isReady: true }),
      buildItem({
        id: 'q1',
        stage: 'queued_batch',
        batchSubstate: 'collecting',
        canProcessNow: true,
      }),
    ];
    const { rerender } = render(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      /Searchable · Still enriching/
    );

    mockState.activityItems = [
      buildItem({ id: 'p1', stage: 'enrichment_paused', title: 'Soup', isReady: true }),
      ...mockState.activityItems,
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      /Searchable · Enrichment paused/
    );

    mockState.activityItems = [
      buildItem({ id: 'a1', stage: 'preparing', title: 'Chili' }),
      ...mockState.activityItems,
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(/Preparing 3 recipes/);

    mockState.activityItems = [
      buildItem({ id: 'f1', stage: 'failed', title: 'Burnt Tart', friendlyReason: 'Timed out' }),
      ...mockState.activityItems,
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(/1 needs attention/);

    mockState.activityItems = [
      buildItem({ id: 'u1', stage: 'future_unknown_stage' as any, title: 'Future Recipe' }),
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      /Searchable · Still enriching/
    );
  });

  it('renders natural Canadian French copy for queue-only bar and mixed footer', () => {
    mockLocale = 'fr';
    mockState.activityItems = Array.from({ length: 14 }, (_, idx) =>
      buildItem({
        id: `q-${idx}`,
        stage: 'queued_batch',
        batchSubstate: 'collecting',
        canProcessNow: true,
      })
    );
    const { rerender } = render(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent('14 recettes en file');
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      'Prêtes d’ici demain · Touchez pour voir'
    );

    mockState.activityItems = [
      buildItem({ id: 'q-1', stage: 'queued_batch', batchSubstate: 'submitted' }),
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent('1 recette en file');
    expect(screen.getByTestId('capture-activity-bar')).toHaveTextContent(
      'Prête d’ici demain · Touchez pour voir'
    );

    mockState.activityItems = [
      buildItem({ id: 'a1', stage: 'preparing', title: 'Chili' }),
      buildItem({ id: 'q-1', stage: 'queued_batch', batchSubstate: 'collecting' }),
    ];
    rerender(<CaptureActivityBar />);
    expect(screen.getByTestId('capture-activity-queued-footer')).toHaveTextContent(
      '1 en file · Prête d’ici demain'
    );
  });
});
