import { scalarQuantity } from '@/testing/grocery-fixtures';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWeekStore } from './weekStore';
import { usePlannerStore } from './plannerStore';
vi.mock('@/lib/api/discovery', () => ({
  getVotingSession: vi.fn().mockRejectedValue(new Error('unavailable')),
}));
import { builders } from '@/testing/builders';
import { MOCK_IDS } from '@/testing/mock-ids';

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      recipes: {
        byId: vi.fn().mockReturnValue({
          get: vi.fn().mockResolvedValue({
            recipe: {
              id: 'recipe-1',
              name: 'Pasta Bolognese',
              description: 'Hearty meat sauce',
              ingredients: ['Pasta', 'Beef', 'Tomato'],
              totalTime: 'PT30M',
            },
          }),
        }),
      },
      schedule: {
        day: {
          byDate: vi.fn().mockReturnValue({
            validate: {
              post: vi.fn().mockResolvedValue({}),
            },
          }),
        },
      },
    },
  },
}));

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    assignRecipeToDay: vi.fn().mockResolvedValue(undefined),
    removeRecipeFromDay: vi.fn().mockResolvedValue(undefined),
    moveRecipe: vi.fn().mockResolvedValue(undefined),
    lockSchedule: vi.fn().mockResolvedValue(undefined),
    openVoting: vi.fn().mockResolvedValue(undefined),
    getSchedule: vi.fn().mockResolvedValue(undefined),
    getSmartDefaults: vi.fn().mockResolvedValue(null),
  };
});

import { getSchedule } from '@/lib/api/planner';

import { calendar, at, makeScheduleDays, resetWeekStoreTestState } from './weekStore.test-helpers';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  resetWeekStoreTestState();
});

