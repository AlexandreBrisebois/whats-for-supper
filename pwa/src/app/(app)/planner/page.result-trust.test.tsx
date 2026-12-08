import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PlannerPage,
  RESULT_TRUST_QUERY as query,
  RESULT_TRUST_RECEIPT as receipt,
  expectNoWrites as noWrites,
  headlineDish,
  makeSchedule,
  mealPlan,
  mocks,
  rememberResult as remember,
  renderPlanner,
  resetPlannerResultTrustTestState,
} from './page.test-helpers';

describe('Planner result trust — recovery & cross-week', () => {
  beforeEach(resetPlannerResultTrustTestState);
  it('keeps off-screen cross-week replacement persistent below the sticky header with top spacing', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-18',
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveAttribute('role', 'status');
    expect(card).toHaveClass('bg-sage-50', 'border-garden-line');
    expect(card.parentElement).toHaveClass('mt-3');
    const header = document.querySelector('header')!;
    expect(header.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
  it('keeps spillover receipts persistent with a 48px Close control and Garden styling', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveClass('bg-sage-50', 'border-garden-line');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(6000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(screen.getByTestId('planner-confirmation-dismiss')).toHaveAccessibleName('Close');
  });
  it('shows a failed refresh as a persistent Hearth alert with a primary Refresh button', async () => {
    remember();
    mocks.getSchedule.mockRejectedValueOnce(new Error('offline'));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const card = await screen.findByTestId('planner-planning-confirmation');
    expect(card).toHaveAttribute('role', 'alert');
    expect(card).toHaveClass('bg-terracotta-50', 'border-hearth-line');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(8000);
    });
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
    expect(screen.getByTestId('planner-confirmation-refresh')).toHaveAccessibleName('Refresh');
  });
  it('retires replacement feedback on context departure without replay on Back', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    const view = renderPlanner(0);
    expect(await screen.findByTestId('planner-planning-confirmation')).toHaveTextContent(
      'moved to Monday, May 25'
    );
    mocks.setSearchParams('weekOffset=1&referenceWeekStartDate=2026-05-11');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    mocks.setSearchParams(query);
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 0 });
    view.rerender(<PlannerPage />);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
  });
  it.each([undefined, new Error('offline')])(
    'retains saved-but-unrefreshed context and retries reads only: %s',
    async (failure) => {
      remember();
      if (failure instanceof Error) mocks.getSchedule.mockRejectedValueOnce(failure);
      else mocks.getSchedule.mockResolvedValueOnce(failure);
      renderPlanner(0);
      expect(await screen.findByTestId('planner-planning-confirmation')).toHaveTextContent(
        'was saved'
      );
      expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent(
        'could not refresh'
      );
      expect(sessionStorage.getItem('wfs.planning-result')).not.toBeNull();
      expect(mocks.addToast).not.toHaveBeenCalled();
      fireEvent.click(screen.getByTestId('planner-confirmation-refresh'));
      await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledTimes(2));
      expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
      expect(mocks.addToast).not.toHaveBeenCalled();
      noWrites();
    }
  );
  it('shows current state and changed-plan guidance after retry, without old success or another Refresh', async () => {
    remember();
    mocks.getSchedule.mockRejectedValueOnce(new Error('offline'));
    renderPlanner(0);
    await screen.findByTestId('planner-confirmation-refresh');
    const changed = makeSchedule('2026-05-17');
    const changedFirst = changed[0];
    const firstDish = headlineDish(changedFirst?.plan)?.recipe;
    expect(firstDish).toBeTruthy();
    if (!changedFirst || !firstDish) return;
    changedFirst.plan = mealPlan({
      ...firstDish,
      id: '22222222-2222-2222-2222-222222222222',
    });
    mocks.getSchedule.mockResolvedValue({ days: changed });
    fireEvent.click(screen.getByTestId('planner-confirmation-refresh'));
    await waitFor(() =>
      expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent('has changed')
    );
    expect(mocks.applySnapshot).toHaveBeenCalledWith(expect.objectContaining({ days: changed }));
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).not.toHaveClass(
      'ring-4'
    );
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
  it('treats adding a secondary dish to an existing meal as confirmed without a changed-plan warning', async () => {
    const multiDish = makeSchedule('2026-05-17');
    const firstDay = multiDish[0];
    const primaryDish = headlineDish(firstDay?.plan)?.recipe;
    expect(primaryDish).toBeTruthy();
    if (!firstDay || !primaryDish) return;
    const sideId = '33333333-3333-3333-3333-333333333333';
    firstDay.plan = {
      kind: 'meal',
      dishes: [
        { role: 'main', recipe: primaryDish },
        {
          role: 'side',
          recipe: {
            ...primaryDish,
            id: sideId,
            name: 'Garlic Bread',
          },
        },
      ],
    };
    mocks.getSchedule.mockResolvedValue({ days: multiDish });
    remember({ recipeId: sideId, recipeName: 'Garlic Bread' });
    renderPlanner(0);
    await waitFor(() =>
      expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).toHaveClass(
        'ring-4'
      )
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
  it('names the affected date and offers Review day recovery when the saved plan genuinely changed', async () => {
    remember();
    const changed = makeSchedule('2026-05-17');
    const changedFirst = changed[0];
    const firstDish = headlineDish(changedFirst?.plan)?.recipe;
    expect(firstDish).toBeTruthy();
    if (!changedFirst || !firstDish) return;
    changedFirst.plan = mealPlan({
      ...firstDish,
      id: '22222222-2222-2222-2222-222222222222',
    });
    mocks.getSchedule.mockResolvedValue({ days: changed });
    renderPlanner(0);
    const banner = await screen.findByTestId('planner-planning-confirmation');
    expect(banner).toHaveTextContent('Monday, May 11');
    expect(banner).toHaveTextContent('has changed');
    const reviewBtn = screen.getByTestId('planner-confirmation-review');
    expect(reviewBtn).toHaveAccessibleName('Review day');
    const dayCard = screen.getByTestId('day-card-0');
    const focusSpy = vi.spyOn(dayCard, 'focus');
    fireEvent.click(reviewBtn);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    expect(focusSpy).toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
  });
  it.each(['week', 'reference', 'receipt'])(
    'rejects a late reconciliation after changing %s',
    async (departure) => {
      remember();
      let finish!: (value: unknown) => void;
      mocks.getSchedule.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          })
      );
      const view = renderPlanner(0);
      await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledTimes(1));
      if (departure === 'week') {
        mocks.setSearchParams('weekOffset=1&referenceWeekStartDate=2026-05-11');
        mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
        view.rerender(<PlannerPage />);
      } else if (departure === 'reference') {
        mocks.setSearchParams(
          'success=1&dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-18'
        );
        view.rerender(<PlannerPage />);
      } else
        remember({ recipeName: 'Newer return', recipeId: '22222222-2222-2222-2222-222222222222' });
      await act(async () => finish({ days: makeSchedule('2026-05-17') }));
      expect(mocks.applySnapshot).not.toHaveBeenCalled();
      expect(mocks.addToast).not.toHaveBeenCalled();
      expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
      if (departure === 'receipt')
        expect(sessionStorage.getItem('wfs.planning-result')).toContain('Newer return');
      noWrites();
    }
  );
});
