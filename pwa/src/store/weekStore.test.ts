import { scalarQuantity, fixtureGroceryId } from '@/testing/grocery-fixtures';
import { DateOnly } from '@microsoft/kiota-abstractions';
import fc from 'fast-check';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWeekStore, selectTodayState } from './weekStore';
import type { UILocalScheduleDay } from './weekStore';
import { usePlannerStore } from './plannerStore';
import { useDiscoveryStore } from './discoveryStore';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';
import { calendarTime } from '@/lib/deployment-calendar';
import * as imageDate from '@/lib/imageUtils';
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

import {
  assignRecipeToDay,
  getSchedule,
  getSmartDefaults,
  lockSchedule,
  moveRecipe,
  openVoting,
  removeRecipeFromDay,
} from '@/lib/api/planner';
import { apiClient } from '@/lib/api/api-client';

const calendar = {
  timeZone: 'UTC',
  today: '2025-01-06',
  capturedAtUtc: '2025-01-06T12:00:00Z',
  currentWeekStartDate: '2025-01-06',
  referenceWeekStartDate: '2025-01-06',
  nextDayAtUtc: '2025-01-07T00:00:00Z',
};

// ─── Helpers ─────────────────────────────────────────────────────────────────

function at<T>(items: readonly T[], index: number): T {
  const item = items[index];
  if (item === undefined) throw new Error(`Expected item at index ${index}`);
  return item;
}

function makeDay(overrides: Partial<UILocalScheduleDay> = {}): UILocalScheduleDay {
  return {
    date: '2025-01-06',
    day: 'Mon',
    recipe: undefined,
    _uiId: 'test-ui-id',
    ...overrides,
  };
}

function makeScheduleDays(days: Partial<UILocalScheduleDay>[] = [], revision = 0) {
  const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return {
    calendar,
    weekStartDate: '2025-01-06',
    votingRoundId: null,
    weekOffset: 0,
    groceryListVersion: '1',
    locked: false,
    status: 0,
    revision,
    days: days.map((d, i) => ({
      date: d.date ?? `2025-01-0${i + 6}`,
      day: d.day ?? dayNames[i % 7],
      plan:
        d.plan ??
        (d.recipe
          ? { kind: 'meal', dishes: [{ role: 'main', recipe: d.recipe }] }
          : { kind: 'empty' }),
      ...(d.status !== undefined ? { status: d.status } : {}),
      ...(d.occurrenceId !== undefined ? { occurrenceId: d.occurrenceId } : {}),
    })),
  } as any;
}

// ─── Reset store before each test ────────────────────────────────────────────

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getSchedule).mockReset().mockResolvedValue(undefined);
  vi.mocked(assignRecipeToDay).mockReset().mockResolvedValue(undefined);
  vi.mocked(removeRecipeFromDay).mockReset().mockResolvedValue(undefined);
  vi.mocked(moveRecipe).mockReset().mockResolvedValue(undefined);
  vi.mocked(getSmartDefaults).mockReset().mockResolvedValue(null);
  useDiscoveryStore.setState({ session: null, sessionStatus: 'unknown' });
  useWeekStore.setState({
    calendar,
    calendarAnchor: null,
    calendarError: null,
    pendingCalendarAction: null,
    weekStartDate: '2025-01-06',
    votingRoundId: null,
    weekOffset: 0,
    schedule: [],
    pinnedCurrentWeek: null,
    acceptedRevision: 0,
    demoGeneration: null,
    skipCookedCelebration: false,
    pendingMutations: {},
    deferredWeekSnapshot: null,
    groceryItems: [],
    groceryListVersion: null,
    groceryVersionWeek: null,
    authoritativeGroceryChecks: {},
    groceryExtras: [],
    pendingGroceryExtraIds: new Set(),
    status: 0,
    isLoading: false,
    lastSyncedAt: null,
  } as any);
  usePlannerStore.setState({
    groceryState: {},
    isDragActive: false,
  });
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

describe('weekStore — assignment rollback', () => {
  it.each(['closeVoting', 'lockWeek'] as const)(
    'does not roll back a newly viewed week after failed %s',
    async (action) => {
      let rejectClose!: (reason: Error) => void;
      vi.mocked(lockSchedule).mockImplementationOnce(
        () =>
          new Promise((_, reject) => {
            rejectClose = reject;
          })
      );
      vi.mocked(getSchedule).mockResolvedValue(makeScheduleDays([]));
      const pending = useWeekStore.getState()[action]();
      await Promise.resolve();
      useWeekStore.setState({ weekOffset: 1, weekStartDate: '2025-01-13', status: 1 });
      rejectClose(new Error('Lost old response'));
      await expect(pending).rejects.toThrow();
      expect(useWeekStore.getState().status).toBe(1);
      expect(useWeekStore.getState().weekStartDate).toBe('2025-01-13');
    }
  );

  it('recovers a committed close after publication or response failure', async () => {
    const data = makeScheduleDays([]);
    data.status = 1;
    data.votingRoundId = '01111111-1111-4111-8111-111111111111';
    vi.mocked(getSchedule)
      .mockResolvedValueOnce(data)
      .mockResolvedValue({ ...data, status: 2, locked: true });
    vi.mocked(getSmartDefaults).mockResolvedValue(null);
    vi.mocked(lockSchedule).mockRejectedValueOnce(new Error('Lost response'));
    await useWeekStore.getState().init(0);
    const refresh = vi
      .spyOn(useDiscoveryStore.getState(), 'refreshSession')
      .mockResolvedValue(undefined);
    try {
      await expect(useWeekStore.getState().closeVoting()).resolves.toBeUndefined();
      expect(useWeekStore.getState().status).toBe(2);
      expect(refresh).toHaveBeenCalled();
    } finally {
      refresh.mockRestore();
    }
  });

  it('closes using the round identity captured with the loaded schedule', async () => {
    const data = makeScheduleDays([]);
    data.status = 1;
    data.votingRoundId = '01111111-1111-4111-8111-111111111111';
    vi.mocked(getSchedule).mockResolvedValue(data);
    vi.mocked(getSmartDefaults).mockResolvedValue(null);
    await useWeekStore.getState().init(0);
    await useWeekStore.getState().closeVoting();
    expect(lockSchedule).toHaveBeenCalledWith(0, '2025-01-06', data.votingRoundId);
  });

  it('restores the optimistic slot when assignment fails', async () => {
    const existingDay = makeDay({ _uiId: 'existing-day' });
    useWeekStore.setState({ schedule: [existingDay] });
    vi.mocked(assignRecipeToDay).mockRejectedValue(new Error('assignment failed'));

    await expect(
      useWeekStore.getState().assignRecipe(0, {
        id: '11111111-1111-1111-1111-111111111111',
        name: 'Replacement recipe',
        image: '',
      })
    ).rejects.toThrow('Failed to assign recipe');

    expect(useWeekStore.getState().schedule).toEqual([existingDay]);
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

// ─── applySnapshot ────────────────────────────────────────────────────────────

describe('weekStore — applySnapshot', () => {
  it('ignores a snapshot for a different week', () => {
    const nextWeekDay = makeDay({ date: '2025-01-13' });
    useWeekStore.setState({ weekOffset: 1, schedule: [nextWeekDay] });

    useWeekStore.getState().applySnapshot(makeScheduleDays([{ date: '2025-01-06' }]));

    expect(useWeekStore.getState().schedule).toEqual([nextWeekDay]);
  });

  it('updates schedule from server snapshot', () => {
    const recipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 0 };
    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe }]);

    useWeekStore.getState().applySnapshot(snapshot);

    const state = useWeekStore.getState();
    expect(state.schedule).toHaveLength(1);
    expect(at(state.schedule, 0).recipe?.id).toBe('r1');
    expect(state.lastSyncedAt).not.toBeNull();
  });

  it('clears the last saved recipe from an authoritative empty week', () => {
    const recipe = builders.scheduleRecipe({ id: MOCK_IDS.RECIPE_LASAGNA, name: 'Last supper' });
    useWeekStore.setState({ schedule: [makeDay({ recipe, status: 1 })] });

    useWeekStore.getState().applySnapshot(makeScheduleDays([{}]));

    expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
    expect(at(useWeekStore.getState().schedule, 0).status).not.toBe(1);
  });

  it.each(['same', 'changed', 'closed'] as const)(
    'clears saved recipes while reconciling smart defaults for a %s round',
    (roundState) => {
      const round = '00000000-0000-4000-8000-000000000002';
      const empty = makeScheduleDays([{}, { date: '2025-01-07' }, { date: '2025-01-08' }]);
      empty.status = 1;
      empty.votingRoundId = round;
      empty.days[2].status = 3;
      empty.days[2].plan = {
        kind: 'notCooking',
        notCooking: { kind: 'custom', customLabel: 'Family dinner out' },
      };
      useWeekStore.getState().applySnapshot(empty);
      useWeekStore.getState().applySlotUpdate({
        date: '2025-01-06',
        recipe: builders.scheduleRecipe(),
        status: 0,
      });
      useWeekStore.getState().applySmartDefaultsUpdate({
        weekStartDate: DateOnly.parse('2025-01-06'),
        preSelectedRecipes: [
          {
            dayIndex: 1,
            recipeId: MOCK_IDS.RECIPE_TACOS,
            name: 'Pending tacos',
            voteCount: 2,
            unanimousVote: true,
          },
        ],
      });
      expect(at(useWeekStore.getState().schedule, 1)._isPending).toBe(true);
      const incoming = structuredClone(empty);
      if (roundState === 'changed') incoming.votingRoundId = '00000000-0000-4000-8000-000000000003';
      if (roundState === 'closed') incoming.status = 2;

      useWeekStore.getState().applySnapshot(incoming);

      const days = useWeekStore.getState().schedule;
      expect(at(days, 0).recipe).toBeUndefined();
      if (roundState === 'same') {
        expect(days[1]).toMatchObject({
          recipe: { id: MOCK_IDS.RECIPE_TACOS },
          _isPending: true,
          _voteCount: 2,
          _unanimousVote: true,
        });
      } else {
        expect(at(days, 1).recipe).toBeUndefined();
        expect(at(days, 1)._isPending).not.toBe(true);
      }
      expect(days[2]).toMatchObject({
        status: 3,
        plan: {
          kind: 'notCooking',
          notCooking: { kind: 'custom', customLabel: 'Family dinner out' },
        },
      });
    }
  );

  it('preserves _isPending metadata when snapshot has no recipe for that date', () => {
    const pendingRecipe = {
      id: 'pending-1',
      name: 'Smart Default',
      image: '/img/p1',
      voteCount: 2,
    };

    // Seed the store with a pending slot
    useWeekStore.setState({
      schedule: [
        makeDay({
          date: '2025-01-06',
          recipe: pendingRecipe as any,
          _isPending: true,
          _voteCount: 2,
          _unanimousVote: false,
        }),
      ],
    });

    // Snapshot from server has no recipe for that date (empty slot)
    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: null }]);

    useWeekStore.getState().applySnapshot(snapshot);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0)._isPending).toBe(true);
    expect(at(state.schedule, 0)._voteCount).toBe(2);
    expect(at(state.schedule, 0)._unanimousVote).toBe(false);
    expect(at(state.schedule, 0).recipe?.id).toBe('pending-1');
  });

  it('does NOT preserve _isPending when snapshot has a real recipe for that date', () => {
    const pendingRecipe = {
      id: 'pending-1',
      name: 'Smart Default',
      image: '/img/p1',
      voteCount: 2,
    };
    const serverRecipe = { id: 'server-1', name: 'Server Recipe', image: '/img/s1', voteCount: 0 };

    useWeekStore.setState({
      schedule: [
        makeDay({
          date: '2025-01-06',
          recipe: pendingRecipe as any,
          _isPending: true,
          _voteCount: 2,
        }),
      ],
    });

    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: serverRecipe }]);

    useWeekStore.getState().applySnapshot(snapshot);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe?.id).toBe('server-1');
    // _isPending is not set by buildScheduleDays for a real recipe
    expect(at(state.schedule, 0)._isPending).toBeUndefined();
  });

  it('applies snapshot when pendingMutations is empty', () => {
    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: { id: 'new' } as any }], 1);
    useWeekStore.getState().applySnapshot(snapshot);

    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('new');
  });

  it('skips schedule update when pendingMutations has an in-flight mutation', () => {
    const initialSchedule = [makeDay({ date: '2025-01-06', _uiId: 'old' })];
    useWeekStore.setState({
      schedule: initialSchedule,
      pendingMutations: {
        'move-1': { id: 'move-1', kind: 'move', weekStartDate: '2025-01-06', startedAt: 10 },
      },
    });

    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: { id: 'new' } as any }], 1);
    useWeekStore.getState().applySnapshot(snapshot);

    expect(useWeekStore.getState().schedule).toBe(initialSchedule); // not clobbered
    expect(useWeekStore.getState().deferredWeekSnapshot).toBe(snapshot);
  });

  it('skips schedule update while a local drag is active but still applies status', () => {
    const initialSchedule = [makeDay({ date: '2025-01-06', _uiId: 'old' })];
    useWeekStore.setState({ schedule: initialSchedule, status: 0 });
    usePlannerStore.setState({ isDragActive: true });

    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: { id: 'new' } as any }], 1);
    snapshot.status = 1;

    useWeekStore.getState().applySnapshot(snapshot);

    expect(useWeekStore.getState().schedule).toBe(initialSchedule);
    expect(useWeekStore.getState().status).toBe(1);
    expect(useWeekStore.getState().deferredWeekSnapshot).toBe(snapshot);
  });

  it('defers an incoming snapshot while pendingMutations holds an in-flight local mutation and reconciles once settled', async () => {
    let resolveMove!: () => void;
    vi.mocked(moveRecipe).mockImplementationOnce(
      () =>
        new Promise((done) => {
          resolveMove = () => done(undefined);
        })
    );
    const initialSchedule = [
      makeDay({
        date: '2025-01-06',
        recipe: { id: 'r0', name: 'R0', image: '' } as any,
        _uiId: '0',
      }),
      makeDay({
        date: '2025-01-07',
        recipe: { id: 'r1', name: 'R1', image: '' } as any,
        _uiId: '1',
      }),
    ];
    useWeekStore.setState({ schedule: initialSchedule, acceptedRevision: 5 });
    useWeekStore.getState().reorderLocally(0, 1, initialSchedule);
    useWeekStore.getState().commitMove(0, 1, initialSchedule);

    expect(Object.keys(useWeekStore.getState().pendingMutations).length).toBeGreaterThan(0);

    const snapshot = makeScheduleDays(
      [
        { date: '2025-01-06', recipe: { id: 'remote', name: 'Remote', image: '' } as any },
        { date: '2025-01-07', recipe: null },
      ],
      6
    );
    useWeekStore.getState().applySnapshot(snapshot);

    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('r1');
    expect(useWeekStore.getState().deferredWeekSnapshot).toBe(snapshot);

    vi.mocked(getSchedule).mockResolvedValueOnce(
      makeScheduleDays(
        [
          { date: '2025-01-06', recipe: { id: 'settled', name: 'Settled', image: '' } as any },
          { date: '2025-01-07', recipe: null },
        ],
        7
      )
    );
    resolveMove();
    await vi.waitFor(() =>
      expect(Object.keys(useWeekStore.getState().pendingMutations)).toHaveLength(0)
    );
    await vi.waitFor(() =>
      expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('settled')
    );
    expect(useWeekStore.getState().acceptedRevision).toBe(7);
  });

  it('applies a non-stale snapshot directly when no local mutation or drag is active', () => {
    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: { id: 'remote' } as any }], 8);

    useWeekStore.getState().applySnapshot(snapshot);

    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('remote');
    expect(useWeekStore.getState().acceptedRevision).toBe(8);
  });

  it('applySnapshot sets groceryState atomically — same tick as schedule', () => {
    // Arrange: snapshot carries groceryState in additionalData (Kiota AdditionalDataHolder pattern)
    const snapshot = {
      ...makeScheduleDays([{ date: '2025-01-06', recipe: null }]),
      groceryState: {
        additionalData: {
          [fixtureGroceryId('Carrots')]: true,
          [fixtureGroceryId('Onions')]: false,
        },
      },
    } as any;

    // Track the order of state updates
    const updateOrder: string[] = [];
    const unsubWeek = useWeekStore.subscribe(() => updateOrder.push('week'));
    const unsubPlanner = usePlannerStore.subscribe(() => updateOrder.push('planner'));

    useWeekStore.getState().applySnapshot(snapshot);

    unsubWeek();
    unsubPlanner();

    // Both stores must have been updated
    expect(useWeekStore.getState().schedule).toHaveLength(1);
    expect(usePlannerStore.getState().groceryState).toEqual({
      [fixtureGroceryId('Carrots')]: true,
      [fixtureGroceryId('Onions')]: false,
    });

    // Both updates must have fired (week first, then planner — same synchronous tick)
    expect(updateOrder).toContain('week');
    expect(updateOrder).toContain('planner');
    // week update fires before planner (schedule set before groceryState)
    expect(updateOrder.indexOf('week')).toBeLessThan(updateOrder.indexOf('planner'));
  });

  it('clears prior checks from an empty generated-client dictionary', () => {
    usePlannerStore.setState({ groceryState: { [fixtureGroceryId('Old')]: true } });
    useWeekStore.getState().applySnapshot({
      ...makeScheduleDays(),
      groceryState: { additionalData: {} },
    });
    expect(usePlannerStore.getState().groceryState).toEqual({});
  });

  it('applySnapshot does not call setGroceryState when groceryState is absent', () => {
    const setGrocerySpy = vi.spyOn(usePlannerStore.getState(), 'setGroceryState');

    const snapshot = makeScheduleDays([{ date: '2025-01-06', recipe: null }]);
    // No groceryState field on snapshot
    useWeekStore.getState().applySnapshot(snapshot);

    expect(setGrocerySpy).not.toHaveBeenCalled();
    setGrocerySpy.mockRestore();
  });
});