describe('weekStore — grocery extra identity and version', () => {
  const receiveExtras = async (
    entry: 'event' | 'init' | 'assignment' | 'sync' | 'snapshot',
    extras: ReturnType<typeof builders.groceryExtra>[],
    offset: number
  ) => {
    const schedule = {
      ...makeScheduleDays(),
      weekOffset: offset,
      weekStartDate: useWeekStore.getState().weekStartDate!,
      groceryExtras: extras,
    };
    vi.mocked(getSchedule).mockResolvedValue(schedule);
    const store = useWeekStore.getState();
    if (entry === 'event') store.applyGroceryExtrasUpdate(calendar.currentWeekStartDate, extras);
    else if (entry === 'init') await store.init(offset);
    else if (entry === 'assignment')
      await store.assignRecipe(0, {
        id: MOCK_IDS.RECIPE_LASAGNA,
        name: 'Supper',
        image: '/hero.jpg',
      });
    else if (entry === 'sync') await store.sync();
    else store.applySnapshot(schedule);
  };

  const entries = ['event', 'init', 'assignment', 'sync', 'snapshot'] as const;
  describe.each(entries)('%s version precedence before projection', (entry) => {
    const setup = (offset: number, pending = false) => {
      const extra = builders.groceryExtra({
        occurrenceWeekStartDate: calendar.currentWeekStartDate as any,
        checked: false,
        version: 5,
      });
      const selected = new Date(
        Date.parse(`${calendar.currentWeekStartDate}T00:00:00Z`) + offset * 7 * 86400000
      )
        .toISOString()
        .slice(0, 10);
      useWeekStore.setState({
        weekOffset: offset,
        weekStartDate: selected,
        groceryExtras: [extra],
        pendingGroceryExtraIds: new Set(pending ? [extra.id!] : []),
      });
      return extra;
    };

    it.each([1, 2, 8])(
      'retains a newer unchecked occurrence %i weeks ahead after an older checked update',
      async (offset) => {
        const extra = setup(offset);
        await receiveExtras(entry, [{ ...extra, checked: true, version: 4 }], offset);
        expect(useWeekStore.getState().groceryExtras).toEqual([extra]);
        expect(useWeekStore.getState().weekOffset).toBe(offset);
      }
    );

    it.each([5, 6])('removes a future projection when checked version %i wins', async (version) => {
      const extra = setup(2);
      await receiveExtras(entry, [{ ...extra, checked: true, version }], 2);
      expect(useWeekStore.getState().groceryExtras).toEqual([]);
    });

    it('retains pending state through a newer checked update and authoritative omission', async () => {
      const extra = setup(2, true);
      await receiveExtras(entry, [{ ...extra, checked: true, version: 6 }], 2);
      expect(useWeekStore.getState().groceryExtras).toEqual([extra]);
      await receiveExtras(entry, [], 2);
      expect(useWeekStore.getState().groceryExtras).toEqual([extra]);
    });

    it('does not resurrect a pending deletion', async () => {
      const extra = setup(2, true);
      useWeekStore.setState({ groceryExtras: [] });
      await receiveExtras(entry, [extra], 2);
      expect(useWeekStore.getState().groceryExtras).toEqual([]);
    });

    it('removes a nonpending occurrence omitted from the authoritative collection', async () => {
      setup(2);
      await receiveExtras(entry, [], 2);
      expect(useWeekStore.getState().groceryExtras).toEqual([]);
    });

    it('keeps checked state visible in the current week', async () => {
      const extra = setup(0);
      const checked = { ...extra, checked: true, version: 6 };
      await receiveExtras(entry, [checked], 0);
      expect(useWeekStore.getState().groceryExtras).toEqual([checked]);
    });

    if (entry === 'init' || entry === 'sync' || entry === 'snapshot') {
      it('retains checked read-only history from a past-week schedule', async () => {
        const extra = setup(-1);
        const historical = {
          ...extra,
          occurrenceWeekStartDate: '2024-12-30' as any,
          checked: true,
          readOnly: true,
        };
        useWeekStore.setState({ groceryExtras: [historical] });
        await receiveExtras(entry, [historical], -1);
        expect(useWeekStore.getState().groceryExtras).toEqual([historical]);
      });
    }
  });

  it('reconciles current extras into the next-week view without overwriting newer or pending rows', () => {
    const current = '2026-10-19';
    const older = builders.groceryExtra({
      id: '11111111-1111-4111-8111-111111111111',
      occurrenceWeekStartDate: current as any,
      version: 5,
    });
    const pending = builders.groceryExtra({
      id: '22222222-2222-4222-8222-222222222222',
      occurrenceWeekStartDate: current as any,
      version: 1,
    });
    useWeekStore.setState({
      weekStartDate: '2026-10-26',
      calendar: { currentWeekStartDate: current, referenceWeekStartDate: current } as any,
      groceryExtras: [older, pending],
      pendingGroceryExtraIds: new Set([pending.id!]),
    });

    useWeekStore.getState().applyGroceryExtrasUpdate(current, [
      { ...older, name: 'Stale', version: 4 },
      { ...pending, name: 'Server value', version: 2 },
      builders.groceryExtra({
        id: '33333333-3333-4333-8333-333333333333',
        occurrenceWeekStartDate: current as any,
        version: 1,
      }),
    ]);

    expect(useWeekStore.getState().groceryExtras.map((item) => item.name)).toEqual([
      older.name,
      pending.name,
      'Coffee',
    ]);
  });
  it('retains an outstanding current occurrence when navigating two weeks ahead', async () => {
    const extra = builders.groceryExtra({ occurrenceWeekStartDate: '2025-01-06' as any });
    useWeekStore.setState({
      groceryExtras: [extra],
      pendingGroceryExtraIds: new Set([extra.id!]),
      weekOffset: 2,
    });
    vi.mocked(getSchedule).mockResolvedValue({
      ...makeScheduleDays(),
      weekOffset: 2,
      weekStartDate: '2025-01-20',
      groceryExtras: [],
    });
    await useWeekStore.getState().init(2);
    expect(useWeekStore.getState().weekStartDate).toBe('2025-01-20');
    expect(useWeekStore.getState().groceryExtras).toEqual([extra]);
  });

  it('upserts by occurrence identity without allowing an older response to win', () => {
    const base = {
      id: '11111111-1111-4111-8111-111111111111' as any,
      name: 'Coffee',
      version: 5,
      occurrenceWeekStartDate: '2025-01-06' as any,
    };
    useWeekStore.setState({ groceryExtras: [base] });
    useWeekStore.getState().upsertGroceryExtra({ ...base, name: 'Old coffee', version: 4 });
    expect(useWeekStore.getState().groceryExtras[0]?.name).toBe('Coffee');
    useWeekStore.getState().upsertGroceryExtra({ ...base, name: 'Beans', version: 6 });
    expect(useWeekStore.getState().groceryExtras[0]?.name).toBe('Beans');
  });

  it('removes only the selected duplicate occurrence', () => {
    useWeekStore.setState({
      groceryExtras: [
        { id: '11111111-1111-4111-8111-111111111111' as any, name: 'Milk', version: 1 },
        { id: '22222222-2222-4222-8222-222222222222' as any, name: 'Milk', version: 1 },
      ],
    });
    useWeekStore.getState().removeGroceryExtra('11111111-1111-4111-8111-111111111111');
    expect(useWeekStore.getState().groceryExtras.map((item) => item.id)).toEqual([
      '22222222-2222-4222-8222-222222222222',
    ]);
  });

  it('does not resurrect a pending optimistic deletion from a snapshot', () => {
    const extra = {
      id: '11111111-1111-4111-8111-111111111111' as any,
      name: 'Milk',
      version: 1,
      checked: false,
      occurrenceWeekStartDate: '2025-01-06' as any,
    };
    useWeekStore.setState({ groceryExtras: [], pendingGroceryExtraIds: new Set([extra.id]) });
    useWeekStore.getState().applyGroceryExtrasUpdate('2025-01-06', [extra]);
    expect(useWeekStore.getState().groceryExtras).toEqual([]);
  });

  it('removes checked current occurrences from the immediately-next-week projection', () => {
    const extra = {
      id: '11111111-1111-4111-8111-111111111111' as any,
      name: 'Milk',
      version: 1,
      checked: false,
      occurrenceWeekStartDate: '2025-01-06' as any,
    };
    useWeekStore.setState({ weekStartDate: '2025-01-13', weekOffset: 1, groceryExtras: [extra] });
    useWeekStore
      .getState()
      .applyGroceryExtrasUpdate('2025-01-06', [{ ...extra, checked: true, version: 2 }]);
    expect(useWeekStore.getState().groceryExtras).toEqual([]);
  });

  it('refreshes instead of guessing when an event item lacks occurrence identity', () => {
    const originalSync = useWeekStore.getState().sync;
    const sync = vi.fn().mockResolvedValue(undefined);
    useWeekStore.setState({ sync });
    try {
      useWeekStore
        .getState()
        .applyGroceryExtrasUpdate('2025-01-06', [
          { name: 'Unidentified', occurrenceWeekStartDate: '2025-01-06' as any } as any,
        ]);

      expect(sync).toHaveBeenCalledOnce();
      expect(useWeekStore.getState().groceryExtras).toEqual([]);
    } finally {
      useWeekStore.setState({ sync: originalSync });
    }
  });
});

