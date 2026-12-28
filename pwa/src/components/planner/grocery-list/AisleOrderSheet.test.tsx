import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import enCommon from '@/locales/en/common.json';
import enGrocery from '@/locales/en/grocery.json';
import frCommon from '@/locales/fr/common.json';
import frGrocery from '@/locales/fr/grocery.json';
import { DEFAULT_AISLE_ORDER } from '@/lib/grocery/aisleOrder';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';

const mocks = vi.hoisted(() => ({
  locale: { value: 'en' as 'en' | 'fr' },
  getAisleOrderSetting: vi.fn(),
  saveAisleOrderSetting: vi.fn(),
}));

vi.mock('@/lib/api/aisle-order', () => ({
  getAisleOrderSetting: (...args: unknown[]) => mocks.getAisleOrderSetting(...args),
  saveAisleOrderSetting: (...args: unknown[]) => mocks.saveAisleOrderSetting(...args),
}));

vi.mock('@/locales', () => {
  const resolveLocaleKey = (key: string) => {
    const dict: unknown =
      mocks.locale.value === 'fr' ? { ...frCommon, ...frGrocery } : { ...enCommon, ...enGrocery };
    const hit = key
      .split('.')
      .reduce<unknown>(
        (acc, part) =>
          acc != null && typeof acc === 'object'
            ? (acc as Record<string, unknown>)[part]
            : undefined,
        dict
      );
    return typeof hit === 'string' ? hit : undefined;
  };
  return {
    t: (key: string, fallback: string) => resolveLocaleKey(key) ?? fallback,
    tWithVars: (key: string, fallback: string, vars: Record<string, string | number>) =>
      Object.entries(vars).reduce(
        (result, [name, value]) => result.replace(`{{${name}}}`, String(value)),
        resolveLocaleKey(key) ?? fallback
      ),
  };
});

import { useFamilyStore } from '@/store/familyStore';
import { AisleOrderSheet } from './AisleOrderSheet';
import { reorderAisleList } from './useAisleOrderDrag';

function stubRowBounds() {
  DEFAULT_AISLE_ORDER.forEach((section, index) => {
    const row = screen.getByTestId(`aisle-order-row-${section}`);
    const top = index * 64;
    row.getBoundingClientRect = () =>
      ({
        top,
        bottom: top + 56,
        height: 56,
        left: 0,
        right: 320,
        width: 320,
        x: 0,
        y: top,
        toJSON: () => ({}),
      }) as DOMRect;
  });
}

describe('reorderAisleList', () => {
  it('slides intermediate aisles up when dragging forward (never swaps)', () => {
    const result = reorderAisleList(DEFAULT_AISLE_ORDER, 0, 3);
    expect(result.slice(0, 5)).toEqual(['Deli', 'Bakery', 'Meat', 'Produce', 'Seafood']);
    expect(result).toHaveLength(DEFAULT_AISLE_ORDER.length);
  });

  it('slides intermediate aisles down when dragging backward (never swaps)', () => {
    const result = reorderAisleList(DEFAULT_AISLE_ORDER, 4, 1);
    expect(result.slice(0, 6)).toEqual([
      'Produce',
      'Seafood',
      'Deli',
      'Bakery',
      'Meat',
      'Dairy & Eggs',
    ]);
  });
});