// ─── applySlotUpdate ──────────────────────────────────────────────────────────

describe('weekStore — applySlotUpdate', () => {
  it('updates matching day with new recipe and status', () => {
    useWeekStore.setState({
      schedule: [
        makeDay({ date: '2025-01-06', recipe: undefined }),
        makeDay({ date: '2025-01-07', recipe: undefined }),
      ],
    });

    const recipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 0 };
    useWeekStore.getState().applySlotUpdate({ date: '2025-01-06', recipe, status: 1 });

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe?.id).toBe('r1');
    expect(at(state.schedule, 0).status).toBe(1);
    // Other day unchanged
    expect(at(state.schedule, 1).recipe).toBeUndefined();
  });

  it('is a no-op when schedule is [] (BS-2 pre-init SSE event drop)', () => {
    useWeekStore.setState({ schedule: [] });

    const recipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 0 };
    useWeekStore.getState().applySlotUpdate({ date: '2025-01-06', recipe, status: 1 });

    expect(useWeekStore.getState().schedule).toHaveLength(0);
  });

  it('is a no-op when date is not in current week', () => {
    const existingRecipe = { id: 'r-existing', name: 'Existing', image: '/img/e', voteCount: 0 };
    useWeekStore.setState({
      schedule: [makeDay({ date: '2025-01-06', recipe: existingRecipe as any })],
    });

    const newRecipe = { id: 'r-new', name: 'New', image: '/img/n', voteCount: 0 };
    // Date not in current week
    useWeekStore.getState().applySlotUpdate({ date: '2025-02-10', recipe: newRecipe, status: 1 });

    // Schedule unchanged
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('r-existing');
  });

  it('clears recipe when recipe is null', () => {
    const existingRecipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 0 };
    useWeekStore.setState({
      schedule: [makeDay({ date: '2025-01-06', recipe: existingRecipe as any })],
    });

    useWeekStore.getState().applySlotUpdate({ date: '2025-01-06', recipe: null, status: 0 });

    expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
  });
});

// ─── applyVoteUpdate ──────────────────────────────────────────────────────────

describe('weekStore — applyVoteUpdate', () => {
  it('updates voteCount on matching recipe', () => {
    const recipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 1 };
    useWeekStore.setState({
      schedule: [
        makeDay({ date: '2025-01-06', recipe: recipe as any }),
        makeDay({ date: '2025-01-07', recipe: undefined }),
      ],
    });

    useWeekStore.getState().applyVoteUpdate({ recipeId: 'r1', voteCount: 3 });

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe?.voteCount).toBe(3);
    // Other day unchanged
    expect(at(state.schedule, 1).recipe).toBeUndefined();
  });

  it('is a no-op when recipeId does not match any day', () => {
    const recipe = { id: 'r1', name: 'Pasta', image: '/img/r1', voteCount: 1 };
    useWeekStore.setState({
      schedule: [makeDay({ date: '2025-01-06', recipe: recipe as any })],
    });

    useWeekStore.getState().applyVoteUpdate({ recipeId: 'r-unknown', voteCount: 99 });

    expect(at(useWeekStore.getState().schedule, 0).recipe?.voteCount).toBe(1);
  });
});

// ─── applySmartDefaultsUpdate ─────────────────────────────────────────────────