describe('weekStore — grocery reclassification', () => {
  it('immutably replaces only the matching item section by normalizedKey', () => {
    const tomato = {
      displayName: 'Tomato',
      normalizedKey: 'tomato',
      section: 'Produce',
      quantity: scalarQuantity(2),
      unitText: 'each',
      recipeIds: ['recipe-1'],
      additionalData: {},
    };
    const rice = {
      displayName: 'Rice',
      normalizedKey: 'rice',
      section: 'Pantry',
      quantity: scalarQuantity(1),
      unitText: 'bag',
      recipeIds: ['recipe-2'],
      additionalData: {},
    };
    const previous = [tomato, rice];
    useWeekStore.setState({ groceryItems: previous });

    useWeekStore.getState().reclassifyGroceryItem('tomato', 'Pantry');

    const next = useWeekStore.getState().groceryItems;
    expect(next).not.toBe(previous);
    expect(next).toEqual([{ ...tomato, section: 'Pantry' }, rice]);
    expect(next[0]).not.toBe(tomato);
    expect(next[1]).toBe(rice);
  });

  it('lets an authoritative snapshot overwrite a locally reclassified section', () => {
    const item = {
      displayName: 'Tomato',
      normalizedKey: 'tomato',
      section: 'Produce',
      additionalData: {},
    };
    useWeekStore.setState({ groceryItems: [item] });
    useWeekStore.getState().reclassifyGroceryItem('tomato', 'Pantry');

    useWeekStore.getState().applySnapshot({
      ...makeScheduleDays([]),
      groceryItems: [{ ...item, section: 'Grocery' }],
      groceryState: {},
    } as any);

    expect(at(useWeekStore.getState().groceryItems, 0).section).toBe('Grocery');
  });
});

