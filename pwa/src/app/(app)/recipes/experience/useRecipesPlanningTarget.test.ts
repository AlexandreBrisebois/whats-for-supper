import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarUnavailableError } from '@/lib/deployment-calendar';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import { useRecipesPlanningTarget } from './useRecipesPlanningTarget';

const mocks = vi.hoisted(() => ({
  urlContext: {
    addToDay: null as string | null,
    weekOffset: null as string | null,
    addDishIntent: false,
    hostingOccasion: null as string | null,
    isHostingAddDish: false,
    hostingReturnTo: null as string | null,
    hostingOverview: null,
    setHostingOverview: vi.fn(),
    hostingLoadState: 'idle' as const,
    setHostingLoadState: vi.fn(),
    retryHostingOverview: vi.fn(),
    hasPlanningTarget: false,
    entryContext: {
      addToDay: null,
      weekOffset: null,
      addDishIntent: false,
      hostingOccasion: null,
      hostingReturnTo: null,
      sourceGroceryReturn: null,
      sourcePlanningEntry: null,
    },
    entryContextKey: 'default-entry',
    planningCalendar: null as {
      today: string;
      referenceWeekStartDate: string;
      timeZone: string;
      capturedAtUtc: string;
    } | null,
    setPlanningCalendar: vi.fn(),
    planningCalendarError: false,
    retryPlanningCalendar: vi.fn(),
    targetDay: 0,
    targetWeek: 0,
    suppliedReference: undefined as string | undefined,
    validTarget: true,
    urlPlanningDayLabel: 'Monday',
    openRecipeId: null as string | null,
    sourceGroceryReturn: null as string | null,
    grocerySourceEntry: null as string | null,
    sourcePlanningEntry: null as string | null,
    setSourcePlanningEntry: vi.fn(),
    detailRecipeId: 'recipe-1' as string | null,
    setDetailRecipeId: vi.fn(),
    originalSourceReview: false,
    handleCardTap: vi.fn(),
    handleStackCardTap: vi.fn(),
    restoreDetailReturnFocus: vi.fn(),
  },
  loadCalendarSnapshot: vi.fn(),
  calendarAnchorIsFresh: vi.fn(),
  calendarTimeElapsed: vi.fn(),
  findFirstOpenPlannerSlot: vi.fn(),
  getPlannerSlot: vi.fn(),
  subscribeIngredientProjectionInvalidation: vi.fn(),
  invalidationCallback: null as (() => void) | null,
}));

vi.mock('./useRecipesUrlPlanningContext', () => ({
  useRecipesUrlPlanningContext: () => mocks.urlContext,
}));

vi.mock('@/lib/deployment-calendar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/deployment-calendar')>();
  return {
    ...actual,
    loadCalendarSnapshot: (...args: unknown[]) => mocks.loadCalendarSnapshot(...args),
    calendarAnchorIsFresh: (...args: unknown[]) => mocks.calendarAnchorIsFresh(...args),
    calendarTime: {
      elapsed: () => mocks.calendarTimeElapsed(),
    },
  };
});

vi.mock('@/lib/planner/slotAssignment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/planner/slotAssignment')>();
  return {
    ...actual,
    findFirstOpenPlannerSlot: (...args: unknown[]) => mocks.findFirstOpenPlannerSlot(...args),
    getPlannerSlot: (...args: unknown[]) => mocks.getPlannerSlot(...args),
  };
});

vi.mock('@/lib/ingredient-projection-invalidation', () => ({
  subscribeIngredientProjectionInvalidation: (filter: unknown, callback: () => void) => {
    mocks.invalidationCallback = callback;
    mocks.subscribeIngredientProjectionInvalidation(filter, callback);
    return () => {
      mocks.invalidationCallback = null;
    };
  },
}));

function makeSlot(overrides: Partial<PlannerSlot> = {}): PlannerSlot {
  return {
    weekOffset: 0,
    dayIndex: 1,
    referenceWeekStartDate: '2026-12-07',
    date: '2026-12-08',
    status: 0,
    recipeId: null,
    dishes: [],
    ...overrides,
  } as PlannerSlot;
}

function makeSnapshot(
  overrides: {
    today?: string;
    capturedAtUtc?: string;
    timeZone?: string;
    referenceWeekStartDate?: string;
    expiresAfterMs?: number;
    receivedAtElapsed?: number;
  } = {}
) {
  return {
    calendar: {
      today: overrides.today ?? '2026-12-08',
      referenceWeekStartDate: overrides.referenceWeekStartDate ?? '2026-12-07',
      timeZone: overrides.timeZone ?? 'America/Toronto',
      capturedAtUtc: overrides.capturedAtUtc ?? '2026-12-08T12:00:00Z',
    },
    anchor: {
      expiresAfterMs: overrides.expiresAfterMs ?? 60_000,
      receivedAtElapsed: overrides.receivedAtElapsed ?? 1_000,
    },
  };
}