describe('weekStore — applySmartDefaultsUpdate', () => {
  it('merges pre-selected recipes into pending slots', () => {
    useWeekStore.setState({
      schedule: [
        makeDay({ date: '2025-01-06', recipe: undefined }),
        makeDay({ date: '2025-01-07', recipe: undefined }),
      ],
    });

    const defaults = {
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      familySize: 4,
      consensusThreshold: 3,
      consensusRecipesCount: 1,
      openSlots: [],
      preSelectedRecipes: [
        {
          dayIndex: 0,
          recipeId: 'smart-1',
          name: 'Smart Pasta',
          heroImageUrl: '/img/smart-1',
          voteCount: 3,
          unanimousVote: false,
          isLocked: false,
        },
      ],
    } as any;

    useWeekStore.getState().applySmartDefaultsUpdate(defaults);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe?.id).toBe('smart-1');
    expect(at(state.schedule, 0).recipe?.name).toBe('Smart Pasta');
    expect(at(state.schedule, 0)._isPending).toBe(true);
    expect(at(state.schedule, 0)._voteCount).toBe(3);
    // Day 1 unchanged
    expect(at(state.schedule, 1).recipe).toBeUndefined();
  });

  it('does not overwrite confirmed (non-pending) slots', () => {
    const confirmedRecipe = {
      id: 'confirmed-1',
      name: 'Confirmed Meal',
      image: '/img/c1',
      voteCount: 0,
    };
    useWeekStore.setState({
      schedule: [
        // Confirmed slot: has recipe, _isPending is falsy
        makeDay({ date: '2025-01-06', recipe: confirmedRecipe as any, _isPending: false }),
      ],
    });

    const defaults = {
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      familySize: 4,
      consensusThreshold: 3,
      consensusRecipesCount: 1,
      openSlots: [],
      preSelectedRecipes: [
        {
          dayIndex: 0,
          recipeId: 'smart-1',
          name: 'Smart Pasta',
          heroImageUrl: '/img/smart-1',
          voteCount: 3,
          unanimousVote: false,
          isLocked: false,
        },
      ],
    } as any;

    useWeekStore.getState().applySmartDefaultsUpdate(defaults);

    // Confirmed slot must not be overwritten
    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe?.id).toBe('confirmed-1');
    expect(at(state.schedule, 0)._isPending).toBe(false);
  });

  it('clears a pending slot when its recipe drops below threshold (not in defaults)', () => {
    const pendingRecipe = { id: 'pending-1', name: 'Pending Meal', image: '/img/p1', voteCount: 1 };
    useWeekStore.setState({
      schedule: [
        makeDay({
          date: '2025-01-06',
          recipe: pendingRecipe as any,
          _isPending: true,
          _voteCount: 1,
          _unanimousVote: false,
        }),
      ],
    });

    // Empty preSelectedRecipes — recipe dropped below threshold
    const defaults = {
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      familySize: 4,
      consensusThreshold: 3,
      consensusRecipesCount: 0,
      openSlots: [],
      preSelectedRecipes: [],
    } as any;

    useWeekStore.getState().applySmartDefaultsUpdate(defaults);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0).recipe).toBeUndefined();
    expect(at(state.schedule, 0)._isPending).toBe(false);
    expect(at(state.schedule, 0)._voteCount).toBeNull();
    expect(at(state.schedule, 0)._unanimousVote).toBeNull();
  });
});

// ─── closeVoting ─────────────────────────────────────────────────────────────

describe('weekStore — closeVoting', () => {
  it('promotes pending suggestions to official assignments before locking', async () => {
    const mockedAssign = vi.mocked(assignRecipeToDay);
    const mockedLock = vi.mocked(lockSchedule);

    mockedAssign.mockResolvedValue({ success: true } as any);
    mockedLock.mockResolvedValue({ success: true } as any);

    const pendingRecipe = { id: 'p1', name: 'Pasta', image: '/img/p1', voteCount: 2 };
    const confirmedRecipe = { id: 'c1', name: 'Curry', image: '/img/c1', voteCount: 0 };

    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      status: 1, // Voting Open
      schedule: [
        makeDay({ date: '2025-01-06', recipe: pendingRecipe as any, _isPending: true }),
        makeDay({ date: '2025-01-07', recipe: confirmedRecipe as any, _isPending: false }),
        makeDay({ date: '2025-01-08', recipe: undefined }), // empty
      ],
    });

    await useWeekStore.getState().closeVoting();

    // Should have called assignRecipeToDay for the pending item ONLY
    expect(mockedAssign).toHaveBeenCalledTimes(1);
    expect(mockedAssign).toHaveBeenCalledWith(
      0,
      0,
      expect.objectContaining({ id: 'p1' }),
      '2025-01-06',
      true
    );

    // Should have called lockSchedule AFTER assignments
    expect(mockedLock).toHaveBeenCalledTimes(1);
    expect(mockedLock).toHaveBeenCalledWith(0, '2025-01-06');

    // Status should be 2 (Locked)
    expect(useWeekStore.getState().status).toBe(2);
    expect(at(useWeekStore.getState().schedule, 0)._isPending).toBe(false);
  });

  it('skips promoting pending suggestions for dates earlier than today when closing voting', async () => {
    const mockedAssign = vi.mocked(assignRecipeToDay);
    const mockedLock = vi.mocked(lockSchedule);

    mockedAssign.mockResolvedValue({ success: true } as any);
    mockedLock.mockResolvedValue({ success: true } as any);

    const pastPending = { id: 'p-past', name: 'Past Pasta', image: '/img/past', voteCount: 2 };
    const todayPending = { id: 'p-today', name: 'Today Curry', image: '/img/today', voteCount: 2 };

    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      status: 1,
      schedule: [
        makeDay({ date: '2025-01-05', recipe: pastPending as any, _isPending: true }),
        makeDay({ date: '2025-01-06', recipe: todayPending as any, _isPending: true }),
      ],
    });

    await useWeekStore.getState().closeVoting();

    expect(mockedAssign).toHaveBeenCalledTimes(1);
    expect(mockedAssign).toHaveBeenCalledWith(
      0,
      1,
      expect.objectContaining({ id: 'p-today' }),
      '2025-01-06',
      true
    );
    expect(mockedLock).toHaveBeenCalledTimes(1);
    expect(useWeekStore.getState().status).toBe(2);
  });
});

describe('weekStore — active voting week smart-defaults regression (red)', () => {
  it('ignores an older init response after navigation to another week', async () => {
    const mockedGetSchedule = vi.mocked(getSchedule);
    let resolveCurrentWeek!: (value: ReturnType<typeof makeScheduleDays>) => void;
    const currentWeekResponse = new Promise<ReturnType<typeof makeScheduleDays>>((resolve) => {
      resolveCurrentWeek = resolve;
    });
    const nextWeekSchedule = makeScheduleDays([{ date: '2025-01-13' }]);
    nextWeekSchedule.weekOffset = 1;

    mockedGetSchedule
      .mockReturnValueOnce(currentWeekResponse as any)
      .mockResolvedValueOnce(nextWeekSchedule as any);

    const currentWeekInit = useWeekStore.getState().init(0);
    await useWeekStore.getState().init(1);
    resolveCurrentWeek(makeScheduleDays([{ date: '2025-01-06' }]));
    await currentWeekInit;

    expect(useWeekStore.getState().weekOffset).toBe(1);
    expect(useWeekStore.getState().schedule[0]?.date).toBe('2025-01-13');
  });

  it('init(1) with status=1 requests getSmartDefaults(1), not getSmartDefaults(0)', async () => {
    const mockedGetSchedule = vi.mocked(getSchedule);
    const mockedGetSmartDefaults = vi.mocked(getSmartDefaults);

    const scheduleData = makeScheduleDays([{ date: '2025-01-06', recipe: null }]);
    scheduleData.status = 1;
    scheduleData.weekOffset = 1;

    mockedGetSchedule.mockResolvedValue(scheduleData as any);
    mockedGetSmartDefaults.mockResolvedValue({
      weekOffset: 1,
      weekStartDate: '2025-01-13' as any,
      preSelectedRecipes: [],
      openSlots: [],
    } as any);

    await useWeekStore.getState().init(1);

    expect(mockedGetSchedule).toHaveBeenCalledWith(1, undefined);
    expect(mockedGetSmartDefaults).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSmartDefaults).not.toHaveBeenCalledWith(0, expect.anything());
  });

  it('openVoting() at weekOffset=1 requests getSchedule(1) and getSmartDefaults(1), not week 0', async () => {
    const mockedOpenVoting = vi.mocked(openVoting);
    const mockedGetSchedule = vi.mocked(getSchedule);
    const mockedGetSmartDefaults = vi.mocked(getSmartDefaults);

    useWeekStore.setState({ weekOffset: 1, status: 0, schedule: [makeDay()] });

    const scheduleData = makeScheduleDays([{ date: '2025-01-06', recipe: null }]);
    scheduleData.status = 1;
    scheduleData.weekOffset = 1;

    mockedOpenVoting.mockResolvedValue({ success: true } as any);
    mockedGetSchedule.mockResolvedValue(scheduleData as any);
    mockedGetSmartDefaults.mockResolvedValue({
      weekOffset: 1,
      weekStartDate: '2025-01-13' as any,
      preSelectedRecipes: [],
      openSlots: [],
    } as any);

    await useWeekStore.getState().openVoting();

    expect(mockedOpenVoting).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSchedule).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSmartDefaults).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSchedule).not.toHaveBeenCalledWith(0, expect.anything());
    expect(mockedGetSmartDefaults).not.toHaveBeenCalledWith(0, expect.anything());
  });

  it('openVoting() preserves responseStatusCode when the API rejects', async () => {
    const mockedOpenVoting = vi.mocked(openVoting);
    mockedOpenVoting.mockRejectedValueOnce(
      Object.assign(new Error('Conflict'), { responseStatusCode: 409 })
    );

    useWeekStore.setState({ weekOffset: 0, status: 0, schedule: [makeDay()] });

    await expect(useWeekStore.getState().openVoting()).rejects.toMatchObject({
      message: 'Failed to open voting',
      responseStatusCode: 409,
    });
  });

  it('sync() at weekOffset=1 with status=1 requests getSmartDefaults(1), not getSmartDefaults(0)', async () => {
    const mockedGetSchedule = vi.mocked(getSchedule);
    const mockedGetSmartDefaults = vi.mocked(getSmartDefaults);

    useWeekStore.setState({ weekOffset: 1, schedule: [makeDay()] });

    const scheduleData = makeScheduleDays([{ date: '2025-01-06', recipe: null }]);
    scheduleData.status = 1;
    scheduleData.weekOffset = 1;

    mockedGetSchedule.mockResolvedValue(scheduleData as any);
    mockedGetSmartDefaults.mockResolvedValue({
      weekOffset: 1,
      weekStartDate: '2025-01-13' as any,
      preSelectedRecipes: [],
      openSlots: [],
    } as any);

    await useWeekStore.getState().sync();

    expect(mockedGetSchedule).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSmartDefaults).toHaveBeenCalledWith(1, '2025-01-06');
    expect(mockedGetSmartDefaults).not.toHaveBeenCalledWith(0, expect.anything());
  });
});