describe('grocery freshness reread lifetime', () => {
  it.each(['week', 'reference', 'freshness'] as const)(
    'rejects a late response after newer %s state',
    async (change) => {
      let resolve!: (value: any) => void;
      vi.mocked(getSchedule).mockReturnValue(
        new Promise((done) => {
          resolve = done;
        })
      );
      const freshness = { status: 'updating' as const, version: 'old' };
      useWeekStore.setState({ groceryRefresh: freshness });
      usePlannerStore.setState({ groceryState: { pasta: false } });
      const pending = useWeekStore.getState().refreshGroceries();
      if (change === 'week') useWeekStore.setState({ weekOffset: 1, weekStartDate: '2025-01-13' });
      if (change === 'reference')
        useWeekStore.setState({ calendar: { ...calendar, referenceWeekStartDate: '2024-12-30' } });
      if (change === 'freshness')
        useWeekStore.setState({ groceryRefresh: { status: 'current', version: 'new' } });
      resolve({
        ...makeScheduleDays(),
        groceryItems: [{ displayName: 'stale' }],
        groceryRefresh: freshness,
        groceryState: { pasta: false },
      });
      await pending;
      expect(useWeekStore.getState().groceryItems).toEqual([]);
    }
  );

  it('applies remote grocery snapshot even when local groceryState changed during in-flight refreshGroceries', async () => {
    let resolve!: (value: any) => void;
    vi.mocked(getSchedule).mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    usePlannerStore.setState({ groceryState: { pasta: false } });
    const pending = useWeekStore.getState().refreshGroceries();
    usePlannerStore.setState({ groceryState: { pasta: true } });
    resolve({
      ...makeScheduleDays(),
      groceryListVersion: '3',
      groceryItems: [
        { rowId: 'pasta', displayName: 'Pasta', section: 'Pantry', normalizedKey: 'pasta' },
      ],
      groceryState: { pasta: false, milk: true },
    });
    await pending;
    expect(useWeekStore.getState().groceryItems).toHaveLength(1);
    expect(useWeekStore.getState().groceryListVersion).toBe('3');
    expect(usePlannerStore.getState().groceryState).toEqual({ pasta: false, milk: true });
  });

  it('skips redundant store writes on pure same-version echo in applyGrocerySnapshot', () => {
    const items = [
      { rowId: 'pasta', displayName: 'Pasta', section: 'Pantry', normalizedKey: 'pasta' },
    ];
    const snapshot = {
      weekStartDate: '2025-01-06',
      groceryListVersion: '5',
      groceryItems: items as any,
      groceryState: { pasta: true },
    };
    expect(useWeekStore.getState().applyGrocerySnapshot(snapshot)).toBe(true);
    const weekSpy = vi.fn();
    const unsubWeek = useWeekStore.subscribe(weekSpy);
    const plannerSpy = vi.fn();
    const unsubPlanner = usePlannerStore.subscribe(plannerSpy);

    expect(useWeekStore.getState().applyGrocerySnapshot(snapshot)).toBe(true);
    expect(weekSpy).not.toHaveBeenCalled();
    expect(plannerSpy).not.toHaveBeenCalled();

    usePlannerStore.setState({ groceryState: { pasta: false } });
    plannerSpy.mockClear();
    expect(useWeekStore.getState().applyGrocerySnapshot(snapshot)).toBe(true);
    expect(weekSpy).not.toHaveBeenCalled();
    expect(plannerSpy).toHaveBeenCalledTimes(1);
    expect(usePlannerStore.getState().groceryState).toEqual({ pasta: true });

    unsubWeek();
    unsubPlanner();
  });
});
