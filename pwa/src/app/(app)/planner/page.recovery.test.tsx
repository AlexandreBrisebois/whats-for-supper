import {
  mocks,
  PlannerPage,
  ensureCalendar,
  makeSchedule,
  makeAssignedSchedule,
  renderPlanner,
  setCalendar,
} from './page.test-helpers';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useWeekStore } from '@/store/weekStore';
import { emptyPlan, mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';
import { calendarTime } from '@/lib/deployment-calendar';

describe('Planner keyboard movement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
  });

  it('moves an eligible meal one slot through the existing optimistic commit path', () => {
    renderPlanner(0);
    const handle = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    const snapshot = mocks.getWeekState().schedule;

    fireEvent.keyDown(handle, { key: 'ArrowDown' });

    expect(mocks.reorderLocally).toHaveBeenCalledWith(0, 1, snapshot);
    expect(mocks.commitMove).toHaveBeenCalledWith(0, 1, snapshot);
  });

  it('does not let delayed move focus override a newer focus choice', () => {
    let finishFrame!: FrameRequestCallback;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      finishFrame = callback;
      return 1;
    });
    const rendered = renderPlanner(0);
    const source = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    source.focus();
    fireEvent.keyDown(source, { key: 'ArrowDown' });
    // The destination becomes occupied after the optimistic render.
    const state = mocks.getWeekState();
    mocks.setWeekState({ ...state, schedule: makeAssignedSchedule('2026-05-17', 1) });
    rendered.rerender(<PlannerPage />);
    const view = screen.getByTestId('next-week');
    view.focus();
    act(() => finishFrame(16));
    expect(view).toHaveFocus();
  });

  it('follows the moved recipe when its source handle disappears and focus is otherwise unclaimed', () => {
    let finishFrame!: FrameRequestCallback;
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
      finishFrame = callback;
      return 1;
    });
    const view = renderPlanner(0);
    const source = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');
    source.focus();
    fireEvent.keyDown(source, { key: 'ArrowDown' });
    const state = mocks.getWeekState();
    mocks.setWeekState({ ...state, schedule: makeAssignedSchedule('2026-05-17', 1) });
    view.rerender(<PlannerPage />);
    expect(source).not.toBeInTheDocument();
    act(() => finishFrame(16));
    expect(
      within(screen.getByTestId('day-card-1')).getByTestId('planner-drag-handle')
    ).toHaveFocus();
  });

  it('does not submit a keyboard move beyond the week boundary', () => {
    renderPlanner(0);
    const handle = within(screen.getByTestId('day-card-0')).getByTestId('planner-drag-handle');

    fireEvent.keyDown(handle, { key: 'ArrowUp' });

    expect(mocks.reorderLocally).not.toHaveBeenCalled();
    expect(mocks.commitMove).not.toHaveBeenCalled();
  });
});