describe('weekStore — applySmartDefaultsUpdate week guard', () => {
  it('applies smart defaults when defaults.weekOffset matches current weekOffset', () => {
    useWeekStore.setState({
      weekOffset: 1,
      calendar,
      weekStartDate: '2025-01-13',
      schedule: [makeDay({ date: '2025-01-06', day: 'Mon' })],
    });

    useWeekStore.getState().applySmartDefaultsUpdate({
      weekOffset: 1,
      weekStartDate: '2025-01-13' as any,
      preSelectedRecipes: [
        {
          dayIndex: 0,
          recipeId: 'r1',
          name: 'Pasta',
          heroImageUrl: '/api/recipes/r1/hero',
          voteCount: 3,
          familySize: 4,
          unanimousVote: false,
          isLocked: false,
        },
      ],
      openSlots: [],
      familySize: 4,
      consensusThreshold: 3,
      consensusRecipesCount: 1,
    } as any);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0)._isPending).toBe(true);
    expect(at(state.schedule, 0).recipe?.id).toBe('r1');
  });

  it('ignores smart defaults when defaults.weekOffset differs from current weekOffset', () => {
    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: '2025-01-06' as any,
      schedule: [makeDay({ date: '2025-01-06', day: 'Mon' })],
    });

    useWeekStore.getState().applySmartDefaultsUpdate({
      weekOffset: 1,
      weekStartDate: '2025-01-13' as any,
      preSelectedRecipes: [
        {
          dayIndex: 0,
          recipeId: 'r1',
          name: 'Pasta',
          heroImageUrl: '/api/recipes/r1/hero',
          voteCount: 3,
          familySize: 4,
          unanimousVote: false,
          isLocked: false,
        },
      ],
      openSlots: [],
      familySize: 4,
      consensusThreshold: 3,
      consensusRecipesCount: 1,
    } as any);

    const state = useWeekStore.getState();
    expect(at(state.schedule, 0)._isPending).toBeUndefined();
    expect(at(state.schedule, 0).recipe).toBeUndefined();
  });
});

it('keeps a skipped day occupied when stale smart defaults and snapshots arrive', async () => {
  const date = '2025-01-06';
  vi.mocked(getSchedule).mockResolvedValue({
    weekOffset: 0,
    weekStartDate: '2025-01-06' as any,
    calendar: {
      timeZone: 'UTC',
      today: date,
      capturedAtUtc: '2025-01-06T12:00:00Z',
      currentWeekStartDate: date,
      referenceWeekStartDate: date,
      nextDayAtUtc: '2025-01-07T00:00:00Z',
    } as any,
    status: 1,
    locked: false,
    days: [
      {
        date,
        day: 'Mon',
        status: 3,
        plan: {
          kind: 'notCooking',
          notCooking: { kind: 'custom', customLabel: 'Supper at Grandma’s' },
        } as any,
      },
    ],
  });
  vi.mocked(getSmartDefaults).mockResolvedValue({
    weekOffset: 0,
    weekStartDate: '2025-01-06' as any,
    familySize: 3,
    consensusThreshold: 2,
    consensusRecipesCount: 0,
    openSlots: [],
    preSelectedRecipes: [
      { dayIndex: 0, recipeId: '550e8400-e29b-41d4-a716-446655440001', name: 'Pasta' },
    ],
  });
  await useWeekStore.getState().init(0);
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
  useWeekStore.getState().applySmartDefaultsUpdate({
    weekOffset: 0,
    weekStartDate: '2025-01-06' as any,
    familySize: 3,
    consensusThreshold: 2,
    consensusRecipesCount: 0,
    openSlots: [],
    preSelectedRecipes: [{ dayIndex: 0, recipeId: '550e8400-e29b-41d4-a716-446655440001' }],
  });
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
});

describe('weekStore deployment reference', () => {
  it('retains the loaded reference for assignment and its follow-up read', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      weekOffset: 1,
      weekStartDate: '2026-10-12',
      status: 0,
      calendar: {
        timeZone: 'America/Toronto',
        today: '2026-10-11',
        capturedAtUtc: '2026-10-12T01:30:00Z',
        currentWeekStartDate: '2026-10-05',
        referenceWeekStartDate: '2026-10-05',
        nextDayAtUtc: '2026-10-12T04:00:00Z',
      },
      days: [{ date: '2026-10-12', day: 'Mon', recipe: null }],
    } as any);
    vi.mocked(assignRecipeToDay).mockResolvedValue(undefined);
    await useWeekStore.getState().init(1);
    const recipe = { id: '660e8400-e29b-41d4-a716-446655440011', name: 'Monday', image: '' };
    await useWeekStore.getState().assignRecipe(0, recipe);
    expect(assignRecipeToDay).toHaveBeenCalledWith(1, 0, recipe, '2026-10-05');
    expect(getSchedule).toHaveBeenLastCalledWith(1, '2026-10-05');
  });
});

describe('weekStore absolute Monday identity', () => {
  const context = {
    timeZone: 'America/Toronto',
    today: '2026-10-12',
    capturedAtUtc: '2026-10-12T04:30:00Z',
    currentWeekStartDate: '2026-10-12',
    referenceWeekStartDate: '2026-10-12',
    nextDayAtUtc: '2026-10-13T04:00:00Z',
  };
  const current = {
    day: 'Mon',
    date: '2026-10-12',
    recipe: null,
    _uiId: 'current-monday',
    status: 0,
  };
  beforeEach(() =>
    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: '2026-10-12',
      calendar: context,
      schedule: [current],
    })
  );

  it('rejects an old October 5 snapshot despite offset zero', () => {
    useWeekStore.getState().applySnapshot({
      weekOffset: 0,
      weekStartDate: '2026-10-05',
      days: [{ day: 'Mon', date: '2026-10-05', recipe: mockRecipeForCalendar() }],
    } as any);
    expect(at(useWeekStore.getState().schedule, 0).date).toBe('2026-10-12');
  });

  it('maps October 12 from another reference before checking numeric offsets', () => {
    useWeekStore.getState().applySnapshot({
      weekOffset: 1,
      weekStartDate: '2026-10-12',
      days: [{ day: 'Mon', date: '2026-10-12', recipe: mockRecipeForCalendar() }],
    } as any);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe(
      '660e8400-e29b-41d4-a716-446655440011'
    );
  });

  it('refreshes a snapshot without identity instead of applying it to week zero', () => {
    const sync = vi.spyOn(useWeekStore.getState(), 'sync').mockResolvedValue(undefined);
    try {
      useWeekStore.getState().applySnapshot({
        weekOffset: 0,
        days: [{ day: 'Mon', date: '2026-10-05', recipe: mockRecipeForCalendar() }],
      } as any);
      expect(sync).toHaveBeenCalledOnce();
      expect(at(useWeekStore.getState().schedule, 0).date).toBe('2026-10-12');
    } finally {
      sync.mockRestore();
    }
  });

  it('does not overlay old-week smart defaults onto a new Monday', () => {
    useWeekStore.getState().applySmartDefaultsUpdate({
      weekOffset: 0,
      weekStartDate: '2026-10-05',
      preSelectedRecipes: [
        { recipeId: '660e8400-e29b-41d4-a716-446655440011', name: 'Old candidate', dayIndex: 0 },
      ],
    } as any);
    expect(at(useWeekStore.getState().schedule, 0).recipe).toBeFalsy();
  });
});

function mockRecipeForCalendar() {
  return { id: '660e8400-e29b-41d4-a716-446655440011', name: 'Pinned Monday', image: '' };
}

it('does not merge a delayed HTTP response after the loaded absolute week changes', async () => {
  let resolve!: (value: any) => void;
  vi.mocked(getSchedule).mockReturnValueOnce(
    new Promise((complete) => {
      resolve = complete;
    })
  );
  const pending = useWeekStore.getState().sync();
  useWeekStore.setState({
    weekOffset: 0,
    weekStartDate: '2026-10-12',
    schedule: [makeDay({ date: '2026-10-12' })],
  });
  resolve(makeScheduleDays([{ date: '2025-01-06' }]));
  await pending;
  expect(at(useWeekStore.getState().schedule, 0).date).toBe('2026-10-12');
});

describe('session pending suggestion authority', () => {
  const session = (revision: number, recipes: any[] = []) =>
    ({
      incarnationId: '00000000-0000-4000-8000-000000000001',
      revision,
      roundId: '00000000-0000-4000-8000-000000000002',
      weekStartDate: '2025-01-06',
      phase: 'collecting',
      requiredSlots: 7,
      coveredSlots: recipes.length,
      candidateCount: recipes.length,
      smartDefaults: {
        weekStartDate: '2025-01-06',
        weekOffset: 0,
        preSelectedRecipes: recipes,
        openSlots: [],
      },
    }) as any;
  it('an obsolete initialization result cannot restore a withdrawn pending recipe', async () => {
    let resolve!: (value: any) => void;
    vi.mocked(getSchedule).mockResolvedValue({
      ...makeScheduleDays([{}]),
      status: 1,
      votingRoundId: '00000000-0000-4000-8000-000000000002',
    });
    vi.mocked(getSmartDefaults).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    const init = useWeekStore.getState().init(0);
    await vi.waitFor(() => expect(getSmartDefaults).toHaveBeenCalled());
    useDiscoveryStore.getState().applySession(session(2), true);
    resolve({
      weekStartDate: '2025-01-06',
      preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old', name: 'Old' }],
    });
    await init;
    expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
  });
  it('an ordinary week snapshot cannot resurrect replaced pending suggestions', () => {
    useWeekStore.setState({
      status: 1,
      votingRoundId: '00000000-0000-4000-8000-000000000002',
      schedule: [makeDay({ recipe: { id: 'old' } as any, _isPending: true })],
    });
    useDiscoveryStore.getState().applySession(session(2), true);
    // An old snapshot contains no pending assignments; accepted session remains authoritative.
    useWeekStore.getState().applySnapshot({
      ...makeScheduleDays([{}]),
      status: 1,
      votingRoundId: '00000000-0000-4000-8000-000000000002',
    });
    expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
  });
  it('reconciles successful promotions after another target conflicts, without locking', async () => {
    useWeekStore.setState({
      status: 1,
      schedule: [
        makeDay({ recipe: { id: 'a', name: 'A' } as any, _isPending: true }),
        makeDay({ date: '2025-01-07', recipe: { id: 'b', name: 'B' } as any, _isPending: true }),
      ],
    });
    vi.mocked(assignRecipeToDay)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('occupied'));
    const persisted = makeScheduleDays([
      { recipe: { id: 'a', name: 'A' } as any },
      { date: '2025-01-07' },
    ]);
    persisted.days[1] = {
      ...persisted.days[1],
      status: 3,
      nonCooking: { kind: 'custom', customLabel: 'Party' },
    };
    vi.mocked(getSchedule).mockResolvedValue({ ...persisted, status: 1 });
    await expect(useWeekStore.getState().closeVoting()).rejects.toThrow('Failed to close voting');
    expect(lockSchedule).not.toHaveBeenCalled();
    expect(at(useWeekStore.getState().schedule, 0)._isPending).not.toBe(true);
    expect(at(useWeekStore.getState().schedule, 1).status).toBe(3);
  });
});

