import {
  mocks,
  PlannerPage,
  makeSchedule,
  makeAssignedSchedule,
  renderPlanner,
  mockClipboardWriteText,
  mockShare,
  discoveryMock,
} from './page.test-helpers';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { mealPlan, notCookingPlan } from '@/lib/planner/supperPlan';

describe('PlannerPage voting and detail', () => {
  it('opens NonCookingDaySheet directly from Home once and can edit or switch to planning a recipe', async () => {
    mocks.setSearchParams('weekOffset=0&planDate=2026-05-12');
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[1] = {
      ...state.schedule[1],
      status: 3,
      plan: notCookingPlan({ kind: 'custom', customLabel: 'Supper at Grandma’s' }),
    };
    mocks.setWeekState({ ...state, schedule: [...state.schedule] });
    view.rerender(<PlannerPage />);
    expect(await screen.findByTestId('non-cooking-sheet')).toBeInTheDocument();
    expect(screen.queryByTestId('mock-planning-pivot-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('Supper at Grandma’s');
    fireEvent.click(screen.getByTestId('non-cooking-plan-recipe'));
    expect(screen.queryByTestId('non-cooking-sheet')).not.toBeInTheDocument();
    const pivot = screen.getByTestId('mock-planning-pivot-sheet');
    expect(pivot).toHaveAttribute('data-day-index', '1');
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('non-cooking-sheet')).not.toBeInTheDocument();
    expect(mocks.saveNonCookingDay).not.toHaveBeenCalled();
  });

  it('does not apply a late save response to the newly selected week', async () => {
    let resolveSave!: () => void;
    mocks.saveNonCookingDay.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveSave = resolve;
        })
    );
    const view = renderPlanner(0);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    fireEvent.click(screen.getByTestId('non-cooking-save'));
    await waitFor(() =>
      expect(mocks.saveNonCookingDay).toHaveBeenCalledWith('2026-05-12', {
        kind: 'mystery',
        customLabel: null,
      })
    );
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({
      ...mocks.getWeekState(),
      weekOffset: 1,
      schedule: makeSchedule('2026-05-24'),
    });
    view.rerender(<PlannerPage />);
    await act(async () => resolveSave());
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledWith(0, undefined));
    expect(mocks.applySnapshot).not.toHaveBeenCalled();
  });

  it('refreshes a conflicting recipe assignment and retains the editable custom draft', async () => {
    const refreshed = {
      weekOffset: 0,
      status: 0,
      locked: false,
      days: makeAssignedSchedule('2026-05-17', 1),
    };
    mocks.getSchedule.mockResolvedValue(refreshed);
    mocks.saveNonCookingDay.mockRejectedValue({ responseStatusCode: 409 });
    renderPlanner(0);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    fireEvent.click(screen.getByTestId('non-cooking-other-plans'));
    fireEvent.change(screen.getByTestId('non-cooking-custom-label'), {
      target: { value: 'Birthday' },
    });
    fireEvent.click(screen.getByTestId('non-cooking-save'));
    await waitFor(() => expect(mocks.applySnapshot).toHaveBeenCalledWith(refreshed));
    expect(screen.getByTestId('non-cooking-custom-label')).toHaveValue('Birthday');
    expect(screen.getByRole('alert')).toHaveTextContent('plan changed');
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
    expect(mocks.removeRecipe).not.toHaveBeenCalled();
  });

  it('shows Ask the Family for a locked non-past week', () => {
    renderPlanner(2);

    expect(screen.getByTestId('ask-family-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
  });

  it('shows live voting controls for a voting-open week', () => {
    renderPlanner(1);

    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('voting-status-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('close-voting-btn')).toBeInTheDocument();
    expect(screen.getByTestId('nudge-family-cta')).toBeInTheDocument();
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();

    const actionRow = screen.getByTestId('planner-action-row');
    expect(within(actionRow).getAllByRole('button')[0]).toBe(
      screen.getByTestId('nudge-family-cta')
    );
  });

  describe('converged voting presentation', () => {
    const convergedSession = (overrides: Record<string, unknown> = {}) => ({
      phase: 'converged',
      roundId: 'round-1',
      weekStartDate: '2026-05-11',
      ...overrides,
    });
    const renderVoting = (
      session: any,
      opts: { pending?: boolean; extra?: Record<string, unknown> } = {}
    ) => {
      discoveryMock.session = session;
      const view = renderPlanner(1);
      const schedule = makeSchedule('2026-05-17').map((day, index) =>
        index === 0 && opts.pending !== false ? { ...day, _isPending: true } : day
      );
      mocks.setWeekState({
        ...mocks.getWeekState(),
        weekStartDate: '2026-05-11',
        votingRoundId: 'round-1',
        schedule,
        closeVoting: vi.fn().mockResolvedValue(undefined),
        ...opts.extra,
      });
      view.rerender(<PlannerPage />);
      return view;
    };
    afterEach(() => {
      discoveryMock.session = null;
    });

    it.each([
      ['absent', null],
      ['collecting', { ...convergedSession(), phase: 'collecting' }],
      ['mismatched round', convergedSession({ roundId: 'other' })],
      ['mismatched week', convergedSession({ weekStartDate: '2026-05-18' })],
    ])('keeps the collecting controls for a %s session', (_n, session) => {
      renderVoting(session);
      expect(screen.getByTestId('nudge-family-cta')).toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent('Close Voting');
    });

    it.each([
      ['en', 'Save menu & close voting'],
      ['fr', 'Enregistrer et fermer le vote'],
    ] as const)('promotes Save and close for confirmed convergence (%s)', (loc, label) => {
      mocks.setLocale(loc);
      renderVoting(convergedSession());
      expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent(label);
    });

    it('labels the converged button Close Voting when nothing is pending', () => {
      renderVoting(convergedSession(), { pending: false });
      expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent('Close Voting');
    });

    it('labels the converged button Close Voting when only past dates have pending suggestions', () => {
      const view = renderVoting(convergedSession({ weekStartDate: '2026-05-04' }), {
        pending: false,
      });
      const pastOnlyPendingSchedule = makeSchedule('2026-05-10').map((day, index) =>
        index === 0 ? { ...day, _isPending: true } : day
      );
      mocks.setWeekState({
        ...mocks.getWeekState(),
        weekStartDate: '2026-05-04',
        schedule: pastOnlyPendingSchedule,
      });
      view.rerender(<PlannerPage />);

      const close = screen.getByTestId('close-voting-btn');
      expect(close).toHaveTextContent('Close Voting');
      expect(close).not.toHaveTextContent('Save menu & close voting');
    });

    it('confirms persisted closure with Menu saved!', async () => {
      renderVoting(convergedSession());
      fireEvent.click(screen.getByTestId('close-voting-btn'));
      expect(await screen.findByTestId('planner-week-finalized')).toHaveTextContent('Menu saved!');
    });
  });

  it('hides Ask the Family for past draft and locked weeks', () => {
    const { unmount } = renderPlanner(0, '2026-05-03');
    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-action-row')).not.toBeInTheDocument();

    unmount();
    renderPlanner(2, '2026-05-03');
    expect(screen.queryByTestId('ask-family-cta')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-action-row')).not.toBeInTheDocument();
  });

  it('copies and shares the generated nudge link', async () => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: mockClipboardWriteText },
      configurable: true,
    });
    Object.defineProperty(navigator, 'share', {
      value: mockShare,
      configurable: true,
    });
    renderPlanner(1);

    fireEvent.click(screen.getByTestId('nudge-family-cta'));

    expect(screen.getByTestId('planner-nudge-dialog')).toBeInTheDocument();
    await screen.findByText('http://example.com/discovery');

    fireEvent.click(screen.getByTestId('planner-nudge-copy'));

    await waitFor(() => {
      expect(mockClipboardWriteText).toHaveBeenCalledWith('http://example.com/discovery');
    });
    expect(screen.getByTestId('planner-nudge-copied-feedback')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('planner-nudge-share'));

    await waitFor(() => {
      expect(mockShare).toHaveBeenCalledWith(
        expect.objectContaining({ url: 'http://example.com/discovery' })
      );
    });
  });

  it('hydrates week offset from URL query on load', async () => {
    mocks.setSearchParams('weekOffset=1');
    renderPlanner(0);

    await waitFor(() => {
      expect(mocks.setWeekOffset).toHaveBeenCalledWith(1);
    });
  });

  it.each([true, false])(
    'captures pending=%s explicitly rather than treating a missing saved occurrence as undated',
    (pending) => {
      const schedule = makeAssignedSchedule(
        '2026-05-10',
        0
      ) as import('@/store/weekStore').UILocalScheduleDay[];
      const firstDay = schedule[0];
      expect(firstDay).toBeDefined();
      if (!firstDay) return;
      schedule[0] = { ...firstDay, _isPending: pending };
      mocks.setWeekState({
        ...mocks.getWeekState(),
        calendar: { referenceWeekStartDate: '2026-05-04' },
        schedule,
        isLoading: false,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
      expect(screen.getByTestId('mock-ingredient-context')).toHaveTextContent(
        pending ? '"context":"proposed"' : '"context":"assigned"'
      );
      const context = JSON.parse(screen.getByTestId('mock-ingredient-context').textContent!);
      expect(context.supperDate).toBe('2026-05-04');
      expect(context.context).toBe(pending ? 'proposed' : 'assigned');
      if (!pending) expect(context.occurrenceId).toBe('');
    }
  );

  it('shows recipe details sheet when clicking the recipe name', async () => {
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-10', 0),
    });
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const nameBtn = within(card).getByTestId('edit-recipe-button');
    fireEvent.click(nameBtn);

    const detailSheet = screen.getByTestId('mock-recipe-detail-sheet');
    expect(detailSheet).toBeInTheDocument();
    expect(detailSheet.getAttribute('data-recipe-id')).toBe('11111111-1111-1111-1111-111111111111');
    expect(detailSheet).toHaveTextContent('May 4');
    expect(detailSheet).toHaveAttribute('data-planning-loading', 'true');
    expect(await screen.findByTestId('mock-planned')).toHaveTextContent('May 4');
    expect(detailSheet).toHaveAttribute('data-planning-loading', 'false');
    fireEvent.click(screen.getByTestId('mock-planned'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('does not claim Planned when the captured Planner occurrence changed', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });
    const changed = makeAssignedSchedule('2026-05-10', 0);
    const changedFirst = changed[0];
    expect(changedFirst).toBeDefined();
    if (!changedFirst) return;
    changedFirst.plan = mealPlan({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Replacement',
      image: '',
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: changed,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalled());
    expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Review plan');
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-needs-check',
      'true'
    );
    fireEvent.click(screen.getByTestId('mock-review-plan'));
    expect(mocks.push).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-04'
    );
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
  });

  it('opens the captured Sunday in a later week across calendar rollover', async () => {
    mocks.setSearchParams(
      'detailRecipe=11111111-1111-1111-1111-111111111111&planDate=2026-05-17&referenceWeekStartDate=2026-05-04'
    );
    mocks.setPlannerState({
      currentWeekOffset: 1,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      calendar: { referenceWeekStartDate: '2026-05-04' },
      schedule: makeAssignedSchedule('2026-05-17', 6),
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-18',
        capturedAtUtc: '2026-05-18T12:00:00Z',
        currentWeekStartDate: '2026-05-18',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-19T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-17', 6),
    });
    render(<PlannerPage />);
    expect(await screen.findByTestId('mock-planned')).toHaveTextContent('May 17');
    fireEvent.click(screen.getByTestId('mock-planned'));
    await waitFor(() =>
      expect(mocks.push).toHaveBeenCalledWith(
        '/planner?dayIndex=6&weekOffset=1&referenceWeekStartDate=2026-05-04'
      )
    );
    expect(mocks.assignRecipe).not.toHaveBeenCalled();
  });

  it('retires Planned after the displayed occurrence changes in a background refresh', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: makeAssignedSchedule('2026-05-10', 0),
    });
    const view = render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    expect(await screen.findByTestId('mock-planned')).toBeInTheDocument();
    const changed = makeAssignedSchedule('2026-05-10', 0);
    const changedFirst = changed[0];
    expect(changedFirst).toBeDefined();
    if (!changedFirst) return;
    changedFirst.plan = mealPlan({
      id: '22222222-2222-2222-2222-222222222222',
      name: 'Replacement',
      image: '',
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: changed,
    });
    mocks.setWeekState({ ...mocks.getWeekState(), schedule: changed });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-loading',
      'true'
    );
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Review plan');
    expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
      'data-planning-message-tone',
      'alert'
    );
  });

  it.each([
    {
      mealStatus: 2,
      preparedOn: '2026-05-03',
      expectedMessage: 'Prepared on Sun, May 3',
      expectedTone: 'prepared',
      expectedPrimary: 'Plan for another day',
      expectedSecondary: 'Open Mon, May 4 in Planner',
      secondaryTestId: 'action-open-day-in-planner',
    },
    {
      mealStatus: 4,
      preparedOn: undefined,
      expectedMessage: 'Your household is still voting on Mon, May 4.',
      expectedTone: 'status',
      expectedPrimary: 'Open voting in Planner',
      expectedSecondary: 'Plan for another day',
      secondaryTestId: 'action-plan-another-day',
    },
  ])(
    'shows distinct calm status messaging and actions for status $mealStatus without a false Planned claim',
    async ({
      mealStatus,
      preparedOn,
      expectedMessage,
      expectedTone,
      expectedPrimary,
      expectedSecondary,
      secondaryTestId,
    }) => {
      mocks.setPlannerState({
        currentWeekOffset: 0,
        activeTab: 'planner',
        setWeekOffset: mocks.setWeekOffset,
        setActiveTab: mocks.setActiveTab,
        setGroceryState: mocks.setGroceryState,
      });
      const days = makeAssignedSchedule('2026-05-10', 0);
      const firstDay = days[0];
      expect(firstDay).toBeDefined();
      if (!firstDay) return;
      firstDay.status = mealStatus;
      if (preparedOn) {
        (firstDay as { preparation?: { preparedOn: string } }).preparation = { preparedOn };
      }
      mocks.setWeekState({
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
      });
      mocks.getSchedule.mockResolvedValue({
        calendar: {
          timeZone: 'UTC',
          today: '2026-05-04',
          capturedAtUtc: '2026-05-04T12:00:00Z',
          currentWeekStartDate: '2026-05-04',
          referenceWeekStartDate: '2026-05-04',
          nextDayAtUtc: '2026-05-05T00:00:00Z',
        },
        days,
      });
      render(<PlannerPage />);
      fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
      expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent(expectedPrimary);
      expect(screen.getByTestId(secondaryTestId)).toHaveTextContent(expectedSecondary);
      expect(screen.getByTestId('mock-planning-message')).toHaveTextContent(expectedMessage);
      expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
        'data-planning-message-tone',
        expectedTone
      );
      expect(screen.queryByTestId('mock-planned')).not.toBeInTheDocument();
      expect(screen.getByTestId('mock-recipe-detail-sheet')).toHaveAttribute(
        'data-planning-needs-check',
        'false'
      );
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    }
  );

  it('hides the prepared notification in RecipeDetailSheet once past the planned meal date while preserving recovery actions', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = makeAssignedSchedule('2026-05-10', 0);
    const firstDay = days[0];
    expect(firstDay).toBeDefined();
    if (!firstDay) return;
    firstDay.status = 2;
    (firstDay as { preparation?: { preparedOn: string } }).preparation = {
      preparedOn: '2026-05-03',
    };
    mocks.setWeekState({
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
    });
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-05',
        capturedAtUtc: '2026-05-05T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-06T00:00:00Z',
      },
      days,
    });
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    expect(await screen.findByTestId('mock-review-plan')).toHaveTextContent('Plan for another day');
    expect(screen.getByTestId('action-open-day-in-planner')).toHaveTextContent(
      'Open Mon, May 4 in Planner'
    );
    expect(screen.queryByTestId('mock-planning-message')).not.toBeInTheDocument();
  });

  it('ignores a late Planned click read after detail closes', async () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    const days = makeAssignedSchedule('2026-05-10', 0);
    mocks.setWeekState({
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
    });
    const response = {
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days,
    };
    let finish!: (value: typeof response) => void;
    mocks.getSchedule.mockResolvedValueOnce(response).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        })
    );
    render(<PlannerPage />);
    fireEvent.click(within(screen.getByTestId('day-card-0')).getByTestId('edit-recipe-button'));
    fireEvent.click(await screen.findByTestId('mock-planned'));
    fireEvent.click(screen.getByTestId('mock-recipe-detail-close'));
    await act(async () => finish(response));
    expect(screen.queryByTestId('mock-recipe-detail-sheet')).not.toBeInTheDocument();
    expect(mocks.push).not.toHaveBeenCalled();
  });

  it('shows planning pivot sheet when clicking the change recipe button', () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const changeBtn = within(card).getByTestId('change-recipe-button');
    fireEvent.click(changeBtn);

    const pivotSheet = screen.getByTestId('mock-planning-pivot-sheet');
    expect(pivotSheet).toBeInTheDocument();
    expect(pivotSheet.getAttribute('data-day-index')).toBe('0');
  });

  it('hides the change recipe button for a pending family suggestion', () => {
    const schedule = makeAssignedSchedule('2026-05-10', 0) as any[];
    schedule[0]._isPending = true;

    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      schedule,
      isLoading: false,
      status: 1,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    expect(card).toHaveTextContent('Pasta Carbonara');
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(within(card).queryByTestId('change-recipe-button')).not.toBeInTheDocument();
    expect(within(card).getByTestId('edit-recipe-button')).toBeInTheDocument();
  });

  it('does not render start-cook-mode or view-recipe-button on the cards', () => {
    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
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
    });

    render(<PlannerPage />);

    expect(screen.queryByTestId('view-recipe-button')).not.toBeInTheDocument();
    expect(screen.queryByTestId('start-cook-mode')).not.toBeInTheDocument();
  });

  it('shows pivot sheet for Ordered In days with remove recipe visible but plan later disabled', () => {
    const schedule = makeAssignedSchedule('2026-05-10', 0) as any[];
    schedule[0].status = 3;
    schedule[0].plan = notCookingPlan({ kind: 'order_in' });

    mocks.setPlannerState({
      currentWeekOffset: 0,
      activeTab: 'planner',
      setWeekOffset: mocks.setWeekOffset,
      setActiveTab: mocks.setActiveTab,
      setGroceryState: mocks.setGroceryState,
    });
    mocks.setWeekState({
      schedule,
      isLoading: false,
      status: 0,
      groceryItems: [],
      init: mocks.weekInit,
      openVoting: mocks.openVoting,
      lockWeek: mocks.lockWeek,
      assignRecipe: mocks.assignRecipe,
      removeRecipe: mocks.removeRecipe,
      reorderLocally: mocks.reorderLocally,
    });

    render(<PlannerPage />);

    const card = screen.getByTestId('day-card-0');
    const orderedInBtn = within(card).getByTestId('ordered-in-indicator');
    fireEvent.click(orderedInBtn);

    expect(screen.queryByTestId('mock-planning-pivot-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('non-cooking-sheet')).toBeInTheDocument();
    expect(screen.getByTestId('non-cooking-plan-recipe')).toHaveTextContent(
      'Plan a recipe instead'
    );
    expect(screen.getByTestId('non-cooking-clear')).toHaveTextContent('Leave this day unplanned');

    fireEvent.click(screen.getByTestId('non-cooking-plan-recipe'));
    const pivotSheet = screen.getByTestId('mock-planning-pivot-sheet');
    expect(pivotSheet).toBeInTheDocument();
    expect(pivotSheet.getAttribute('data-has-recipe')).toBe('true');
    expect(pivotSheet.getAttribute('data-has-plan-later')).toBe('false');
  });
});