describe('PlannerPage quick replacement recovery', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.guardedAssign.mockReset().mockResolvedValue(undefined);
    mocks.assignRecipe.mockReset().mockResolvedValue(undefined);
    mocks.getSchedule.mockReset().mockResolvedValue({
      days: makeSchedule('2026-05-17').map((day) => ({
        ...day,
        plan: emptyPlan(),
      })),
    });
    mocks.resolveOccupiedSlot.mockResolvedValue(undefined);
  });

  it('captures future-week recovery and awaits defer before assigning the exact source slot', async () => {
    mocks.setSearchParams('weekOffset=1');
    let completeDefer!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          completeDefer = resolve;
        })
    );
    renderPlanner(0, '2026-10-25', 1);
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));
    await waitFor(() =>
      expect(mocks.resolveOccupiedSlot).toHaveBeenCalledWith(
        expect.objectContaining({
          weekOffset: 1,
          referenceWeekStartDate: '2026-10-12',
          date: '2026-10-19',
          dayIndex: 0,
        }),
        'next_week'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    await act(async () => completeDefer());
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(1, 0, expect.anything(), '2026-10-12', true)
    );
    mocks.setSearchParams('');
  });

  it('blocks blind assignment replay after a lost reply until authoritative checking', async () => {
    mocks.guardedAssign.mockRejectedValueOnce(new Error('Reply lost'));
    mocks.getSchedule.mockRejectedValue(new Error('Read unavailable'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByTestId('mock-recovery-tomorrow'));
    await act(async () => {});
    expect(mocks.guardedAssign).toHaveBeenCalledTimes(1);
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('guards replacement assignment against a competing fill', async () => {
    mocks.guardedAssign.mockResolvedValue(undefined);
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(0, 0, expect.anything(), '2026-05-11', true)
    );
  });

  it('opens Quick Find from the pivot in the same interaction, without waiting on a timer', () => {
    vi.useFakeTimers();
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));

    expect(screen.queryByTestId('mock-planning-pivot-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-quick-find-select')).toBeInTheDocument();
  });

  it('returns focus to the page, not a day card, when Quick Find is dismissed', () => {
    vi.useFakeTimers();
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    const close = screen.getByTestId('mock-quick-find-close');
    close.focus();
    fireEvent.click(close);

    expect(screen.queryByTestId('mock-quick-find-select')).not.toBeInTheDocument();
    expect(document.body).toHaveFocus();
  });

  it('returns focus to the page, not a day card, when the Quick Find assignment completes', async () => {
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    const select = await screen.findByTestId('mock-quick-find-select');
    select.focus();
    fireEvent.click(select);

    await waitFor(() =>
      expect(screen.queryByTestId('mock-quick-find-select')).not.toBeInTheDocument()
    );
    expect(mocks.assignRecipe).toHaveBeenCalledWith(1, expect.anything());
    expect(document.body).toHaveFocus();
  });

  it('keeps Quick Find open, shows an error, and reconciles when an empty-slot assignment fails', async () => {
    mocks.assignRecipe.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeAssignment = mocks.weekInit.mock.calls.length;

    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'error',
          message: expect.stringContaining('could not be added'),
        })
      )
    );
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeAssignment + 1);
    expect(screen.getByTestId('mock-quick-find-select')).toBeInTheDocument();
  });

  it('keeps recovery open, shows an error, and reconciles when moving the current recipe fails', async () => {
    mocks.resolveOccupiedSlot.mockRejectedValue(new Error('move failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        'original meal could not be confirmed'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-tomorrow')).toBeInTheDocument();
  });

  it('reconciles after a successful move when replacement assignment fails and keeps recovery open', async () => {
    mocks.guardedAssign.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        "new meal wasn't saved"
      )
    );
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-tomorrow')).toBeInTheDocument();

    mocks.guardedAssign.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId('mock-recovery-tomorrow'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(2));
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('submits an occupied-slot recovery action only once while it is in flight', async () => {
    let completeMove!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () => new Promise<void>((resolve) => (completeMove = resolve))
    );
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    const recoveryAction = await screen.findByTestId('mock-recovery-tomorrow');
    fireEvent.click(recoveryAction);
    fireEvent.click(recoveryAction);

    await waitFor(() => expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1));
    await act(async () => completeMove());
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
  });

  it('next-week: keeps recovery open, shows an error, and reconciles when moving the current recipe fails', async () => {
    mocks.resolveOccupiedSlot.mockRejectedValue(new Error('move failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        'original meal could not be confirmed'
      )
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-next-week')).toBeInTheDocument();
  });

  it('next-week: reconciles after a successful move when replacement assignment fails and keeps recovery open', async () => {
    mocks.guardedAssign.mockRejectedValue(new Error('assignment failed'));
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-next-week'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveTextContent(
        "new meal wasn't saved"
      )
    );
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);
    expect(mocks.getSchedule).toHaveBeenCalled();
    expect(screen.getByTestId('mock-recovery-next-week')).toBeInTheDocument();

    mocks.guardedAssign.mockResolvedValue(undefined);
    fireEvent.click(screen.getByTestId('mock-recovery-next-week'));
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(2));
    expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1);
  });

  it('next-week: submits an occupied-slot recovery action only once while it is in flight', async () => {
    let completeMove!: () => void;
    mocks.resolveOccupiedSlot.mockImplementation(
      () => new Promise<void>((resolve) => (completeMove = resolve))
    );
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(await screen.findByTestId('mock-quick-find-select'));
    const recoveryAction = await screen.findByTestId('mock-recovery-next-week');
    fireEvent.click(recoveryAction);
    fireEvent.click(recoveryAction);

    await waitFor(() => expect(mocks.resolveOccupiedSlot).toHaveBeenCalledTimes(1));
    await act(async () => completeMove());
    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
  });

  it('waits for the replacement assignment before refreshing the week', async () => {
    renderPlanner(0, '2026-05-17', 0, '2026-05-11');
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalled());
    const initCallsBeforeRecovery = mocks.weekInit.mock.calls.length;

    let completeAssignment!: () => void;
    mocks.guardedAssign.mockImplementation(
      () => new Promise<void>((resolve) => (completeAssignment = resolve))
    );

    fireEvent.click(screen.getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    await screen.findByTestId('mock-quick-find-select');
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(await screen.findByTestId('mock-recovery-tomorrow'));

    await waitFor(() => expect(mocks.guardedAssign).toHaveBeenCalledTimes(1));
    expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery);

    await act(async () => completeAssignment());
    await waitFor(() => expect(mocks.weekInit).toHaveBeenCalledTimes(initCallsBeforeRecovery + 1));
  });
});