it('serializes guarded promotions and locks only after they all succeed', async () => {
  let resolve!: (value: any) => void;
  useWeekStore.setState({
    status: 1,
    schedule: [
      makeDay({ recipe: { id: 'a' } as any, _isPending: true }),
      makeDay({ date: '2025-01-07', recipe: { id: 'b' } as any, _isPending: true }),
    ],
  });
  vi.mocked(assignRecipeToDay)
    .mockReturnValueOnce(
      new Promise((r) => {
        resolve = r;
      })
    )
    .mockResolvedValueOnce(undefined);
  vi.mocked(lockSchedule).mockResolvedValue(undefined);
  const closing = useWeekStore.getState().closeVoting();
  await Promise.resolve();
  expect(assignRecipeToDay).toHaveBeenCalledTimes(1);
  expect(lockSchedule).not.toHaveBeenCalled();
  resolve(undefined);
  await closing;
  expect(assignRecipeToDay).toHaveBeenCalledTimes(2);
  expect(lockSchedule).toHaveBeenCalledTimes(1);
});
it('does not apply an earlier round session defaults when the same week reopens', async () => {
  const oldRound = '00000000-0000-4000-8000-000000000002';
  const newRound = '00000000-0000-4000-8000-000000000003';
  useWeekStore.setState({ status: 1, votingRoundId: oldRound });
  useDiscoveryStore.getState().applySession(
    {
      incarnationId: '00000000-0000-4000-8000-000000000001',
      revision: 2,
      roundId: oldRound,
      weekStartDate: '2025-01-06',
      phase: 'converged',
      requiredSlots: 1,
      coveredSlots: 1,
      candidateCount: 1,
      smartDefaults: {
        weekStartDate: DateOnly.parse('2025-01-06'),
        preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old' }],
      },
    } as any,
    true
  );
  vi.mocked(getSchedule).mockResolvedValue({
    ...makeScheduleDays([{}]),
    status: 1,
    votingRoundId: newRound,
  });
  vi.mocked(getSmartDefaults).mockResolvedValue({
    weekStartDate: '2025-01-06',
    preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old' }],
  } as any);
  await useWeekStore.getState().init(0);
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
});
it('confirmed close removes prior pending suggestion retention', () => {
  useWeekStore.setState({
    status: 1,
    schedule: [makeDay({ recipe: { id: 'old' } as any, _isPending: true })],
  });
  useWeekStore.getState().applySnapshot({ ...makeScheduleDays([{}]), status: 2 });
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
});

it('a delayed initialization cannot reopen a confirmed closed round', async () => {
  const oldRound = '00000000-0000-4000-8000-000000000002';
  let resolve!: (value: any) => void;
  useWeekStore.setState({ status: 1, votingRoundId: oldRound });
  vi.mocked(getSchedule).mockResolvedValue({
    ...makeScheduleDays([{}]),
    status: 1,
    votingRoundId: oldRound,
  });
  vi.mocked(getSmartDefaults).mockReturnValue(
    new Promise((r) => {
      resolve = r;
    })
  );
  const init = useWeekStore.getState().init(0);
  await vi.waitFor(() => expect(getSmartDefaults).toHaveBeenCalled());
  useWeekStore
    .getState()
    .applySnapshot({ ...makeScheduleDays([{}]), status: 2, votingRoundId: oldRound });
  useDiscoveryStore.getState().applySession(
    {
      incarnationId: '00000000-0000-4000-8000-000000000001',
      revision: 3,
      roundId: '00000000-0000-4000-8000-000000000003',
      weekStartDate: null,
      phase: 'unowned',
      requiredSlots: null,
      coveredSlots: null,
      candidateCount: null,
      smartDefaults: null,
    } as any,
    true
  );
  resolve({ weekStartDate: '2025-01-06', preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old' }] });
  await init;
  expect(useWeekStore.getState().status).toBe(2);
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
  expect(useWeekStore.getState().isLoading).toBe(false);
});

it('a delayed sync cannot restore the previous round identity after reopening', async () => {
  const oldRound = '00000000-0000-4000-8000-000000000002';
  const newRound = '00000000-0000-4000-8000-000000000003';
  let resolve!: (value: any) => void;
  useWeekStore.setState({ status: 1, votingRoundId: oldRound, schedule: [makeDay()] });
  vi.mocked(getSchedule).mockReturnValue(
    new Promise((r) => {
      resolve = r;
    })
  );
  vi.mocked(getSmartDefaults).mockResolvedValue(null);
  const syncing = useWeekStore.getState().sync();
  useWeekStore
    .getState()
    .applySnapshot({ ...makeScheduleDays([{}]), status: 1, votingRoundId: newRound });
  resolve({ ...makeScheduleDays([{}]), status: 1, votingRoundId: oldRound });
  await syncing;
  expect(useWeekStore.getState().votingRoundId).toBe(newRound);
});

it('delayed open results cannot restore a round closed by another member', async () => {
  const round = '00000000-0000-4000-8000-000000000002';
  let resolve!: (value: any) => void;
  vi.mocked(openVoting).mockResolvedValue(undefined);
  vi.mocked(getSchedule).mockResolvedValue({
    ...makeScheduleDays([{}]),
    status: 1,
    votingRoundId: round,
  });
  vi.mocked(getSmartDefaults).mockReturnValue(
    new Promise((r) => {
      resolve = r;
    })
  );
  const opening = useWeekStore.getState().openVoting();
  await vi.waitFor(() => expect(getSmartDefaults).toHaveBeenCalled());
  useWeekStore
    .getState()
    .applySnapshot({ ...makeScheduleDays([{}]), status: 2, votingRoundId: round });
  resolve({ weekStartDate: '2025-01-06', preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old' }] });
  await opening;
  expect(useWeekStore.getState().status).toBe(2);
  expect(at(useWeekStore.getState().schedule, 0).recipe).toBeUndefined();
});

it('failed old open completion cannot roll back a later confirmed round', async () => {
  let reject!: (error: Error) => void;
  vi.mocked(openVoting).mockReturnValue(
    new Promise((_, r) => {
      reject = r;
    })
  );
  const opening = useWeekStore.getState().openVoting();
  const round = '00000000-0000-4000-8000-000000000003';
  useWeekStore
    .getState()
    .applySnapshot({ ...makeScheduleDays([{}]), status: 1, votingRoundId: round });
  reject(new Error('lost old response'));
  await expect(opening).rejects.toThrow();
  expect(useWeekStore.getState().status).toBe(1);
  expect(useWeekStore.getState().votingRoundId).toBe(round);
});

it('a recovered old close receipt cannot replace a subsequently reopened round', async () => {
  const oldRound = '00000000-0000-4000-8000-000000000002';
  const newRound = '00000000-0000-4000-8000-000000000003';
  let reject!: (error: Error) => void;
  useWeekStore.setState({ status: 1, votingRoundId: oldRound });
  vi.mocked(lockSchedule).mockReturnValue(
    new Promise((_, r) => {
      reject = r;
    })
  );
  vi.mocked(getSchedule).mockResolvedValue({
    ...makeScheduleDays([{}]),
    status: 2,
    votingRoundId: oldRound,
  });
  const closing = useWeekStore.getState().closeVoting();
  useWeekStore.setState({
    status: 1,
    votingRoundId: newRound,
    schedule: [makeDay({ recipe: { id: 'new-pending' } as any, _isPending: true })],
  });
  reject(new Error('old close response lost'));
  await closing;
  expect(useWeekStore.getState().status).toBe(1);
  expect(useWeekStore.getState().votingRoundId).toBe(newRound);
  expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('new-pending');
  expect(at(useWeekStore.getState().schedule, 0)._isPending).toBe(true);
});

it.each(['init', 'sync', 'openVoting'] as const)(
  'accepts compatible bootstrap data when SSE establishes the same round during %s',
  async (action) => {
    const round = '00000000-0000-4000-8000-000000000002';
    let resolve!: (value: any) => void;
    vi.mocked(openVoting).mockResolvedValue(undefined);
    vi.mocked(getSchedule).mockReturnValue(
      new Promise((r) => {
        resolve = r;
      })
    );
    vi.mocked(getSmartDefaults).mockResolvedValue(null);
    const pending =
      action === 'init' ? useWeekStore.getState().init(0) : useWeekStore.getState()[action]();
    await vi.waitFor(() => expect(getSchedule).toHaveBeenCalled());
    const status = action === 'openVoting' ? 1 : 0;
    useWeekStore
      .getState()
      .applySnapshot({ ...makeScheduleDays([{}]), status, votingRoundId: round });
    resolve({
      ...makeScheduleDays([{ recipe: { id: 'saved', name: 'Saved supper' } as any }]),
      status,
      votingRoundId: round,
    });
    await pending;
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('saved');
  }
);

it('shows persisted promotions after session updates withdraw their pending suggestions', async () => {
  const round = '00000000-0000-4000-8000-000000000002';
  const saved = { id: 'saved', name: 'Saved supper', image: '' };
  useWeekStore.setState({
    status: 1,
    votingRoundId: round,
    schedule: [makeDay({ recipe: saved as any, _isPending: true })],
  });
  vi.mocked(assignRecipeToDay).mockImplementation(async () => {
    // The initiating connection is excluded from ordinary schedule echo, but receives session state.
    useWeekStore.getState().applySmartDefaultsUpdate({
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      preSelectedRecipes: [],
    } as any);
    return undefined;
  });
  vi.mocked(lockSchedule).mockResolvedValue(undefined);
  vi.mocked(getSchedule).mockResolvedValue({
    ...makeScheduleDays([{ recipe: saved as any }]),
    status: 2,
    votingRoundId: round,
  });
  await useWeekStore.getState().closeVoting();
  expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe(saved.id);
  expect(at(useWeekStore.getState().schedule, 0)._isPending).not.toBe(true);
});

describe('grocery freshness reread lifetime', () => {
  it.each(['week', 'reference', 'freshness', 'checks'] as const)(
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
      if (change === 'checks') usePlannerStore.setState({ groceryState: { pasta: true } });
      resolve({
        ...makeScheduleDays(),
        groceryItems: [{ displayName: 'stale' }],
        groceryRefresh: freshness,
        groceryState: { pasta: false },
      });
      await pending;
      expect(useWeekStore.getState().groceryItems).toEqual([]);
      if (change === 'checks')
        expect(usePlannerStore.getState().groceryState).toEqual({ pasta: true });
    }
  );
});

describe('captured assigned occurrence', () => {
  it('updates identity from a slot event without borrowing the prior same-recipe occurrence', () => {
    useWeekStore.setState({
      schedule: [
        {
          date: '2026-05-06',
          _uiId: 'wed',
          recipe: builders.scheduleRecipe(),
          occurrenceId: 'old',
        },
      ] as any,
    });
    useWeekStore.getState().applySlotUpdate({
      date: '2026-05-06',
      recipe: builders.scheduleRecipe(),
      status: 0,
      occurrenceId: 'recreated',
    });
    expect(at(useWeekStore.getState().schedule, 0).occurrenceId).toBe('recreated');
    useWeekStore.getState().applySlotUpdate({ date: '2026-05-06', recipe: null, status: 0 });
    expect(at(useWeekStore.getState().schedule, 0).occurrenceId).toBeNull();
  });
});

// ─── Unified weekStore: pinnedCurrentWeek, selectTodayState & monotonic revision ──

describe('weekStore — pinnedCurrentWeek & selectTodayState', () => {
  it('updates pinnedCurrentWeek and selectTodayState from week-0 snapshot without clobbering displayed weekOffset 1', () => {
    const nextWeekSchedule = [
      makeDay({
        date: '2025-01-13',
        day: 'Mon',
        recipe: { id: 'next-week-meal', name: 'Next Week', image: '' } as any,
        _uiId: 'next-0',
      }),
    ];
    useWeekStore.setState({
      calendar,
      weekOffset: 1,
      weekStartDate: '2025-01-13',
      schedule: nextWeekSchedule,
      status: 0,
      acceptedRevision: 2,
    });

    const todayRecipe = { id: 'tonight-meal', name: 'Tonight Tacos', image: '/img/tacos' } as any;
    const week0Snapshot = makeScheduleDays(
      [{ date: '2025-01-06', recipe: todayRecipe, status: 0, occurrenceId: 'occ-tonight' } as any],
      5
    );

    useWeekStore.getState().applySnapshot(week0Snapshot);

    const state = useWeekStore.getState();
    // Displayed week 1 remains completely untouched
    expect(state.weekOffset).toBe(1);
    expect(state.weekStartDate).toBe('2025-01-13');
    expect(state.schedule).toBe(nextWeekSchedule);
    expect(state.acceptedRevision).toBe(5);
    // pinnedCurrentWeek and selectTodayState reflect Tonight
    expect(state.pinnedCurrentWeek?.weekStartDate).toBe('2025-01-06');
    expect(state.pinnedCurrentWeek?.revision).toBe(5);
    const today = selectTodayState(state);
    expect(today.currentRecipe?.id).toBe('tonight-meal');
    expect(today.occurrenceId).toBe('occ-tonight');
    expect(today.status).toBe(0);
  });

  it('ignores _isPending voting suggestions in selectTodayState', () => {
    const candidate = { id: 'candidate-1', name: 'Voting Candidate', image: '' } as any;
    useWeekStore.setState({
      calendar,
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 1,
        locked: false,
        votingRoundId: 'round-1',
        revision: 3,
        days: [
          makeDay({
            date: '2025-01-06',
            recipe: candidate,
            status: 0,
            _isPending: true,
          }),
        ],
      },
    });
    const today = selectTodayState(useWeekStore.getState());
    expect(today.currentRecipe).toBeNull();
    expect(today.status).toBe(0);
  });
});

describe('weekStore — monotonic revision rejection & demo_reset', () => {
  it('rejects stale HTTP reads and SSE connected/week_updated/slot_updated payloads without wall-clock timers', async () => {
    const latestRecipe = { id: 'rev-12', name: 'Latest Meal', image: '' } as any;
    const staleRecipe = { id: 'rev-11', name: 'Stale Meal', image: '' } as any;
    useWeekStore.setState({
      calendar,
      acceptedRevision: 12,
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 12,
        days: [makeDay({ date: '2025-01-06', recipe: latestRecipe, status: 0 })],
      },
      schedule: [makeDay({ date: '2025-01-06', recipe: latestRecipe, status: 0 })],
    });

    // Even if > 20s passes on system clock / monotonic clock, rev 11 < 12 must be rejected
    vi.spyOn(calendarTime, 'elapsed').mockReturnValue(999_999);

    // 1. Stale SSE snapshot (week_updated / connected)
    useWeekStore
      .getState()
      .applySnapshot(makeScheduleDays([{ date: '2025-01-06', recipe: staleRecipe }], 11));
    expect(useWeekStore.getState().acceptedRevision).toBe(12);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('rev-12');
    expect(selectTodayState(useWeekStore.getState()).currentRecipe?.id).toBe('rev-12');

    // 2. Stale SSE slot_updated
    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      recipe: staleRecipe,
      status: 2,
      revision: 11,
    });
    expect(useWeekStore.getState().acceptedRevision).toBe(12);
    expect(selectTodayState(useWeekStore.getState()).currentRecipe?.id).toBe('rev-12');
    expect(selectTodayState(useWeekStore.getState()).status).toBe(0);

    // 3. Stale HTTP sync read
    vi.mocked(getSchedule).mockResolvedValueOnce(
      makeScheduleDays([{ date: '2025-01-06', recipe: staleRecipe }], 11)
    );
    await useWeekStore.getState().sync();
    expect(useWeekStore.getState().acceptedRevision).toBe(12);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('rev-12');

    // 4. Stale HTTP init read
    vi.mocked(getSchedule).mockResolvedValueOnce(
      makeScheduleDays([{ date: '2025-01-06', recipe: staleRecipe }], 11)
    );
    await useWeekStore.getState().init(0);
    expect(useWeekStore.getState().acceptedRevision).toBe(12);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('rev-12');

    // 5. Same or newer revision (>= 12) reconciles deterministically
    const rev12Updated = { id: 'rev-12-b', name: 'Equal Rev', image: '' } as any;
    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      recipe: rev12Updated,
      status: 0,
      revision: 12,
    });
    expect(selectTodayState(useWeekStore.getState()).currentRecipe?.id).toBe('rev-12-b');

    const rev13 = { id: 'rev-13', name: 'Newer Rev', image: '' } as any;
    useWeekStore
      .getState()
      .applySnapshot(makeScheduleDays([{ date: '2025-01-06', recipe: rev13 }], 13));
    expect(useWeekStore.getState().acceptedRevision).toBe(13);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('rev-13');
  });

  it('retains local optimistic overlay during sync() only while pendingMutations is non-empty', async () => {
    let finishAssign!: () => void;
    vi.mocked(assignRecipeToDay).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishAssign = () => resolve(undefined);
        })
    );
    const optimistic = { id: 'opt-1', name: 'Optimistic', image: '' };
    useWeekStore.setState({
      calendar,
      acceptedRevision: 4,
      schedule: [makeDay({ date: '2025-01-06', recipe: null })],
    });

    const assignPromise = useWeekStore.getState().assignRecipe(0, optimistic);
    expect(Object.keys(useWeekStore.getState().pendingMutations).length).toBeGreaterThan(0);

    // Concurrent sync() with revision 5 retains optimistic schedule while mutation is in flight
    vi.mocked(getSchedule).mockResolvedValueOnce(
      makeScheduleDays([{ date: '2025-01-06', recipe: null }], 5)
    );
    await useWeekStore.getState().sync();
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('opt-1');

    // Settle assignment + post-assign read
    const confirmed = { id: 'opt-1', name: 'Confirmed', image: '' } as any;
    vi.mocked(getSchedule).mockResolvedValueOnce(
      makeScheduleDays([{ date: '2025-01-06', recipe: confirmed }], 6)
    );
    finishAssign();
    await assignPromise;

    expect(Object.keys(useWeekStore.getState().pendingMutations)).toHaveLength(0);
    expect(useWeekStore.getState().acceptedRevision).toBe(6);
  });

  it('resets acceptedRevision baseline on demo_reset generation transition', () => {
    useWeekStore.setState({
      calendar,
      acceptedRevision: 42,
      demoGeneration: 'gen-1',
    });
    useWeekStore.getState().resetRevisionBaseline('gen-2');
    expect(useWeekStore.getState().acceptedRevision).toBe(0);
    expect(useWeekStore.getState().demoGeneration).toBe('gen-2');

    const postResetRecipe = { id: 'post-reset', name: 'Fresh Demo Meal', image: '' } as any;
    useWeekStore
      .getState()
      .applySnapshot(makeScheduleDays([{ date: '2025-01-06', recipe: postResetRecipe }], 1));
    expect(useWeekStore.getState().acceptedRevision).toBe(1);
    expect(at(useWeekStore.getState().schedule, 0).recipe?.id).toBe('post-reset');
  });
});

