import { beforeEach, describe, expect, it } from 'vitest';
import { useWeekStore } from './weekStore';
import { usePlannerStore } from './plannerStore';
import { builders } from '@/testing/builders';
import { beginGroceryIntent, finishGroceryIntent } from '@/lib/grocery/rowState';

const week = '2026-05-04';
const epoch = 'c87604be-598c-4a36-9c38-9f04a248dc73';
const restoredEpoch = 'bc34397f-b8b6-487f-9d4d-74da9b7cbf66';
const firstRow = builders.groceryItems(['Source onion'])[0];
if (!firstRow?.rowId) throw new Error('Expected grocery row fixture with rowId');
const row = firstRow;
const rowId = firstRow.rowId;
const snapshot = (
  presentationVersion: string,
  label: string,
  listVersion = '1',
  presentationEpoch = epoch
) => ({
  weekStartDate: week,
  groceryListVersion: listVersion,
  groceryItems: [{ ...row, displayLabels: { en: label, fr: 'Oignon' } }],
  groceryState: { [rowId]: true },
  presentationVersion,
  presentationEpoch,
});

beforeEach(() => {
  useWeekStore.setState({
    weekStartDate: week,
    groceryVersionWeek: null,
    groceryListVersion: null,
    groceryItems: [],
    authoritativeGroceryChecks: {},
    groceryPresentationEpoch: null,
    groceryPresentationVersion: null,
  });
  usePlannerStore.setState({ groceryState: {} });
});

describe('independent grocery presentation fence', () => {
  it('rejects stale equal-demand labels beyond the safe integer boundary', () => {
    const store = useWeekStore.getState();
    expect(store.applyGrocerySnapshot(snapshot('9007199254740993', 'Current onion'))).toBe(true);
    expect(store.applyGrocerySnapshot(snapshot('9007199254740992', 'Old onion'))).toBe(false);
    expect(useWeekStore.getState().groceryItems[0]?.displayLabels?.en).toBe('Current onion');
    expect(usePlannerStore.getState().groceryState[rowId]).toBe(true);
  });

  it('applies newer check/demand state without downgrading an unchanged row label', () => {
    const store = useWeekStore.getState();
    store.applyGrocerySnapshot(snapshot('8', 'Current onion'));
    const newerDemand = snapshot('7', 'Old onion', '2');
    newerDemand.groceryState[rowId] = false;
    expect(store.applyGrocerySnapshot(newerDemand)).toBe(true);
    expect(useWeekStore.getState().groceryListVersion).toBe('2');
    expect(useWeekStore.getState().groceryItems[0]?.displayLabels?.en).toBe('Current onion');
    expect(usePlannerStore.getState().groceryState[rowId]).toBe(false);
  });

  it('keeps the newer category section while accepting a later demand response', () => {
    const current = snapshot('8', 'Current onion');
    const currentItem = current.groceryItems[0];
    if (!currentItem) throw new Error('Expected current grocery item');
    Object.assign(currentItem, {
      section: 'Produce',
      categoryStatus: 'resolved',
      categoryRevision: 'new-revision',
    });
    useWeekStore.getState().applyGrocerySnapshot(current);
    const delayed = snapshot('7', 'Old onion', '2');
    const delayedItem = delayed.groceryItems[0];
    if (!delayedItem) throw new Error('Expected delayed grocery item');
    Object.assign(delayedItem, {
      section: 'Grocery',
      categoryStatus: 'conflict',
      categoryRevision: 'old-revision',
    });
    delayed.groceryState[rowId] = false;
    expect(useWeekStore.getState().applyGrocerySnapshot(delayed)).toBe(true);
    expect(useWeekStore.getState().groceryItems[0]).toMatchObject({
      section: 'Produce',
      categoryStatus: 'resolved',
      categoryRevision: 'new-revision',
    });
    expect(usePlannerStore.getState().groceryState[rowId]).toBe(false);
  });

  it('requires a fresh read fence to establish an opaque changed epoch', () => {
    const store = useWeekStore.getState();
    store.applyGrocerySnapshot(snapshot('8', 'Before restore'));
    expect(store.applyGrocerySnapshot(snapshot('1', 'Restored', '1', restoredEpoch))).toBe(false);
    expect(
      store.applyGrocerySnapshot(snapshot('1', 'Restored', '1', restoredEpoch), {
        expectedPresentationEpoch: epoch,
      })
    ).toBe(true);
    expect(
      store.applyGrocerySnapshot(snapshot('9', 'Late old reply'), {
        expectedPresentationEpoch: epoch,
      })
    ).toBe(false);
    expect(useWeekStore.getState().groceryItems[0]?.displayLabels?.en).toBe('Restored');
  });

  it.each(['1', '9'])(
    'accepts restored list version %s only behind a fresh changed-epoch read',
    (listVersion) => {
      const store = useWeekStore.getState();
      store.applyGrocerySnapshot(snapshot('8', 'Before restore', '9'));
      const restored = snapshot('1', 'Restored', listVersion, restoredEpoch);
      restored.groceryState[rowId] = false;
      expect(store.applyGrocerySnapshot(restored)).toBe(false);
      expect(store.applyGrocerySnapshot(restored, { expectedPresentationEpoch: epoch })).toBe(true);
      expect(useWeekStore.getState().groceryListVersion).toBe(listVersion);
      expect(useWeekStore.getState().groceryItems[0]?.displayLabels?.en).toBe('Restored');
      expect(usePlannerStore.getState().groceryState[rowId]).toBe(false);
      expect(store.applyGrocerySnapshot(snapshot('9', 'Late pre-restore', '10'))).toBe(false);
    }
  );

  it('rejects a pending next-week read captured before a household epoch change', () => {
    const store = useWeekStore.getState();
    store.applyGrocerySnapshot(snapshot('8', 'Before restore'));
    const pendingEpoch = useWeekStore.getState().groceryPresentationEpoch;
    store.applyGrocerySnapshot(snapshot('1', 'Restored', '1', restoredEpoch), {
      expectedPresentationEpoch: epoch,
    });
    useWeekStore.setState({ weekStartDate: '2026-05-11' });
    const late = { ...snapshot('9', 'Late old household'), weekStartDate: '2026-05-11' };
    expect(store.applyGrocerySnapshot(late, { expectedPresentationEpoch: pendingEpoch })).toBe(
      false
    );
    expect(useWeekStore.getState().groceryPresentationEpoch).toBe(restoredEpoch);
  });

  it.each(['-1', '01', '1.0', '1e3', ''])(
    'rejects a malformed presentation counter %j',
    (counter) => {
      expect(useWeekStore.getState().applyGrocerySnapshot(snapshot(counter, 'Invalid'))).toBe(
        false
      );
      expect(useWeekStore.getState().groceryItems).toEqual([]);
    }
  );
});

it('retires pre-restore optimistic checks only when a changed epoch is authoritatively accepted', () => {
  const store = useWeekStore.getState();
  const original = snapshot('8', 'Before restore', '9');
  original.groceryState[rowId] = false;
  store.applyGrocerySnapshot(original);
  const token = beginGroceryIntent(week, rowId, true);
  try {
    const restored = snapshot('1', 'Restored', '1', restoredEpoch);
    restored.groceryState[rowId] = false;
    expect(store.applyGrocerySnapshot(restored)).toBe(false);
    expect(store.applyGrocerySnapshot(restored, { expectedPresentationEpoch: epoch })).toBe(true);
    expect(usePlannerStore.getState().groceryState[rowId]).toBe(false);
  } finally {
    finishGroceryIntent(week, rowId, token);
  }
});
