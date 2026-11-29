import { act, render, renderHook, waitFor } from '@testing-library/react';
import { useLayoutEffect, useRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
  dispose: vi.fn(),
  assign: vi.fn(),
}));
vi.mock('@/lib/api/planner', () => ({ getSchedule: mocks.getSchedule }));
vi.mock('./slotAssignment', () => ({
  assignRecipeToEmptySlot: mocks.assign,
  disposeReplacementOriginal: mocks.dispose,
}));
vi.mock('./planningResult', () => ({ rememberPlanningResult: vi.fn() }));
vi.mock('@/locales', () => ({ t: (_key: string, fallback: string) => fallback }));
import { useReplacementRecovery } from './useReplacementRecovery';

const slot = {
  referenceWeekStartDate: '2026-05-04',
  weekOffset: 0,
  dayIndex: 2,
  date: '2026-05-06',
  recipe: null,
  status: 3,
  nonCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
} as never;
const recipe = { id: 'r1', name: 'Chicken Soup' } as never;
const occupied = { date: '2026-05-06', status: 3, nonCooking: { kind: 'custom' } };

function mount() {
  const onClosed = vi.fn();
  const onReview = vi.fn();
  const onChooseAnotherDay = vi.fn();
  const view = renderHook(() =>
    useReplacementRecovery({
      slot,
      recipe,
      onClosed,
      onSaved: vi.fn(),
      onReview,
      onChooseAnotherDay,
    })
  );
  return { ...view, onClosed, onReview, onChooseAnotherDay };
}

beforeEach(() => {
  Object.values(mocks).forEach((mock) => mock.mockReset());
  mocks.getSchedule.mockResolvedValue({ days: [occupied] });
});