describe('weekStore — preserved todayStore invariants & deployment calendar', () => {
  const torontoSunday = {
    timeZone: 'America/Toronto',
    capturedAtUtc: '2026-10-12T01:30:00Z',
    today: '2026-10-11',
    currentWeekStartDate: '2026-10-05',
    referenceWeekStartDate: '2026-10-05',
    nextDayAtUtc: '2026-10-12T04:00:00Z',
  };
  const torontoMonday = {
    ...torontoSunday,
    capturedAtUtc: '2026-10-12T04:30:00Z',
    today: '2026-10-12',
    currentWeekStartDate: '2026-10-12',
    referenceWeekStartDate: '2026-10-12',
    nextDayAtUtc: '2026-10-13T04:00:00Z',
  };

  it('Invariant 1: sets skipCookedCelebration=true on remote SSE cooked status and false on local completion', async () => {
    const recipe = { id: 'recipe-1', name: 'Supper', image: '' } as any;
    useWeekStore.setState({
      calendar: torontoSunday,
      calendarAnchor: { receivedAtElapsed: calendarTime.elapsed(), expiresAfterMs: 60_000 },
      pinnedCurrentWeek: {
        weekStartDate: '2026-10-05',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [makeDay({ date: '2026-10-11', day: 'Sun', recipe, status: 0 })],
      },
      skipCookedCelebration: false,
    });

    useWeekStore.getState().applySlotUpdate({
      date: '2026-10-11',
      recipe,
      status: 2,
      revision: 2,
    });
    expect(selectTodayState(useWeekStore.getState()).status).toBe(2);
    expect(selectTodayState(useWeekStore.getState()).skipCookedCelebration).toBe(true);

    // Local confirmPreparation clears skipCookedCelebration
    useWeekStore.setState({
      pinnedCurrentWeek: {
        weekStartDate: '2026-10-05',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 3,
        days: [
          makeDay({
            date: '2026-10-11',
            day: 'Sun',
            recipe,
            occurrenceId: 'occ-1',
            status: 0,
          }),
        ],
      },
    });
    useWeekStore.getState().confirmPreparation({
      recipeId: recipe.id as any,
      supperDate: '2026-10-11' as any,
      occurrenceId: 'occ-1' as any,
      preparation: { preparedOn: '2026-10-11' as any },
    });
    expect(selectTodayState(useWeekStore.getState()).skipCookedCelebration).toBe(false);
  });

  it('Invariant 2: confirms preparation only for the matching current dated occurrence', () => {
    const recipe = { id: 'same-recipe', name: 'Pasta', image: '' } as any;
    useWeekStore.setState({
      calendar,
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [
          makeDay({
            date: calendar.today,
            recipe,
            occurrenceId: 'today-occurrence',
            status: 0,
            preparation: null,
          }),
        ],
      },
    });
    const outcome = {
      recipeId: recipe.id,
      supperDate: calendar.today,
      occurrenceId: 'future-occurrence',
      preparation: { preparedOn: calendar.today },
    } as any;

    useWeekStore.getState().confirmPreparation(outcome);
    expect(selectTodayState(useWeekStore.getState()).status).toBe(0);

    useWeekStore.getState().confirmPreparation({
      ...outcome,
      occurrenceId: 'today-occurrence',
      supperDate: '2026-05-08',
    });
    expect(selectTodayState(useWeekStore.getState()).status).toBe(0);

    useWeekStore.getState().confirmPreparation({
      ...outcome,
      occurrenceId: 'today-occurrence',
    });
    const today = selectTodayState(useWeekStore.getState());
    expect(today.status).toBe(2);
    expect(today.preparation).toEqual(outcome.preparation);
  });

  describe('Invariant 3: recipe-specific markCooked & ensureCalendar(true)', () => {
    const supper = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      name: 'Supper',
      image: '',
    };
    const lunchId = '550e8400-e29b-41d4-a716-446655440102';

    const seedSupper = (recipe: typeof supper | null) => {
      useWeekStore.setState({
        calendar,
        pinnedCurrentWeek: {
          weekStartDate: '2025-01-06',
          status: 0,
          locked: false,
          votingRoundId: null,
          revision: 1,
          days: [makeDay({ date: calendar.today, recipe, status: 0 })],
        },
      });
      vi.mocked(getSchedule).mockResolvedValue({
        ...makeScheduleDays([{ date: calendar.today, recipe, status: 0 }], 1),
        calendar,
      });
    };

    it('records lunch without marking the scheduled supper cooked', async () => {
      seedSupper(supper);
      const post = apiClient.api.schedule.day.byDate({} as any).validate.post;
      vi.mocked(post).mockClear();

      await useWeekStore.getState().markCooked(lunchId);

      expect(post).toHaveBeenCalledWith({ status: 2, recipeId: lunchId });
      expect(selectTodayState(useWeekStore.getState()).currentRecipe).toEqual(supper);
      expect(selectTodayState(useWeekStore.getState()).status).toBe(0);
    });

    it('marks the scheduled supper cooked when mealMarkedCooked=true and recipe matches', async () => {
      seedSupper(supper);
      vi.mocked(apiClient.api.schedule.day.byDate({} as any).validate.post).mockResolvedValueOnce({
        data: { mealMarkedCooked: true },
      });
      await useWeekStore.getState().markCooked(supper.id);
      expect(selectTodayState(useWeekStore.getState()).status).toBe(2);
      expect(selectTodayState(useWeekStore.getState()).skipCookedCelebration).toBe(false);
    });

    it('does not complete a stale local supper when server reports mealMarkedCooked=false', async () => {
      seedSupper(supper);
      vi.mocked(apiClient.api.schedule.day.byDate({} as any).validate.post).mockResolvedValueOnce({
        data: { mealMarkedCooked: false },
      });
      await useWeekStore.getState().markCooked(supper.id);
      expect(selectTodayState(useWeekStore.getState()).status).toBe(0);
    });

    it('keeps cooking retryable without posting when ensureCalendar(true) fails', async () => {
      seedSupper(supper);
      const validation = apiClient.api.schedule.day.byDate({} as any).validate.post;
      vi.mocked(validation).mockClear();
      vi.mocked(getSchedule).mockRejectedValueOnce(new Error('calendar offline'));

      await expect(useWeekStore.getState().markCooked(supper.id)).rejects.toThrow(
        "Could not confirm today's date. Try again."
      );
      expect(validation).not.toHaveBeenCalled();

      vi.mocked(getSchedule).mockResolvedValueOnce({
        ...makeScheduleDays([{ date: calendar.today, recipe: supper, status: 0 }], 1),
        calendar,
      });
      await useWeekStore.getState().markCooked(supper.id);
      expect(validation).toHaveBeenCalledExactlyOnceWith({ status: 2, recipeId: supper.id });
    });
  });

  it('Invariant 4: eagerly hydrates recipe details on assignTonightRecipe only while date & recipe still match', async () => {
    const recipe = { id: '550e8400-e29b-41d4-a716-446655440011', name: 'Pinned', image: '' };
    let finish!: (value: any) => void;
    vi.mocked(apiClient.api.recipes.byId(recipe.id as any).get).mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    useWeekStore.setState({
      calendar: { ...torontoSunday, today: '2026-10-11' },
      calendarAnchor: { receivedAtElapsed: calendarTime.elapsed(), expiresAfterMs: 60_000 },
      pinnedCurrentWeek: {
        weekStartDate: '2026-10-05',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [makeDay({ date: '2026-10-11', day: 'Sun', recipe: null })],
      },
    });

    useWeekStore.getState().assignTonightRecipe(recipe);
    await vi.waitFor(() =>
      expect(assignRecipeToDay).toHaveBeenLastCalledWith(0, 6, recipe, '2026-10-05')
    );

    // Midnight rollover before hydration resolves must ignore late hydration
    useWeekStore.setState({
      calendar: torontoMonday,
      calendarAnchor: { receivedAtElapsed: calendarTime.elapsed(), expiresAfterMs: 60_000 },
      pinnedCurrentWeek: {
        weekStartDate: '2026-10-12',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 2,
        days: [
          makeDay({ date: '2026-10-12', day: 'Mon', recipe: { ...recipe, name: 'Monday choice' } }),
        ],
      },
    });
    finish({ recipe: { ...recipe, description: 'Old Sunday hydration' } });
    await Promise.resolve();
    expect(selectTodayState(useWeekStore.getState()).currentRecipe?.description).not.toBe(
      'Old Sunday hydration'
    );
  });

  it('Invariant 5: retains pendingCalendarAction and retries on retryCalendarAction when expired calendar refresh fails', async () => {
    const recipe = { id: '550e8400-e29b-41d4-a716-446655440011', name: 'Retry Meal', image: '' };
    vi.spyOn(calendarTime, 'elapsed').mockReturnValue(1500);
    useWeekStore.setState({
      calendar,
      calendarAnchor: { receivedAtElapsed: 0, expiresAfterMs: 1000 },
    });
    vi.mocked(assignRecipeToDay).mockClear();
    vi.mocked(getSchedule).mockRejectedValueOnce(new Error('offline'));

    await useWeekStore.getState().assignTonightRecipe(recipe);

    await vi.waitFor(() =>
      expect(useWeekStore.getState().calendarError).toBe(
        "Could not confirm today's date. Try again."
      )
    );
    expect(assignRecipeToDay).not.toHaveBeenCalled();
    expect(useWeekStore.getState().pendingCalendarAction).toEqual({ kind: 'assign', recipe });

    vi.mocked(getSchedule).mockResolvedValue({
      ...makeScheduleDays([], 2),
      calendar,
    });
    await useWeekStore.getState().retryCalendarAction();
    await vi.waitFor(() =>
      expect(assignRecipeToDay).toHaveBeenCalledWith(0, 0, recipe, '2025-01-06')
    );
    expect(useWeekStore.getState().pendingCalendarAction).toBeNull();
    expect(useWeekStore.getState().calendarError).toBeNull();
  });

  it('Invariant 6: subscribeIngredientProjectionInvalidation fires on pinnedCurrentWeek Today transitions even while Planner displays week 1', () => {
    const invalidate = vi.fn();
    useWeekStore.setState({
      calendar,
      weekOffset: 1,
      weekStartDate: '2025-01-13',
      schedule: [makeDay({ date: '2025-01-13' })],
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [makeDay({ date: '2025-01-06', recipe: { id: 'r1', name: 'R1', image: '' } as any })],
      },
    });

    const unsub = subscribeIngredientProjectionInvalidation(
      { context: 'assigned', supperDate: '2025-01-06' as any, occurrenceId: 'occ-1' as any },
      invalidate
    );
    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      recipe: { id: 'r1', name: 'R1', image: '' },
      occurrenceId: 'occ-2',
      status: 0,
      revision: 2,
    });
    expect(invalidate).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('subscribeIngredientProjectionInvalidation fires when pinnedCurrentWeek hosting headcount changes while viewing week 1', () => {
    const invalidate = vi.fn();
    const lasagna = { id: 'r1', name: 'Lasagna', image: '' };
    useWeekStore.setState({
      calendar,
      weekOffset: 1,
      weekStartDate: '2025-01-13',
      schedule: [makeDay({ date: '2025-01-13' })],
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [
          makeDay({
            date: '2025-01-06',
            occurrenceId: 'occ-1',
            recipe: lasagna as any,
            plan: {
              kind: 'hosting',
              occasionId: 'host-1',
              title: 'Dinner Party',
              status: 'chosen',
              canShare: true,
              votedCount: 2,
              voterCount: 3,
              headcount: 3,
              dishes: [{ role: 'main', recipe: lasagna as any }],
            },
          }),
        ],
      },
    });

    const unsub = subscribeIngredientProjectionInvalidation(
      { context: 'assigned', supperDate: '2025-01-06' as any, occurrenceId: 'occ-1' as any },
      invalidate
    );
    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      recipe: lasagna,
      occurrenceId: 'occ-1',
      status: 0,
      revision: 2,
      plan: {
        kind: 'hosting',
        occasionId: 'host-1',
        title: 'Dinner Party',
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 4,
        headcount: 4,
        dishes: [{ role: 'main', recipe: lasagna as any }],
      },
    });
    expect(invalidate).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('reads Toronto Sunday even when device date is Monday and blocks late Sunday read after Monday', async () => {
    const browserToday = vi.spyOn(imageDate, 'getTodayString').mockReturnValue('2026-10-12');
    const sundayRecipe = {
      id: '550e8400-e29b-41d4-a716-446655440101',
      name: 'Sunday Chicken',
      image: '',
    };
    let resolveLate!: (val: any) => void;
    vi.mocked(getSchedule).mockReturnValueOnce(
      new Promise((done) => {
        resolveLate = done;
      })
    );
    useWeekStore.setState({ calendar: torontoSunday, acceptedRevision: 1 });
    const pendingSync = useWeekStore.getState().syncToday();

    // Newer Monday snapshot arrives while Sunday read is in flight
    useWeekStore.getState().applySnapshot({
      ...makeScheduleDays(
        [
          {
            date: '2026-10-12',
            day: 'Mon',
            recipe: { id: 'monday-new', name: 'Mon', image: '' } as any,
          },
        ],
        3
      ),
      weekStartDate: '2026-10-12',
      calendar: torontoMonday,
    });

    resolveLate({
      weekOffset: 0,
      weekStartDate: '2026-10-05',
      revision: 2,
      calendar: torontoSunday,
      days: [{ day: 'Sun', date: '2026-10-11', recipe: sundayRecipe, status: 0 }],
    });
    await pendingSync;

    expect(useWeekStore.getState().calendar?.today).toBe('2026-10-12');
    expect(selectTodayState(useWeekStore.getState()).currentRecipe?.id).toBe('monday-new');
    browserToday.mockRestore();
  });
});

