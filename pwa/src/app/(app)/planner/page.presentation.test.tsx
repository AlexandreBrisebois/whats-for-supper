import {
  mocks,
  PlannerPage,
  makeAssignedSchedule,
  renderPlanner,
  setCalendar,
} from './page.test-helpers';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';

describe('Planner presentation composition', () => {
  it('preserves the grocery tab and week through loading and resize', () => {
    const doc = document; // Production declaration and coordinator use the same document.
    vi.spyOn(doc, 'visibilityState', 'get').mockReturnValue('visible');
    const view = renderPlanner(0, '2026-05-17', 1);

    fireEvent.click(screen.getByTestId('grocery-tab'));
    expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery');

    // click alone is not presentation
    mocks.setPlannerState({ ...mocks.getPlannerState(), activeTab: 'grocery' });
    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: true, schedule: [] });
    view.rerender(<PlannerPage />);

    expect(screen.queryByTestId('mock-grocery')).toBeNull();
    // still the loading shell
    mocks.setWide(true);
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'true');

    mocks.setWide(false);
    view.rerender(<PlannerPage />);

    mocks.setWeekState({ ...mocks.getWeekState(), isLoading: false });
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);

    mocks.setWide(true);
    view.rerender(<PlannerPage />);

    expect(screen.getAllByTestId('mock-grocery')).toHaveLength(1);
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'true');

    mocks.setWide(false);
    view.rerender(<PlannerPage />);

    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-embedded', 'false');
    expect(screen.getByTestId('mock-grocery')).toHaveAttribute('data-week', '1');
    expect(mocks.getPlannerState().activeTab).toBe('grocery');
  });
});

describe('Planner meal-preserving PlanningDayChooser recovery', () => {
  const calendarFixture = {
    timeZone: 'UTC',
    today: '2026-05-04',
    capturedAtUtc: '2026-05-04T12:00:00Z',
    currentWeekStartDate: '2026-05-04',
    referenceWeekStartDate: '2026-05-04',
    nextDayAtUtc: '2026-05-05T00:00:00Z',
  };

  function setupPlannerWeek(overrideDays?: (days: any[]) => any[]) {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = overrideDays
      ? overrideDays(makeAssignedSchedule('2026-05-10', 0))
      : makeAssignedSchedule('2026-05-10', 0);
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: days,
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: calendarFixture,
      days,
    });
    return days;
  }

  it('opens PlanningDayChooser from a pre-commit SkipRecoveryDialog conflict and assigns to an open day', async () => {
    setupPlannerWeek();
    mocks.resolveOccupiedSlot.mockRejectedValueOnce({ responseStatusCode: 409 });
    mocks.guardedAssign.mockResolvedValueOnce(undefined);

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(screen.getByTestId('mock-recovery-drop'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveAttribute(
        'data-phase',
        'conflict'
      )
    );
    fireEvent.click(screen.getByTestId('mock-recovery-choose-another-day'));
    expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('planning-day-3'));
    await waitFor(() =>
      expect(mocks.guardedAssign).toHaveBeenCalledWith(
        0,
        3,
        expect.objectContaining({ id: '22222222-2222-2222-2222-222222222222' }),
        '2026-05-04',
        true
      )
    );
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?success=1&dayIndex=3&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
  });

  it('routes PlanningDayChooser selection to replace, non-cooking confirmation, or locked feedback without mutation', async () => {
    setupPlannerWeek((days) => {
      days[0].status = 2; // Cooked source
      days[1].plan = mealPlan({
        id: '33333333-3333-3333-3333-333333333333',
        name: 'Other Meal',
        image: '',
      });
      days[2].status = 3;
      days[2].plan = notCookingPlan({ kind: 'order_in', customLabel: null });
      days[4].status = 4;
      days[4].plan = mealPlan({
        id: '44444444-4444-4444-4444-444444444444',
        name: 'Voting Meal',
        image: '',
      });
      return days;
    });

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    const planAnotherBtn = await screen.findByTestId('mock-review-plan');
    expect(planAnotherBtn).toHaveTextContent('Plan for another day');

    // Locked target stays blocked with dated feedback
    fireEvent.click(planAnotherBtn);
    expect(await screen.findByTestId('planning-day-chooser')).toBeInTheDocument();
    fireEvent.click(await screen.findByTestId('planning-day-4'));
    expect(mocks.addToast).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'error',
        message: expect.stringContaining('Fri, May 8'),
      })
    );
    expect(mocks.guardedAssign).not.toHaveBeenCalled();

    // Non-cooking target opens NonCookingReplacementConfirmation
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-review-plan'));
    fireEvent.click(await screen.findByTestId('planning-day-2'));
    expect(await screen.findByTestId('non-cooking-confirmation')).toBeInTheDocument();

    // Occupied recipe target opens SkipRecoveryDialog
    fireEvent.click(screen.getByTestId('non-cooking-cancel'));
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-review-plan'));
    fireEvent.click(await screen.findByTestId('planning-day-1'));
    expect(await screen.findByTestId('mock-skip-recovery')).toBeInTheDocument();
  });
});