describe('Planner Plan later completion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
    mocks.setLocale('en');
  });

  it('warns about incomplete refresh after a committed move and sends defer movement only once', async () => {
    mocks.movePost.mockResolvedValue({
      data: {
        moved: true,
        sourceDate: '2026-05-11',
        destinationDate: '2026-05-18',
        scheduledWeekOffset: 2,
        affectedWeekStartDates: ['2026-05-11', '2026-05-18'],
        refreshComplete: false,
        message: 'Moved Pasta Carbonara to Monday, May 18.',
      },
    });
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'warning',
        message: 'Meal moved. Some updates could not refresh. Refresh your plan to check it.',
      })
    );
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        weekOffset: 1,
        fromIndex: 0,
        sourceDate: '2026-05-11',
        targetWeekOffset: 2,
        intent: 'defer',
      }),
      expect.anything()
    );
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.weekInit).toHaveBeenCalled();
  });

  it('defers uncooked meals immediately and reports spillover confirmation', async () => {
    mocks.movePost.mockResolvedValue({
      data: {
        moved: true,
        sourceDate: '2026-05-11',
        destinationDate: '2026-05-25',
        scheduledWeekOffset: 3,
        affectedWeekStartDates: ['2026-05-11', '2026-05-25'],
        refreshComplete: true,
        message: 'Next week is full. Moved Pasta Carbonara to Monday, May 25.',
      },
    });
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
        idx === 0 ? { ...day, status: 1 } : day
      ),
      isLoading: false,
      status: 2,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith(
        'Next week is full. Moved Pasta Carbonara to Monday, May 25.'
      )
    );
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(mocks.movePost.mock.calls[0]?.[0]).not.toHaveProperty('cookedDisposition');
  });

  it.each([
    ['cooked-defer-reset', 'reset'],
    ['cooked-defer-preserve', 'preserve'],
  ] as const)(
    'prompts on a cooked day and submits cookedDisposition %s when choosing %s',
    async (testId, expectedDisposition) => {
      mocks.movePost.mockResolvedValue({
        data: {
          moved: true,
          sourceDate: '2026-05-11',
          destinationDate: '2026-05-18',
          scheduledWeekOffset: 2,
          affectedWeekStartDates: ['2026-05-11', '2026-05-18'],
          refreshComplete: true,
          message: 'Moved Pasta Carbonara to Monday, May 18.',
        },
      });
      mocks.setPlannerState({
        currentWeekOffset: 1,
        activeTab: 'planner',
        setWeekOffset: mocks.setWeekOffset,
        setActiveTab: mocks.setActiveTab,
        setGroceryState: mocks.setGroceryState,
      });
      mocks.setWeekState({
        calendar: { referenceWeekStartDate: '2026-05-04' },
        schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
          idx === 0 ? { ...day, status: 2 } : day
        ),
        isLoading: false,
        status: 0,
        groceryItems: [],
        init: mocks.weekInit,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
      fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));

      expect(mocks.movePost).not.toHaveBeenCalled();
      expect(screen.getByTestId('cooked-defer-sheet')).toBeInTheDocument();
      expect(screen.getByTestId('cooked-defer-sheet')).toHaveTextContent(
        'This meal is marked cooked. How should we move it?'
      );

      fireEvent.click(screen.getByTestId(testId));

      await waitFor(() => expect(mocks.movePost).toHaveBeenCalledTimes(1));
      expect(mocks.movePost).toHaveBeenCalledWith(
        expect.objectContaining({
          weekOffset: 1,
          fromIndex: 0,
          sourceDate: '2026-05-11',
          targetWeekOffset: 2,
          intent: 'defer',
          cookedDisposition: expectedDisposition,
        }),
        expect.anything()
      );
      await waitFor(() =>
        expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument()
      );
    }
  );

  it('submits nothing when the cooked-move prompt is dismissed', () => {
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 0).map((day, idx) =>
        idx === 0 ? { ...day, status: 2 } : day
      ),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-plan-later'));

    expect(screen.getByTestId('cooked-defer-sheet')).toBeInTheDocument();
    fireEvent.keyDown(screen.getByTestId('cooked-defer-sheet'), { key: 'Escape' });
    expect(screen.queryByTestId('cooked-defer-sheet')).not.toBeInTheDocument();
    expect(mocks.movePost).not.toHaveBeenCalled();
  });
});