describe('weekStore — fixed-date swap preview and commit', () => {
  const swapDay = (
    index: number,
    overrides: Partial<UILocalScheduleDay> = {}
  ): UILocalScheduleDay => {
    const dayNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return {
      date: `2025-01-${String(6 + index).padStart(2, '0')}`,
      day: dayNames[index % 7],
      recipe: {
        id: `recipe-${index}`,
        name: `Recipe ${index}`,
        image: `/img/recipe-${index}`,
      } as any,
      _uiId: `ui-id-${index}`,
      ...overrides,
    };
  };
  const sevenDays = () => Array.from({ length: 7 }, (_, i) => swapDay(i));

  beforeEach(() => {
    useWeekStore.setState({
      weekOffset: 0,
      weekStartDate: '2025-01-06',
      calendar,
      schedule: sevenDays(),
    });
  });

  it.each([
    [1, [2, 3, 4]],
    [6, [5, 4, 3, 2, 1, 0]],
  ] as const)('previews from source %s locally and commits one final request', (from, targets) => {
    const original = useWeekStore.getState().schedule;
    for (const to of targets) {
      useWeekStore.getState().reorderLocally(from, to, original);
      expect(moveRecipe).not.toHaveBeenCalled();
    }
    const to = targets[targets.length - 1]!;
    useWeekStore.getState().commitMove(from, to, original);
    expect(moveRecipe).toHaveBeenCalledExactlyOnceWith(0, `recipe-${from}`, to, from, '2025-01-06');
  });

  it('exchanges only the original source and current target while dates stay fixed', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 6 }),
        fc.array(fc.integer({ min: 0, max: 6 }), { minLength: 1, maxLength: 6 }),
        (from, targets) => {
          const original = sevenDays();
          useWeekStore.setState({ schedule: original });
          for (const to of targets) {
            useWeekStore.getState().reorderLocally(from, to, original);
            const preview = useWeekStore.getState().schedule;
            expect(preview).toHaveLength(7);
            expect(preview.map((d) => d.date)).toEqual(original.map((d) => d.date));
            expect(preview.map((d) => d.day)).toEqual(original.map((d) => d.day));
            for (let i = 0; i < 7; i++) {
              expect(preview[i]?.recipe).toBe(
                original[i === from ? to : i === to ? from : i]?.recipe
              );
            }
          }
        }
      ),
      { numRuns: 50 }
    );
    expect(moveRecipe).not.toHaveBeenCalled();
  });

  it('restores the captured original snapshot on rejection', async () => {
    vi.mocked(moveRecipe).mockRejectedValueOnce(new Error('Network error'));
    const original = useWeekStore.getState().schedule;
    useWeekStore.getState().reorderLocally(0, 3, original);
    useWeekStore.getState().commitMove(0, 3, original);
    await vi.waitFor(() => expect(useWeekStore.getState().schedule).toEqual(original));
    expect(moveRecipe).toHaveBeenCalledTimes(1);
  });

  it('swaps non-cooking label and pending metadata with meal content and commits repeated recipe source', () => {
    const original = sevenDays();
    original[0] = { ...original[0]!, _isPending: true, _voteCount: 3, _unanimousVote: true };
    original[1] = {
      ...original[1]!,
      recipe: undefined,
      status: 3,
      plan: { kind: 'notCooking', notCooking: { kind: 'custom', customLabel: 'Grandma' } },
    };
    useWeekStore.setState({ schedule: original });
    useWeekStore.getState().reorderLocally(0, 1, original);
    const preview = useWeekStore.getState().schedule;
    expect(preview[0]).toMatchObject({
      status: 3,
      plan: { kind: 'notCooking', notCooking: { kind: 'custom', customLabel: 'Grandma' } },
      date: original[0]!.date,
    });
    expect(preview[1]).toMatchObject({
      _isPending: true,
      _voteCount: 3,
      _unanimousVote: true,
      date: original[1]!.date,
    });
    expect(moveRecipe).not.toHaveBeenCalled();

    const repeated = sevenDays();
    repeated[2]!.recipe = repeated[0]!.recipe;
    useWeekStore.setState({ schedule: repeated });
    useWeekStore.getState().reorderLocally(2, 5, repeated);
    useWeekStore.getState().commitMove(2, 5, repeated);
    expect(moveRecipe).toHaveBeenCalledExactlyOnceWith(0, 'recipe-0', 5, 2, '2025-01-06');
  });
});

