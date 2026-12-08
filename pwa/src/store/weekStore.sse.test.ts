import { fixtureGroceryId } from '@/testing/grocery-fixtures';
import { DateOnly } from '@microsoft/kiota-abstractions';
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

import { getSchedule, getSmartDefaults, moveRecipe } from '@/lib/api/planner';

import {
  calendar,
  at,
  makeDay,
  makeScheduleDays,
  resetWeekStoreTestState,
} from './weekStore.test-helpers';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  resetWeekStoreTestState();
});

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