describe('useRecipesPlanningTarget', () => {
  const searchParams = new URLSearchParams();

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.invalidationCallback = null;
    mocks.urlContext.detailRecipeId = 'recipe-1';
    mocks.urlContext.originalSourceReview = false;
    mocks.urlContext.isHostingAddDish = false;
    mocks.urlContext.hasPlanningTarget = false;
    mocks.urlContext.validTarget = true;
    mocks.urlContext.targetWeek = 0;
    mocks.urlContext.targetDay = 2;
    mocks.urlContext.suppliedReference = undefined;
    mocks.urlContext.entryContextKey = 'default-entry';
    mocks.calendarAnchorIsFresh.mockReturnValue(true);
    mocks.calendarTimeElapsed.mockReturnValue(1_500);
    mocks.loadCalendarSnapshot.mockResolvedValue(makeSnapshot());
    mocks.findFirstOpenPlannerSlot.mockResolvedValue({
      weekOffset: 0,
      dayIndex: 1,
      referenceWeekStartDate: '2026-12-07',
    });
    mocks.getPlannerSlot.mockResolvedValue(makeSlot());
  });

  it('resolves an automatic target slot and subscribes to projection invalidation', async () => {
    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.visibleTarget).toBeDefined();
    });

    expect(mocks.findFirstOpenPlannerSlot).toHaveBeenCalledWith(0, 0, 520, '2026-12-07');
    expect(mocks.getPlannerSlot).toHaveBeenCalledWith(0, 1, '2026-12-07');
    expect(result.current.automaticTarget).toBe(true);
    expect(result.current.targetReadError).toBeUndefined();
    expect(mocks.subscribeIngredientProjectionInvalidation).toHaveBeenCalledWith(
      undefined,
      expect.any(Function)
    );
  });

  it('resolves an explicit planning target slot when hasPlanningTarget and validTarget are true', async () => {
    mocks.urlContext.hasPlanningTarget = true;
    mocks.urlContext.validTarget = true;
    mocks.urlContext.targetWeek = 1;
    mocks.urlContext.targetDay = 3;
    mocks.urlContext.suppliedReference = '2026-12-14';
    mocks.getPlannerSlot.mockResolvedValue(
      makeSlot({ weekOffset: 1, dayIndex: 3, date: '2026-12-17' })
    );

    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.visibleTarget?.date).toBe('2026-12-17');
    });

    expect(mocks.findFirstOpenPlannerSlot).not.toHaveBeenCalled();
    expect(mocks.getPlannerSlot).toHaveBeenCalledWith(1, 3, '2026-12-14');
    expect(result.current.automaticTarget).toBe(false);
    expect(mocks.subscribeIngredientProjectionInvalidation).toHaveBeenCalledWith(
      { context: 'proposed', supperDate: '2026-12-17' },
      expect.any(Function)
    );
  });

  it('sets targetReadError when hasPlanningTarget is true and validTarget is false', async () => {
    mocks.urlContext.hasPlanningTarget = true;
    mocks.urlContext.validTarget = false;

    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.targetReadError).toContain('Invalid planning day');
    });

    expect(mocks.getPlannerSlot).not.toHaveBeenCalled();
  });

  it('resolves chosenDetailTarget when set for the current entryContextKey', async () => {
    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.visibleTarget).toBeDefined();
    });

    const chosenSlot = makeSlot({ weekOffset: 2, dayIndex: 4, date: '2026-12-25' });
    mocks.getPlannerSlot.mockResolvedValueOnce(chosenSlot);

    act(() => {
      result.current.setChosenDetailTarget({
        entry: 'default-entry',
        slot: chosenSlot,
      });
    });

    await waitFor(() => {
      expect(result.current.chosenTarget).toEqual(chosenSlot);
      expect(result.current.visibleTarget?.date).toBe('2026-12-25');
    });

    expect(mocks.getPlannerSlot).toHaveBeenLastCalledWith(2, 4, '2026-12-07');
  });

  it('sets targetReadError when no open slot is found or getPlannerSlot returns null', async () => {
    mocks.findFirstOpenPlannerSlot.mockResolvedValueOnce(null);

    const { result, rerender } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.targetReadError).toContain('No open supper found');
    });

    mocks.findFirstOpenPlannerSlot.mockResolvedValueOnce({
      weekOffset: 0,
      dayIndex: 1,
      referenceWeekStartDate: '2026-12-07',
    });
    mocks.getPlannerSlot.mockResolvedValueOnce(null);

    act(() => {
      result.current.refreshDetailTarget();
    });
    rerender();

    await waitFor(() => {
      expect(result.current.targetReadError).toContain('Could not confirm this meal');
    });
  });

  it('enforces calendar freshness and monotonic date checks in readAutomaticCalendar', async () => {
    const firstSnapshot = makeSnapshot({
      today: '2026-12-08',
      capturedAtUtc: '2026-12-08T12:05:00Z',
    });
    mocks.loadCalendarSnapshot.mockResolvedValueOnce(firstSnapshot);

    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));
    await waitFor(() => {
      expect(result.current.visibleTarget).toBeDefined();
    });

    const olderCapture = makeSnapshot({
      today: '2026-12-08',
      capturedAtUtc: '2026-12-08T12:00:00Z',
      receivedAtElapsed: 500,
    });
    mocks.loadCalendarSnapshot.mockResolvedValueOnce(olderCapture);
    const reused = await result.current.readAutomaticCalendar();
    expect(reused.anchor).toEqual(firstSnapshot.anchor);

    mocks.loadCalendarSnapshot.mockResolvedValueOnce(makeSnapshot({ today: '2026-12-07' }));
    await expect(result.current.readAutomaticCalendar()).rejects.toBeInstanceOf(
      CalendarUnavailableError
    );

    mocks.calendarAnchorIsFresh.mockReturnValueOnce(true).mockReturnValueOnce(false);
    mocks.loadCalendarSnapshot.mockResolvedValueOnce(makeSnapshot({ today: '2026-12-09' }));
    await expect(result.current.readAutomaticCalendar()).rejects.toBeInstanceOf(
      CalendarUnavailableError
    );
  });

  it('derives confirmedPlannedTarget and targetReview flags from visibleTarget', async () => {
    mocks.getPlannerSlot.mockResolvedValueOnce(
      makeSlot({
        status: 1,
        plan: {
          kind: 'meal',
          dishes: [{ role: 'main', recipe: { id: 'recipe-1', name: 'Pasta' } }],
        },
      } as unknown as Partial<PlannerSlot>)
    );

    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.confirmedPlannedTarget).toBe(true);
    });
    expect(result.current.targetReview).toBe(false);

    mocks.getPlannerSlot.mockResolvedValueOnce(makeSlot({ status: 4 }));
    act(() => {
      result.current.refreshDetailTarget();
    });

    await waitFor(() => {
      expect(result.current.targetVoting).toBe(true);
      expect(result.current.targetReview).toBe(true);
    });
  });

  it('skips target read when detailRecipeId is null or isHostingAddDish is true', async () => {
    mocks.urlContext.detailRecipeId = null;
    renderHook(() => useRecipesPlanningTarget(searchParams));
    await Promise.resolve();
    expect(mocks.loadCalendarSnapshot).not.toHaveBeenCalled();

    mocks.urlContext.detailRecipeId = 'recipe-1';
    mocks.urlContext.isHostingAddDish = true;
    renderHook(() => useRecipesPlanningTarget(searchParams));
    await Promise.resolve();
    expect(mocks.loadCalendarSnapshot).not.toHaveBeenCalled();
  });

  it('ignores background projection invalidation while a target submission is in flight and resumes afterward', async () => {
    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.visibleTarget).toBeDefined();
      expect(mocks.invalidationCallback).toBeTypeOf('function');
    });

    const initialGeneration = result.current.getTargetReadGeneration();
    const initialReads = mocks.getPlannerSlot.mock.calls.length;

    act(() => {
      result.current.beginTargetSubmission();
      mocks.invalidationCallback?.();
    });

    expect(result.current.getTargetReadGeneration()).toBe(initialGeneration);
    expect(mocks.getPlannerSlot.mock.calls.length).toBe(initialReads);

    act(() => {
      result.current.endTargetSubmission();
      mocks.invalidationCallback?.();
    });

    expect(result.current.getTargetReadGeneration()).toBeGreaterThan(initialGeneration);
    await waitFor(() => {
      expect(mocks.getPlannerSlot.mock.calls.length).toBeGreaterThan(initialReads);
    });
  });

  it('does not bump targetReadGeneration when a queued refresh effect runs after submission begins', async () => {
    const { result } = renderHook(() => useRecipesPlanningTarget(searchParams));

    await waitFor(() => {
      expect(result.current.visibleTarget).toBeDefined();
      expect(mocks.invalidationCallback).toBeTypeOf('function');
    });

    const initialReads = mocks.getPlannerSlot.mock.calls.length;
    let capturedGeneration = 0;

    act(() => {
      mocks.invalidationCallback?.();
      capturedGeneration = result.current.getTargetReadGeneration();
      result.current.beginTargetSubmission();
    });

    expect(result.current.getTargetReadGeneration()).toBe(capturedGeneration);
    expect(mocks.getPlannerSlot.mock.calls.length).toBe(initialReads);

    act(() => {
      result.current.endTargetSubmission();
    });
  });
});