describe('useReplacementRecovery close', () => {
  it('closes immediately with dismiss reason when the plan conflicted before any change committed', async () => {
    mocks.dispose.mockRejectedValue({ responseStatusCode: 409 });
    const { result, onClosed } = mount();
    await act(async () => {
      await result.current.act('drop');
    });
    expect(result.current.feedback?.phase).toBe('conflict');
    act(() => result.current.close());
    expect(result.current.confirmAbandon).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(false, 'dismiss');
  });

  it('routes Review plan straight to review with review departure reason when nothing committed', async () => {
    mocks.dispose.mockRejectedValue({ responseStatusCode: 409 });
    const { result, onClosed, onReview } = mount();
    await act(async () => {
      await result.current.act('drop');
    });
    act(() => result.current.review());
    expect(result.current.confirmAbandon).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(false, 'review');
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('routes Choose another day straight to onChooseAnotherDay with chooseDay departure reason when nothing committed', async () => {
    mocks.dispose.mockRejectedValue({ responseStatusCode: 409 });
    const { result, onClosed, onChooseAnotherDay } = mount();
    await act(async () => {
      await result.current.act('drop');
    });
    act(() => result.current.chooseAnotherDay());
    expect(result.current.confirmAbandon).toBe(false);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(false, 'chooseDay');
    expect(onChooseAnotherDay).toHaveBeenCalledTimes(1);
  });

  it('still confirms abandonment once the original was removed and passes departure reason on abandon', async () => {
    mocks.dispose.mockResolvedValue({
      action: 'drop',
      recipeName: 'Birthday',
      sourceDate: '2026-05-06',
    });
    mocks.assign.mockRejectedValue(new Error('offline'));
    mocks.getSchedule.mockRejectedValue(new Error('offline'));
    const { result, onClosed, onReview } = mount();
    await act(async () => {
      await result.current.act('drop');
    });
    await waitFor(() => expect(result.current.feedback?.phase).toBe('unknown'));
    act(() => result.current.review());
    expect(result.current.confirmAbandon).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();

    act(() => result.current.abandon());
    expect(onClosed).toHaveBeenCalledWith(false, 'review');
    expect(onReview).toHaveBeenCalledTimes(1);
  });

  it('still confirms abandonment when the original removal could not be confirmed', async () => {
    mocks.dispose.mockRejectedValue(new Error('offline'));
    mocks.getSchedule.mockRejectedValue(new Error('offline'));
    const { result, onClosed } = mount();
    await act(async () => {
      await result.current.act('drop');
    });
    expect(result.current.feedback?.phase).toBe('disposition_unknown');
    act(() => result.current.close());
    expect(result.current.confirmAbandon).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
  });
});

describe('useReplacementRecovery slot transition', () => {
  it('retains a session started before passive effects flush on initial slot mount', async () => {
    let resolveDispose!: (value: {
      action: 'next_week';
      recipeName: string;
      sourceDate: string;
      destinationDate: string;
    }) => void;
    mocks.dispose.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDispose = resolve;
        })
    );
    mocks.assign.mockRejectedValueOnce({ responseStatusCode: 400 });
    mocks.getSchedule.mockResolvedValue({
      days: [{ date: '2026-05-06', status: 0, recipe: null, nonCooking: null }],
    });

    const slotA = {
      referenceWeekStartDate: '2026-05-04',
      weekOffset: 0,
      dayIndex: 2,
      date: '2026-05-06',
      recipe: { id: 'original', name: 'Lasagna' },
      status: 0,
    } as never;

    let latestFeedback: ReturnType<typeof useReplacementRecovery>['feedback'] = null;

    function Harness({ activeSlot }: { activeSlot?: typeof slotA }) {
      const startedForRef = useRef<typeof slotA | undefined>(undefined);
      const recovery = useReplacementRecovery({
        slot: activeSlot,
        recipe,
        onClosed: vi.fn(),
        onSaved: vi.fn(),
        onReview: vi.fn(),
      });
      latestFeedback = recovery.feedback;

      useLayoutEffect(() => {
        if (activeSlot && startedForRef.current !== activeSlot) {
          startedForRef.current = activeSlot;
          void recovery.act('next_week');
        }
      });

      return null;
    }

    const view = render(<Harness activeSlot={undefined} />);

    await act(async () => {
      view.rerender(<Harness activeSlot={slotA} />);
    });

    expect(mocks.dispose).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveDispose({
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: '2026-05-06',
        destinationDate: '2026-05-18',
      });
    });

    await waitFor(() => expect(mocks.assign).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(latestFeedback?.phase).toBe('retry'));
  });

  it('clears an in-flight session when transitioning to a different slot', async () => {
    let resolveDispose!: (value: {
      action: 'next_week';
      recipeName: string;
      sourceDate: string;
      destinationDate: string;
    }) => void;
    mocks.dispose.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveDispose = resolve;
        })
    );

    const slotA = {
      referenceWeekStartDate: '2026-05-04',
      weekOffset: 0,
      dayIndex: 2,
      date: '2026-05-06',
      recipe: { id: 'original-a', name: 'Lasagna' },
      status: 0,
    } as never;

    const slotB = {
      referenceWeekStartDate: '2026-05-04',
      weekOffset: 0,
      dayIndex: 3,
      date: '2026-05-07',
      recipe: { id: 'original-b', name: 'Tacos' },
      status: 0,
    } as never;

    let latestRecovery!: ReturnType<typeof useReplacementRecovery>;

    function Harness({ activeSlot }: { activeSlot?: typeof slotA }) {
      latestRecovery = useReplacementRecovery({
        slot: activeSlot,
        recipe,
        onClosed: vi.fn(),
        onSaved: vi.fn(),
        onReview: vi.fn(),
      });
      return null;
    }

    const view = render(<Harness activeSlot={slotA} />);

    await act(async () => {
      void latestRecovery.act('next_week');
    });

    expect(mocks.dispose).toHaveBeenCalledTimes(1);

    await act(async () => {
      view.rerender(<Harness activeSlot={slotB} />);
    });

    await act(async () => {
      resolveDispose({
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: '2026-05-06',
        destinationDate: '2026-05-18',
      });
    });

    expect(mocks.assign).not.toHaveBeenCalled();
    expect(latestRecovery.feedback).toBeNull();
  });
});