describe('Planner review landing without false success receipt', () => {
  it('scrolls to, focuses, and highlights day-card-<dayIndex> without a success banner when opening with ?dayIndex= and no success=1', async () => {
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
      configurable: true,
      value: scrollIntoView,
    });
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    mocks.setSearchParams('dayIndex=3&weekOffset=0&referenceWeekStartDate=2026-05-04');
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-10', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-3');
    await waitFor(() => expect(card).toHaveAttribute('data-review-highlight', 'true'));
    expect(card).toHaveFocus();
    expect(scrollIntoView).toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
  });

  it('closes SkipRecoveryDialog on Review plan without reopening RecipeDetailSheet', async () => {
    mocks.setSearchParams('');
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      weekOffset: 0,
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-10', 0),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
      applySnapshot: mocks.applySnapshot,
      applySlotUpdate: vi.fn(),
    });
    mocks.resolveOccupiedSlot.mockRejectedValueOnce({ responseStatusCode: 409 });

    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('change-recipe-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-quick-find'));
    fireEvent.click(screen.getByTestId('mock-quick-find-select'));
    fireEvent.click(screen.getByTestId('mock-recovery-drop'));

    await waitFor(() =>
      expect(screen.getByTestId('mock-replacement-feedback')).toHaveAttribute(
        'data-phase',
        'conflict'
      )
    );
    fireEvent.click(screen.getByTestId('mock-recovery-review-plan'));

    expect(screen.queryByTestId('mock-skip-recovery')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
  });
});

describe('Planner compact prepared pill lifecycle', () => {
  it('shows Prepared without vote/chosen on today/future prepared rows and switches back to vote/chosen on past rows', () => {
    setCalendar('2026-05-13');
    const view = renderPlanner(0, '2026-05-17');
    const schedule = mocks.getWeekState().schedule;
    for (const [index, voteCount] of [
      [0, 2],
      [2, 0],
      [4, 3],
    ] as const) {
      schedule[index] = {
        ...schedule[index],
        status: 2,
        plan: mealPlan({
          id: `00000000-0000-0000-0000-00000000000${index + 1}`,
          name: `Meal ${index}`,
          image: '',
          voteCount,
        }),
        preparation: { preparedOn: '2026-05-12' as any, servings: 4 },
      };
    }
    view.rerender(<PlannerPage />);

    // Past prepared row (Monday, May 11 < today May 13): switches back to vote/chosen, hides Prepared
    const pastRow = screen.getByTestId('day-card-0');
    expect(pastRow).toHaveAttribute('data-temporal', 'past');
    expect(within(pastRow).queryByTestId('preparation-status')).not.toBeInTheDocument();
    expect(within(pastRow).getByTestId('vote-count')).toHaveTextContent('2 voted');

    // Today prepared row (Wednesday, May 13): shows compact Prepared pill without weekday or vote-count
    const todayRow = screen.getByTestId('day-card-2');
    expect(todayRow).toHaveAttribute('data-temporal', 'today');
    expect(within(todayRow).getByTestId('preparation-status').textContent).toBe('Prepared');
    expect(within(todayRow).queryByTestId('vote-count')).not.toBeInTheDocument();

    // Future prepared row (Friday, May 15): shows compact Prepared pill without weekday or vote-count
    const futureRow = screen.getByTestId('day-card-4');
    expect(futureRow).toHaveAttribute('data-temporal', 'neutral');
    expect(within(futureRow).getByTestId('preparation-status').textContent).toBe('Prepared');
    expect(within(futureRow).queryByTestId('vote-count')).not.toBeInTheDocument();
  });

  it.each([
    { locale: 'en', todayLabel: 'Cooked', aheadLabel: 'Prepared' },
    { locale: 'fr', todayLabel: 'Cuisiné', aheadLabel: 'Préparé' },
  ])(
    'shows $todayLabel when prepared on the planned date and $aheadLabel when prepared ahead ($locale)',
    ({ locale, todayLabel, aheadLabel }) => {
      mocks.setLocale(locale as 'en' | 'fr');
      try {
        setCalendar('2026-05-13');
        const view = renderPlanner(0, '2026-05-17');
        const schedule = mocks.getWeekState().schedule;
        schedule[2] = {
          ...schedule[2],
          status: 2,
          plan: mealPlan({
            id: '00000000-0000-0000-0000-000000000003',
            name: 'Today Meal',
            image: '',
            voteCount: 1,
          }),
          preparation: { preparedOn: '2026-05-13' as any, servings: 4 },
        };
        schedule[4] = {
          ...schedule[4],
          status: 2,
          plan: mealPlan({
            id: '00000000-0000-0000-0000-000000000005',
            name: 'Future Meal',
            image: '',
            voteCount: 2,
          }),
          preparation: { preparedOn: '2026-05-13' as any, servings: 4 },
        };
        view.rerender(<PlannerPage />);

        const todayRow = screen.getByTestId('day-card-2');
        expect(within(todayRow).getByTestId('preparation-status').textContent).toBe(todayLabel);
        expect(within(todayRow).queryByTestId('vote-count')).not.toBeInTheDocument();

        const futureRow = screen.getByTestId('day-card-4');
        expect(within(futureRow).getByTestId('preparation-status').textContent).toBe(aheadLabel);
      } finally {
        mocks.setLocale('en');
      }
    }
  );
});
