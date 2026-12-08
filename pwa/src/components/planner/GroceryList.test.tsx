import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import {
  GroceryList,
  WATER_EXTRA,
  WATER_ROWS,
  getMockGroceryState,
  mockAddToast,
  mockCreateExtra,
  mockDeleteExtra,
  mockGetSourceRecipe,
  mockLocale,
  mockReadSchedule,
  mockRefreshServings,
  mockRemoveToast,
  mockSetGroceryItemToggle,
  mockSuggestExtras,
  mockToggleGroceryItem,
  mockUpdateExtra,
  reclassifyIngredient,
  resetGroceryListTestState,
  seedChecks,
  useFamilyStore,
  useWeekStore,
} from './GroceryList.test-helpers';

beforeEach(resetGroceryListTestState);

describe('independent grocery row contract (C26 / bounded C31)', () => {
  it('reads one checked water identity without sharing it with the other water buckets', () => {
    const firstWaterRow = WATER_ROWS[0];
    expect(firstWaterRow).toBeDefined();
    if (!firstWaterRow) return;
    seedChecks({ [firstWaterRow.rowId]: true });
    render(<GroceryList weekOffset={0} items={WATER_ROWS} extras={[WATER_EXTRA]} />);

    const controls = screen.getAllByTestId('grocery-item-checkbox');
    expect(controls).toHaveLength(3);
    expect(screen.getAllByRole('checkbox', { name: /Water/ })).toHaveLength(4);
    expect(
      controls.filter((control) => control.getAttribute('aria-checked') === 'true')
    ).toHaveLength(1);
  });

  it('writes the selected opaque identity instead of its shared display label', async () => {
    const secondWaterRow = WATER_ROWS[1];
    expect(secondWaterRow).toBeDefined();
    if (!secondWaterRow) return;
    render(<GroceryList weekOffset={0} items={WATER_ROWS} />);
    const secondCheckbox = screen.getAllByTestId('grocery-item-checkbox')[1];
    expect(secondCheckbox).toBeDefined();
    if (!secondCheckbox) return;
    await act(async () => fireEvent.click(secondCheckbox));

    expect(mockSetGroceryItemToggle).toHaveBeenCalledWith(secondWaterRow.rowId, true);
    expect(getMockGroceryState()).toEqual({ [secondWaterRow.rowId]: true });
  });
});

// ── Tests ─────────────────────────────────────────────────────────────────────

beforeEach(() => {
  useFamilyStore.setState({
    aisleOrder: ['Produce', 'Pantry'],
    aisleOrderLoaded: true,
  });
  mockReadSchedule.mockReset();
  mockGetSourceRecipe.mockReset().mockRejectedValue(new Error('Recipe unavailable'));
  useWeekStore.setState({ schedule: [] });
  mockRefreshServings.mockReset();
  useWeekStore.setState({ groceryRefresh: undefined });
  seedChecks({});
  mockSetGroceryItemToggle.mockClear();
  mockToggleGroceryItem.mockReset();
  mockToggleGroceryItem.mockImplementation(async (_offset, request) => {
    const current = useWeekStore.getState();
    const version = String(BigInt(request.expectedRowVersion) + 1n);
    const rows = current.groceryItems.some((row) => row.rowId === request.rowId)
      ? current.groceryItems
      : [
          {
            rowId: request.rowId,
            rowVersion: request.expectedRowVersion,
            weekStartDate: request.weekStartDate,
            displayName: 'Fixture row',
            normalizedKey: 'fixture',
            source: 'recipe',
            demandIdentity: 'fixture',
            section: 'Produce',
            recipeIds: [],
            quantity: null,
          },
        ];
    return {
      updatedAt: new Date(),
      weekStartDate: request.weekStartDate,
      listVersion: String(BigInt(current.groceryListVersion ?? '1') + 1n),
      rowId: request.rowId,
      rowVersion: version,
      checked: request.checked,
      checks: { additionalData: { ...getMockGroceryState(), [request.rowId]: request.checked } },
      rows: rows.map((row) =>
        row.rowId === request.rowId ? { ...row, rowVersion: version } : row
      ),
    };
  });
  vi.mocked(reclassifyIngredient).mockReset();
  useWeekStore.setState({ weekOffset: 0, groceryItems: [] });
  useWeekStore.setState({
    weekStartDate: '2025-01-06',
    calendar: {
      timeZone: 'UTC',
      today: '2025-01-06',
      capturedAtUtc: '2025-01-06T12:00:00Z',
      currentWeekStartDate: '2025-01-06',
      referenceWeekStartDate: '2025-01-06',
      nextDayAtUtc: '2025-01-07T00:00:00Z',
    },
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
  });
  mockCreateExtra.mockReset();
  mockSuggestExtras.mockReset();
  mockUpdateExtra.mockReset();
  mockDeleteExtra.mockReset();
  mockAddToast.mockReset();
  let toastSeq = 0;
  mockAddToast.mockImplementation(() => `toast-${++toastSeq}`);
  mockRemoveToast.mockReset();
  mockLocale.value = 'en';
});
