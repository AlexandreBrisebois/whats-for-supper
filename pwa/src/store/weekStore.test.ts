import fc from 'fast-check';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWeekStore, selectTodayState } from './weekStore';
import type { UILocalScheduleDay } from './weekStore';
import { useDiscoveryStore } from './discoveryStore';
vi.mock('@/lib/api/discovery', () => ({
  getVotingSession: vi.fn().mockRejectedValue(new Error('unavailable')),
}));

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
} from '@/lib/api/planner';

import {
  calendar,
  at,
  makeDay,
  makeScheduleDays,
  resetWeekStoreTestState,
} from './weekStore.test-helpers';
import { mealPlan } from '@/lib/planner/supperPlan';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  resetWeekStoreTestState();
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
      plan: mealPlan({
        id: `recipe-${index}`,
        name: `Recipe ${index}`,
        image: `/img/recipe-${index}`,
      }),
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
    repeated[2]!.plan = repeated[0]!.plan;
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
