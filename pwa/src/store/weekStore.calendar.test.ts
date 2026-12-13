import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { useWeekStore, selectTodayState } from './weekStore';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';
import { calendarTime } from '@/lib/deployment-calendar';
import * as imageDate from '@/lib/imageUtils';
vi.mock('@/lib/api/discovery', () => ({
  getVotingSession: vi.fn().mockRejectedValue(new Error('unavailable')),
}));
import { builders } from '@/testing/builders';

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

import { assignRecipeToDay, getSchedule } from '@/lib/api/planner';
import { apiClient } from '@/lib/api/api-client';

import {
  calendar,
  at,
  makeDay,
  makeScheduleDays,
  resetWeekStoreTestState,
} from './weekStore.test-helpers';
import { mealPlan, emptyPlan } from '@/lib/planner/supperPlan';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

beforeEach(() => {
  resetWeekStoreTestState();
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
      days: [
        {
          day: 'Mon',
          date: '2026-10-05',
          recipe: mockRecipeForCalendar(),
          plan: mealPlan(mockRecipeForCalendar()),
        },
      ],
    } as any);
    expect(at(useWeekStore.getState().schedule, 0).date).toBe('2026-10-12');
  });

  it('maps October 12 from another reference before checking numeric offsets', () => {
    useWeekStore.getState().applySnapshot({
      weekOffset: 1,
      weekStartDate: '2026-10-12',
      days: [
        {
          day: 'Mon',
          date: '2026-10-12',
          recipe: mockRecipeForCalendar(),
          plan: mealPlan(mockRecipeForCalendar()),
        },
      ],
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
        days: [
          {
            day: 'Mon',
            date: '2026-10-05',
            recipe: mockRecipeForCalendar(),
            plan: mealPlan(mockRecipeForCalendar()),
          },
        ],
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
      plan: mealPlan(builders.scheduleRecipe()),
      status: 0,
      occurrenceId: 'recreated',
    });
    expect(at(useWeekStore.getState().schedule, 0).occurrenceId).toBe('recreated');
    useWeekStore.getState().applySlotUpdate({ date: '2026-05-06', plan: emptyPlan(), status: 0 });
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
      plan: mealPlan(staleRecipe),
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
      plan: mealPlan(rev12Updated),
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
      plan: mealPlan(recipe),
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
      plan: mealPlan({ id: 'r1', name: 'R1', image: '' }),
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