describe('AisleOrderSheet', () => {
  const onClose = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.locale.value = 'en';
    mocks.getAisleOrderSetting.mockResolvedValue([...DEFAULT_AISLE_ORDER]);
    mocks.saveAisleOrderSetting.mockImplementation(async (sections: GrocerySection[]) => sections);
    useFamilyStore.setState({
      aisleOrder: [...DEFAULT_AISLE_ORDER],
      aisleOrderLoaded: false,
    });
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders nothing when closed', () => {
    render(<AisleOrderSheet isOpen={false} onClose={onClose} />);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('loads aisle order on open and renders 10 rows with drag handles and no Up/Down arrow buttons', async () => {
    render(<AisleOrderSheet isOpen onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(screen.getByText('Store aisle order')).toBeVisible();
    expect(screen.getByText('Applies for the whole household')).toBeVisible();

    await waitFor(() => {
      expect(mocks.getAisleOrderSetting).toHaveBeenCalledTimes(1);
    });

    const rows = screen.getAllByTestId(/^aisle-order-row-/);
    expect(rows).toHaveLength(10);
    expect(rows.map((r) => r.getAttribute('data-testid'))).toEqual(
      DEFAULT_AISLE_ORDER.map((section) => `aisle-order-row-${section}`)
    );

    const firstRow = rows[0];
    const lastRow = rows[9];
    expect(firstRow).toBeDefined();
    expect(lastRow).toBeDefined();
    if (!firstRow || !lastRow) return;
    expect(within(firstRow).getByText('1')).toBeVisible();
    expect(within(firstRow).getByText('Produce')).toBeVisible();
    expect(within(lastRow).getByText('10')).toBeVisible();
    expect(within(lastRow).getByText('Grocery')).toBeVisible();

    expect(screen.queryByTestId(/^aisle-order-move-/)).not.toBeInTheDocument();

    const dragHandle = screen.getByTestId('aisle-order-drag-handle-Produce');
    expect(dragHandle.className).toContain('min-h-12');
    expect(dragHandle.className).toContain('min-w-12');
    expect(dragHandle.className).toContain('focus-visible:outline-ink-body');

    expect(screen.getByTestId('aisle-order-reset')).toBeDisabled();
    expect(screen.getByTestId('aisle-order-done')).toBeEnabled();
  });

  it('closes on Done button, Close button, backdrop click, and Escape key', () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    render(<AisleOrderSheet isOpen onClose={onClose} />);

    fireEvent.click(screen.getByTestId('aisle-order-done'));
    fireEvent.click(screen.getByTestId('aisle-order-close'));
    fireEvent.click(screen.getByTestId('aisle-order-backdrop'));
    fireEvent.keyDown(document, { key: 'Escape' });

    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it('holds to drag Produce from index 0 to index 3, slides Deli/Bakery/Meat up, and commits once on drop', async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerId: number;
        isPrimary: boolean;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 1;
          this.isPrimary = init.isPrimary ?? true;
        }
      }
    );

    useFamilyStore.setState({ aisleOrderLoaded: true });
    render(<AisleOrderSheet isOpen onClose={onClose} />);
    stubRowBounds();

    const handle = screen.getByTestId('aisle-order-drag-handle-Produce');
    fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 20 });
    act(() => vi.advanceTimersByTime(250));
    expect(handle).toHaveAttribute('data-grabbed', 'true');
    expect(screen.getByTestId('aisle-order-row-Produce')).toHaveAttribute('data-dragging', 'true');

    fireEvent.pointerMove(window, { clientX: 20, clientY: 210 });
    const previewOrder = screen
      .getAllByTestId(/^aisle-order-row-/)
      .map((el) => el.getAttribute('data-testid'));
    expect(previewOrder.slice(0, 5)).toEqual([
      'aisle-order-row-Deli',
      'aisle-order-row-Bakery',
      'aisle-order-row-Meat',
      'aisle-order-row-Produce',
      'aisle-order-row-Seafood',
    ]);
    expect(mocks.saveAisleOrderSetting).not.toHaveBeenCalled();

    fireEvent.pointerUp(window, { clientX: 20, clientY: 210 });
    await act(async () => {
      await Promise.resolve();
    });

    const expectedOrder: GrocerySection[] = [
      'Deli',
      'Bakery',
      'Meat',
      'Produce',
      'Seafood',
      'Dairy & Eggs',
      'Frozen',
      'Pantry',
      'Beverages',
      'Grocery',
    ];
    expect(mocks.saveAisleOrderSetting).toHaveBeenCalledTimes(1);
    expect(mocks.saveAisleOrderSetting).toHaveBeenCalledWith(expectedOrder);
    expect(useFamilyStore.getState().aisleOrder).toEqual(expectedOrder);
  });

  it('cancels active drag on Escape without saving or closing the sheet', () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      'PointerEvent',
      class extends MouseEvent {
        pointerId: number;
        isPrimary: boolean;
        constructor(type: string, init: PointerEventInit = {}) {
          super(type, init);
          this.pointerId = init.pointerId ?? 1;
          this.isPrimary = init.isPrimary ?? true;
        }
      }
    );

    useFamilyStore.setState({ aisleOrderLoaded: true });
    render(<AisleOrderSheet isOpen onClose={onClose} />);
    stubRowBounds();

    const handle = screen.getByTestId('aisle-order-drag-handle-Produce');
    fireEvent.pointerDown(handle, { button: 0, clientX: 20, clientY: 20 });
    act(() => vi.advanceTimersByTime(250));
    fireEvent.pointerMove(window, { clientX: 20, clientY: 210 });

    fireEvent.keyDown(window, { key: 'Escape' });

    expect(onClose).not.toHaveBeenCalled();
    expect(mocks.saveAisleOrderSetting).not.toHaveBeenCalled();
    expect(useFamilyStore.getState().aisleOrder).toEqual(DEFAULT_AISLE_ORDER);
    expect(screen.getAllByTestId(/^aisle-order-row-/)[0]).toHaveAttribute(
      'data-testid',
      'aisle-order-row-Produce'
    );
  });

  it('reorders via ArrowDown/ArrowUp on DragHandle and announces status in polite live region', async () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    let resolveSave!: (sections: GrocerySection[]) => void;
    mocks.saveAisleOrderSetting.mockImplementationOnce(
      () =>
        new Promise<GrocerySection[]>((resolve) => {
          resolveSave = resolve;
        })
    );

    render(<AisleOrderSheet isOpen onClose={onClose} />);

    fireEvent.keyDown(screen.getByTestId('aisle-order-drag-handle-Deli'), { key: 'ArrowUp' });

    const expectedAfterMoveUp: GrocerySection[] = [
      'Deli',
      'Produce',
      'Bakery',
      'Meat',
      'Seafood',
      'Dairy & Eggs',
      'Frozen',
      'Pantry',
      'Beverages',
      'Grocery',
    ];

    expect(useFamilyStore.getState().aisleOrder).toEqual(expectedAfterMoveUp);
    expect(mocks.saveAisleOrderSetting).toHaveBeenCalledWith(expectedAfterMoveUp);
    expect(screen.getByTestId('aisle-order-status')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByTestId('aisle-order-status')).toHaveTextContent('Saving order…');

    await act(async () => {
      resolveSave(expectedAfterMoveUp);
    });

    expect(screen.getByTestId('aisle-order-status')).toHaveTextContent('Saved');
    expect(screen.getByTestId('aisle-order-reset')).toBeEnabled();

    fireEvent.keyDown(screen.getByTestId('aisle-order-drag-handle-Deli'), { key: 'ArrowDown' });
    await waitFor(() => {
      expect(useFamilyStore.getState().aisleOrder).toEqual(DEFAULT_AISLE_ORDER);
    });
    expect(screen.getByTestId('aisle-order-reset')).toBeDisabled();
  });

  it('resets custom aisle order back to DEFAULT_AISLE_ORDER', async () => {
    const customOrder: GrocerySection[] = [
      'Pantry',
      'Produce',
      'Deli',
      'Bakery',
      'Meat',
      'Seafood',
      'Dairy & Eggs',
      'Frozen',
      'Beverages',
      'Grocery',
    ];
    useFamilyStore.setState({ aisleOrder: customOrder, aisleOrderLoaded: true });

    render(<AisleOrderSheet isOpen onClose={onClose} />);
    const resetButton = screen.getByTestId('aisle-order-reset');
    expect(resetButton).toBeEnabled();

    fireEvent.click(resetButton);

    await waitFor(() => {
      expect(mocks.saveAisleOrderSetting).toHaveBeenCalledWith(DEFAULT_AISLE_ORDER);
    });
    expect(useFamilyStore.getState().aisleOrder).toEqual(DEFAULT_AISLE_ORDER);
    expect(resetButton).toBeDisabled();
  });

  it('rolls back order on save failure and supports retry', async () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    mocks.saveAisleOrderSetting
      .mockRejectedValueOnce(new Error('Network error'))
      .mockImplementationOnce(async (sections: GrocerySection[]) => sections);

    render(<AisleOrderSheet isOpen onClose={onClose} />);

    fireEvent.keyDown(screen.getByTestId('aisle-order-drag-handle-Deli'), { key: 'ArrowUp' });

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't save order. Reverted.");
    expect(useFamilyStore.getState().aisleOrder).toEqual(DEFAULT_AISLE_ORDER);

    fireEvent.click(screen.getByTestId('aisle-order-retry'));

    await waitFor(() => {
      expect(mocks.saveAisleOrderSetting).toHaveBeenCalledTimes(2);
    });
    expect(useFamilyStore.getState().aisleOrder[0]).toBe('Deli');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows inline error with retry when initial load fails', async () => {
    mocks.getAisleOrderSetting
      .mockRejectedValueOnce(new Error('Load failed'))
      .mockResolvedValueOnce([...DEFAULT_AISLE_ORDER]);

    render(<AisleOrderSheet isOpen onClose={onClose} />);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load your saved aisle order.");

    fireEvent.click(screen.getByTestId('aisle-order-retry'));

    await waitFor(() => {
      expect(screen.getAllByTestId(/^aisle-order-row-/)).toHaveLength(10);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('uses French labels and descriptive French aria-labels when locale is fr', () => {
    mocks.locale.value = 'fr';
    useFamilyStore.setState({ aisleOrderLoaded: true });

    render(<AisleOrderSheet isOpen onClose={onClose} />);

    expect(screen.getByText('Ordre des rayons')).toBeVisible();
    expect(screen.getByText('S’applique à tout le foyer')).toBeVisible();
    expect(screen.getByText('Fruits et légumes')).toBeVisible();
    expect(screen.getByTestId('aisle-order-drag-handle-Produce')).toHaveAccessibleName(
      'Maintenir pour déplacer Fruits et légumes, ou utiliser les flèches Haut et Bas.'
    );
    expect(screen.getByTestId('aisle-order-reset')).toHaveTextContent('Réinitialiser');
    expect(screen.getByTestId('aisle-order-done')).toHaveTextContent('Terminé');
  });

  it('uses explicit safe-area breathing room in header/footer and a circular close button', () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    render(<AisleOrderSheet isOpen onClose={onClose} />);

    const sheet = screen.getByTestId('aisle-order-sheet');
    const header = sheet.querySelector('header');
    const footer = sheet.querySelector('footer');
    const closeButton = screen.getByTestId('aisle-order-close');

    expect(header).not.toBeNull();
    expect(header!.className).toContain('pt-[calc(1rem+env(safe-area-inset-top))]');
    expect(header!.className).not.toContain('safe-top');

    expect(footer).not.toBeNull();
    expect(footer!.className).toContain('pb-[calc(1rem+env(safe-area-inset-bottom))]');
    expect(footer!.className).not.toContain('safe-bottom');

    expect(closeButton.className).toContain('rounded-full');
    expect(closeButton.className).not.toContain('rounded-xl');
    expect(closeButton.className).not.toContain('rounded-2xl');
  });

  it('renders save status in a fixed-height header slot so aisle rows never shift during save', async () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    let resolveSave!: (sections: GrocerySection[]) => void;
    mocks.saveAisleOrderSetting.mockImplementationOnce(
      () =>
        new Promise<GrocerySection[]>((resolve) => {
          resolveSave = resolve;
        })
    );

    render(<AisleOrderSheet isOpen onClose={onClose} />);

    const sheet = screen.getByTestId('aisle-order-sheet');
    const header = sheet.querySelector('header');
    const status = screen.getByTestId('aisle-order-status');

    expect(header).toContainElement(status);
    expect(status.className).toContain('min-h-5');
    expect(status.className).not.toContain('sr-only');
    expect(status.className).toContain('opacity-0');

    fireEvent.keyDown(screen.getByTestId('aisle-order-drag-handle-Deli'), { key: 'ArrowUp' });

    expect(status.className).toContain('opacity-100');
    expect(status).toHaveTextContent('Saving order…');
    expect(header).toContainElement(status);

    await act(async () => {
      resolveSave(DEFAULT_AISLE_ORDER);
    });

    expect(status.className).toContain('opacity-100');
    expect(status).toHaveTextContent('Saved');
    expect(header).toContainElement(status);
  });

  it('portals to document.body and pins header/footer within the dynamic viewport', () => {
    useFamilyStore.setState({ aisleOrderLoaded: true });
    const { container } = render(
      <div className="overflow-hidden glass">
        <AisleOrderSheet isOpen onClose={onClose} />
      </div>
    );

    const backdrop = screen.getByTestId('aisle-order-backdrop');
    const sheet = screen.getByTestId('aisle-order-sheet');
    const header = sheet.querySelector('header');
    const footer = sheet.querySelector('footer');

    expect(container.querySelector('[data-testid="aisle-order-backdrop"]')).toBeNull();
    expect(backdrop.parentElement).toBe(document.body);
    expect(sheet.className).toContain('overflow-hidden');
    expect(sheet.className).toContain('sm:max-h-[min(85dvh,100%)]');
    expect(header?.className).toContain('shrink-0');
    expect(footer?.className).toContain('shrink-0');
  });
});