describe('Planner day emphasis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
  });

  it.each(['empty', 'recipe', 'pending', 'non-cooking', 'cooked'])(
    'identifies the fixed Today date with %s content',
    (content) => {
      setCalendar();
      const view = renderPlanner(0);
      const schedule = mocks.getWeekState().schedule;
      schedule[2] = {
        ...schedule[2],
        plan:
          content === 'recipe' || content === 'pending' || content === 'cooked'
            ? mealPlan({
                id: '11111111-1111-1111-1111-111111111111',
                name: 'Wednesday supper',
                image: '',
              })
            : content === 'non-cooking'
              ? notCookingPlan({ kind: 'order_in' })
              : emptyPlan(),
        _isPending: content === 'pending',
        status: content === 'cooked' ? 2 : content === 'non-cooking' ? 3 : 0,
      };
      view.rerender(<PlannerPage />);
      const row = screen.getByTestId('day-card-2');
      expect(within(row).getByTestId('planner-date')).toHaveAttribute('aria-current', 'date');
      const today = within(row).getByText('Today');
      expect(within(row).getByTestId('planner-meal')).not.toContainElement(today);
      expect(screen.getAllByText('Today')).toHaveLength(1);
      expect(screen.getByTestId('planner-today-separator')).toHaveAttribute('aria-hidden', 'true');
      expect(ensureCalendar).not.toHaveBeenCalled();
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    }
  );

  it('localizes Today and leaves past uncooked actions usable', () => {
    mocks.setLocale('fr');
    setCalendar();
    renderPlanner(0);
    expect(screen.getByText('Aujourd’hui')).toBeVisible();
    const monday = screen.getByTestId('day-card-0');
    expect(monday).toHaveAttribute('data-temporal', 'past');
    expect(monday).toHaveTextContent('Pasta Carbonara');
    expect(within(monday).getByTestId('planner-drag-handle')).toBeEnabled();
    const tuesday = screen.getByTestId('day-card-1');
    fireEvent.click(within(tuesday).getByTestId('plan-meal-button'));
    expect(screen.getByTestId('mock-planning-pivot-sheet')).toBeVisible();
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it.each(['absent', 'invalid', 'expired'])(
    'keeps %s context neutral without a guessed date',
    (kind) => {
      setCalendar();
      if (kind === 'absent') useWeekStore.setState({ calendar: null, calendarAnchor: null });
      if (kind === 'invalid')
        useWeekStore.setState({
          calendar: { ...useWeekStore.getState().calendar!, today: '2026-02-30' },
        });
      if (kind === 'expired')
        useWeekStore.setState({
          calendarAnchor: {
            receivedAtElapsed: calendarTime.elapsed() - 2000,
            expiresAfterMs: 1000,
          },
        });
      renderPlanner(0);
      expect(screen.queryByText('Today')).toBeNull();
      expect(document.querySelector('[aria-current="date"]')).toBeNull();
      for (const row of screen.getAllByTestId(/^day-card-/))
        expect(row).toHaveAttribute('data-temporal', 'neutral');
      expect(screen.getByText('Pasta Carbonara')).toBeVisible();
    }
  );

  it('uses authoritative dates, including retained content while another week loads', () => {
    setCalendar();
    vi.spyOn(calendarTime, 'instant').mockReturnValue(Date.parse('2026-05-14T12:00:00Z'));
    const view = renderPlanner(0);
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: true });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-2')).getByText('Today')).toBeVisible();
    mocks.setWeekState({
      ...mocks.getWeekState(),
      schedule: makeSchedule('2026-05-24'),
      isLoading: false,
    });
    view.rerender(<PlannerPage />);
    expect(screen.queryByText('Today')).toBeNull();
  });

  it('keeps Today with its date through a recipe swap', () => {
    setCalendar();
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    [state.schedule[0].plan, state.schedule[2].plan] = [
      state.schedule[2].plan,
      state.schedule[0].plan,
    ];
    mocks.setWeekState({ ...state, schedule: [...state.schedule] });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-2')).getByText('Today')).toBeVisible();
    expect(screen.getByTestId('day-card-2')).toHaveTextContent('Pasta Carbonara');
    expect(screen.getByTestId('day-card-0')).toHaveAttribute('data-temporal', 'past');
  });

  it('expires to neutral after a failed refresh, requesting once for the page', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-13', 1000);
    renderPlanner(0);
    expect(screen.getByText('Today')).toBeVisible();
    elapsed = 1001;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(screen.queryByText('Today')).toBeNull();
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Pasta Carbonara')).toBeVisible();
  });

  it('accepts a Sunday-to-Monday refresh without changing retained meal state', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-17', 1000);
    ensureCalendar.mockImplementation(async () => setCalendar('2026-05-18'));
    const view = renderPlanner(0);
    expect(within(screen.getByTestId('day-card-6')).getByText('Today')).toBeVisible();
    elapsed = 1001;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1001);
    });
    expect(screen.queryByText('Today')).toBeNull();
    expect(mocks.getWeekState().schedule[0].status).toBe(0);
    mocks.setWeekState({ ...mocks.getWeekState(), schedule: makeSchedule('2026-05-24') });
    view.rerender(<PlannerPage />);
    expect(within(screen.getByTestId('day-card-0')).getByText('Today')).toBeVisible();
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
  });

  it('retires an older expiry timer when context changes and on unmount', async () => {
    vi.useFakeTimers();
    let elapsed = 0;
    vi.spyOn(calendarTime, 'elapsed').mockImplementation(() => elapsed);
    setCalendar('2026-05-13', 1000);
    const view = renderPlanner(0);
    elapsed = 500;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
      setCalendar('2026-05-14', 2000);
    });
    elapsed = 1100;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(within(screen.getByTestId('day-card-3')).getByText('Today')).toBeVisible();
    expect(ensureCalendar).not.toHaveBeenCalled();
    view.unmount();
    elapsed = 3000;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(ensureCalendar).not.toHaveBeenCalled();
  });

  it('requests missing context once without a per-row burst or mutation', async () => {
    useWeekStore.setState({ calendar: null, calendarAnchor: null });
    renderPlanner(0);
    await act(async () => {});
    expect(ensureCalendar).toHaveBeenCalledTimes(1);
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.commitMove).not.toHaveBeenCalled();
  });
});
