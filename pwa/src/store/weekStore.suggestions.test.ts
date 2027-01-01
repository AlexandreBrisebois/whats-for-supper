import { DateOnly } from '@microsoft/kiota-abstractions';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWeekStore } from './weekStore';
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
  openVoting,
} from '@/lib/api/planner';

import { at, makeDay, makeScheduleDays, resetWeekStoreTestState } from './weekStore.test-helpers';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  resetWeekStoreTestState();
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
    await expect(useWeekStore.getState().closeVoting()).rejects.toMatchObject({
      name: 'CloseVotingError',
      message: 'Failed to close voting',
      reconciled: true,
      savedCount: 1,
      totalCount: 2,
    });
    expect(lockSchedule).not.toHaveBeenCalled();
    expect(at(useWeekStore.getState().schedule, 0)._isPending).not.toBe(true);
    expect(at(useWeekStore.getState().schedule, 1).status).toBe(3);
  });

  it('reports unknown outcome when reconciliation re-read fails during closeVoting', async () => {
    useWeekStore.setState({
      status: 1,
      schedule: [
        makeDay({ recipe: { id: 'a', name: 'A' } as any, _isPending: true }),
        makeDay({ date: '2025-01-07', recipe: { id: 'b', name: 'B' } as any, _isPending: true }),
      ],
    });
    vi.mocked(assignRecipeToDay)
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('network error'));
    vi.mocked(getSchedule).mockRejectedValue(new Error('offline'));
    await expect(useWeekStore.getState().closeVoting()).rejects.toMatchObject({
      name: 'CloseVotingError',
      message: 'Failed to close voting',
      reconciled: false,
      savedCount: 0,
      totalCount: 2,
    });
    expect(lockSchedule).not.toHaveBeenCalled();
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

describe('in-progress week past-date guards', () => {
  const midWeekCalendar = {
    timeZone: 'UTC',
    today: '2025-01-08',
    capturedAtUtc: '2025-01-08T12:00:00Z',
    currentWeekStartDate: '2025-01-06',
    referenceWeekStartDate: '2025-01-06',
    nextDayAtUtc: '2025-01-09T00:00:00Z',
  };

  it('openVoting does not hydrate pending suggestions onto past dates', async () => {
    const round = '00000000-0000-4000-8000-000000000003';
    useWeekStore.setState({
      calendar: midWeekCalendar,
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      status: 0,
    });
    vi.mocked(openVoting).mockResolvedValue(undefined);
    vi.mocked(getSchedule).mockResolvedValue({
      ...makeScheduleDays([
        { date: '2025-01-06', day: 'Mon' },
        { date: '2025-01-07', day: 'Tue' },
        { date: '2025-01-08', day: 'Wed' },
        { date: '2025-01-09', day: 'Thu' },
      ]),
      calendar: midWeekCalendar,
      status: 1,
      votingRoundId: round,
    });
    vi.mocked(getSmartDefaults).mockResolvedValue({
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      preSelectedRecipes: [
        { dayIndex: 0, recipeId: 'past-recipe', name: 'Past Recipe' },
        { dayIndex: 2, recipeId: 'today-recipe', name: 'Today Recipe' },
      ],
    } as any);

    await useWeekStore.getState().openVoting();

    const days = useWeekStore.getState().schedule;
    expect(at(days, 0).recipe).toBeUndefined();
    expect(at(days, 0)._isPending).not.toBe(true);
    expect(at(days, 2).recipe?.id).toBe('today-recipe');
    expect(at(days, 2)._isPending).toBe(true);
  });

  it('applySmartDefaultsUpdate skips past dates and clears stale pending markers on past days', () => {
    useWeekStore.setState({
      calendar: midWeekCalendar,
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      status: 1,
      schedule: [
        makeDay({
          date: '2025-01-06',
          day: 'Mon',
          recipe: { id: 'stale-past', name: 'Stale Past', image: '' } as any,
          _isPending: true,
        }),
        makeDay({ date: '2025-01-07', day: 'Tue' }),
        makeDay({ date: '2025-01-08', day: 'Wed' }),
      ],
    });

    useWeekStore.getState().applySmartDefaultsUpdate({
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      preSelectedRecipes: [
        { dayIndex: 0, recipeId: 'past-recipe', name: 'Past Recipe' },
        { dayIndex: 2, recipeId: 'today-recipe', name: 'Today Recipe' },
      ],
    } as any);

    const days = useWeekStore.getState().schedule;
    expect(at(days, 0).recipe).toBeUndefined();
    expect(at(days, 0)._isPending).toBe(false);
    expect(at(days, 1).recipe).toBeUndefined();
    expect(at(days, 2).recipe?.id).toBe('today-recipe');
    expect(at(days, 2)._isPending).toBe(true);
  });

  it('closeVoting mid-week persists all winning recipes placed on today and future dates', async () => {
    const round = '00000000-0000-4000-8000-000000000004';
    const wed = { id: 'wed-recipe', name: 'Wed Recipe', image: '' };
    const thu = { id: 'thu-recipe', name: 'Thu Recipe', image: '' };
    useWeekStore.setState({
      calendar: midWeekCalendar,
      weekStartDate: '2025-01-06',
      weekOffset: 0,
      status: 1,
      votingRoundId: round,
      schedule: [
        makeDay({ date: '2025-01-06', day: 'Mon' }),
        makeDay({ date: '2025-01-07', day: 'Tue' }),
        makeDay({ date: '2025-01-08', day: 'Wed', recipe: wed as any, _isPending: true }),
        makeDay({ date: '2025-01-09', day: 'Thu', recipe: thu as any, _isPending: true }),
      ],
    });
    vi.mocked(lockSchedule).mockResolvedValue(undefined);
    vi.mocked(getSchedule).mockResolvedValue({
      ...makeScheduleDays([
        { date: '2025-01-06', day: 'Mon' },
        { date: '2025-01-07', day: 'Tue' },
        { date: '2025-01-08', day: 'Wed', recipe: wed as any },
        { date: '2025-01-09', day: 'Thu', recipe: thu as any },
      ]),
      calendar: midWeekCalendar,
      status: 2,
      votingRoundId: round,
    });

    await useWeekStore.getState().closeVoting();

    expect(assignRecipeToDay).toHaveBeenCalledTimes(2);
    expect(assignRecipeToDay).toHaveBeenNthCalledWith(1, 0, 2, wed, '2025-01-06', true);
    expect(assignRecipeToDay).toHaveBeenNthCalledWith(2, 0, 3, thu, '2025-01-06', true);
    expect(lockSchedule).toHaveBeenCalledWith(0, '2025-01-06', round);
    const days = useWeekStore.getState().schedule;
    expect(at(days, 2).recipe?.id).toBe(wed.id);
    expect(at(days, 3).recipe?.id).toBe(thu.id);
    expect(useWeekStore.getState().status).toBe(2);
  });
});