describe('weekStore — explicit SupperPlan state and optimistic overlays', () => {
  it('keeps plan from a schedule read (init and applySnapshot) and projects Today plan', async () => {
    const mondayRecipe = { id: 'r-mon', name: 'Monday Curry', image: '/curry.jpg' };
    const snapshot = {
      calendar,
      weekStartDate: '2025-01-06',
      votingRoundId: null,
      weekOffset: 0,
      groceryListVersion: '1',
      locked: false,
      status: 0,
      revision: 10,
      days: [
        {
          date: '2025-01-06',
          day: 'Mon',
          status: 0,
          occurrenceId: 'occ-mon',
          plan: { kind: 'meal', dishes: [{ role: 'main', recipe: mondayRecipe }] },
          recipe: mondayRecipe,
        },
        {
          date: '2025-01-07',
          day: 'Tue',
          status: 3,
          plan: {
            kind: 'notCooking',
            notCooking: { kind: 'custom', customLabel: 'Leftover night' },
          },
          recipe: null,
        },
        {
          date: '2025-01-08',
          day: 'Wed',
          status: 3,
          plan: { kind: 'mystery' },
          recipe: null,
        },
        {
          date: '2025-01-09',
          day: 'Thu',
          status: 0,
          plan: { kind: 'empty' },
          recipe: null,
        },
      ],
    } as any;

    vi.mocked(getSchedule).mockResolvedValueOnce(snapshot);
    await useWeekStore.getState().init(0);

    const state = useWeekStore.getState();
    expect(state.schedule[0]?.plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: mondayRecipe }],
    });
    expect(state.schedule[1]?.plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'custom', customLabel: 'Leftover night' },
    });
    expect(state.schedule[2]?.plan).toEqual({ kind: 'mystery' });
    expect(state.schedule[3]?.plan).toEqual({ kind: 'empty' });
    expect(selectTodayState(state).plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: mondayRecipe }],
    });

    const tuesdayRecipe = { id: 'r-tue', name: 'Tuesday Soup', image: '/soup.jpg' };
    useWeekStore.getState().applySnapshot({
      ...snapshot,
      revision: 11,
      days: [
        {
          date: '2025-01-06',
          day: 'Mon',
          status: 3,
          plan: { kind: 'mystery' },
        },
        {
          date: '2025-01-07',
          day: 'Tue',
          status: 0,
          plan: { kind: 'meal', dishes: [{ role: 'main', recipe: tuesdayRecipe }] },
        },
      ],
    } as any);

    const afterSnapshot = useWeekStore.getState();
    expect(afterSnapshot.schedule[0]?.plan).toEqual({ kind: 'mystery' });
    expect(afterSnapshot.schedule[1]?.plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: tuesdayRecipe }],
    });
    expect(selectTodayState(afterSnapshot).plan).toEqual({ kind: 'mystery' });
  });

  it('keeps plan from applySlotUpdate on both schedule and pinnedCurrentWeek', () => {
    useWeekStore.setState({
      schedule: [makeDay({ date: '2025-01-06', day: 'Mon' })],
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: [makeDay({ date: '2025-01-06', day: 'Mon' })],
      },
    });

    const updatedRecipe = { id: 'r-sse', name: 'SSE Pasta', image: '/pasta.jpg' };
    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      plan: { kind: 'meal', dishes: [{ role: 'main', recipe: updatedRecipe }] } as any,
      recipe: updatedRecipe,
      status: 0,
      occurrenceId: 'occ-sse',
      revision: 5,
    });

    const afterMeal = useWeekStore.getState();
    expect(afterMeal.schedule[0]?.plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: updatedRecipe }],
    });
    expect(selectTodayState(afterMeal).plan).toEqual({
      kind: 'meal',
      dishes: [{ role: 'main', recipe: updatedRecipe }],
    });

    useWeekStore.getState().applySlotUpdate({
      date: '2025-01-06',
      plan: {
        kind: 'notCooking',
        notCooking: { kind: 'eating_out', customLabel: 'Taco spot' },
      } as any,
      recipe: null,
      status: 3,
      revision: 6,
    });

    const afterNonCooking = useWeekStore.getState();
    expect(afterNonCooking.schedule[0]?.plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'eating_out', customLabel: 'Taco spot' },
    });
    expect(selectTodayState(afterNonCooking).plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'eating_out', customLabel: 'Taco spot' },
    });
  });

  it('sets plan to one-dish meal on optimistic recipe assignment, empty on remove, and notCooking on markOrderedIn', async () => {
    const initialSchedule = [makeDay({ date: '2025-01-06', day: 'Mon' })];
    useWeekStore.setState({
      schedule: initialSchedule,
      pinnedCurrentWeek: {
        weekStartDate: '2025-01-06',
        status: 0,
        locked: false,
        votingRoundId: null,
        revision: 1,
        days: initialSchedule,
      },
    });

    let resolveAssign!: () => void;
    vi.mocked(assignRecipeToDay).mockImplementationOnce(
      () =>
        new Promise<any>((resolve) => {
          resolveAssign = () => resolve(undefined);
        })
    );

    const assigned = { id: 'r-opt', name: 'Optimistic Ramen', image: '/ramen.jpg' };
    const assignPromise = useWeekStore.getState().assignRecipe(0, assigned);

    expect(useWeekStore.getState().schedule[0]?.plan).toEqual({
      kind: 'meal',
      dishes: [
        {
          role: 'main',
          recipe: { id: 'r-opt', name: 'Optimistic Ramen', image: '/ramen.jpg' },
        },
      ],
    });
    expect(selectTodayState(useWeekStore.getState()).plan).toEqual({
      kind: 'meal',
      dishes: [
        {
          role: 'main',
          recipe: { id: 'r-opt', name: 'Optimistic Ramen', image: '/ramen.jpg' },
        },
      ],
    });

    resolveAssign();
    await assignPromise;

    useWeekStore.getState().removeRecipe(0, '2025-01-06');
    expect(useWeekStore.getState().schedule[0]?.plan).toEqual({ kind: 'empty' });
    expect(selectTodayState(useWeekStore.getState()).plan).toEqual({ kind: 'empty' });

    useWeekStore.getState().markOrderedIn(calendar);
    expect(useWeekStore.getState().schedule[0]?.plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'order_in', customLabel: null },
    });
    expect(selectTodayState(useWeekStore.getState()).plan).toEqual({
      kind: 'notCooking',
      notCooking: { kind: 'order_in', customLabel: null },
    });
  });

  it('returns referentially stable plan and nonCooking from selectTodayState for useShallow subscribers', () => {
    const scenarios: Array<Partial<UILocalScheduleDay>> = [
      { date: '2025-01-06', day: 'Mon', status: 0 },
      {
        date: '2025-01-06',
        day: 'Mon',
        status: 0,
        recipe: { id: 'r1', name: 'Soup', image: '/soup.jpg' } as any,
        plan: {
          kind: 'meal',
          dishes: [{ role: 'main', recipe: { id: 'r1', name: 'Soup', image: '/soup.jpg' } }],
        },
      },
      {
        date: '2025-01-06',
        day: 'Mon',
        status: 3,
        plan: { kind: 'notCooking', notCooking: { kind: 'order_in', customLabel: 'Thai' } },
      },
      {
        date: '2025-01-06',
        day: 'Mon',
        status: 3,
        plan: { kind: 'mystery' },
      },
    ];

    for (const day of scenarios) {
      useWeekStore.setState({ schedule: [makeDay(day)], pinnedCurrentWeek: null });
      const first = selectTodayState(useWeekStore.getState());
      const second = selectTodayState(useWeekStore.getState());
      expect(Object.is(first.plan, second.plan)).toBe(true);
      expect(Object.is(first.currentRecipe, second.currentRecipe)).toBe(true);
    }
  });
});
