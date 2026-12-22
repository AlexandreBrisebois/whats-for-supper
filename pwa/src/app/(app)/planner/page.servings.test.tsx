import {
  mocks,
  PlannerPage,
  makeSchedule,
  renderPlanner,
  mockClipboardWriteText,
  mockShare,
} from './page.test-helpers';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  emptyPlan,
  headlineDish,
  mealPlan,
  notCookingPlan,
  planFromNonCooking,
} from '@/lib/planner/supperPlan';

describe('PlannerPage servings and week navigation', () => {
  it('keeps an uncommitted uncertain draft through failed checking until explicit retry and one deliberate save', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'before',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet
      .mockResolvedValueOnce({ data: baseline })
      .mockRejectedValueOnce(new Error('read unavailable'));
    mocks.servingsPut.mockRejectedValueOnce(new Error('reply lost'));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    expect(screen.queryByTestId('portions-review')).not.toBeInTheDocument();
    const retryBtn = await screen.findByTestId('portions-retry-review');
    expect(screen.getByTestId('save-portions')).toBeDisabled();
    mocks.servingsGet.mockResolvedValue({ data: { ...baseline, version: 'fresh' } });
    fireEvent.click(retryBtn);
    const review = await screen.findByTestId('portions-saved-review');
    expect(screen.getByTestId('portion-input-2026-05-13')).toHaveValue(6);
    expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
    mocks.servingsPut.mockResolvedValueOnce({ data: { ...baseline, version: 'saved' } });
    fireEvent.click(within(review).getByTestId('portions-save-recovered'));
    await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
    expect(mocks.servingsPut).toHaveBeenCalledTimes(2);
    expect(mocks.servingsPut.mock.calls[1]?.[0]).toMatchObject({
      expectedVersion: 'fresh',
      days: [{ date: expect.anything(), servings: 6 }],
    });
  });

  it.each(['count', 'departure'])(
    'accepts an authoritative matching %s intent automatically without replay',
    async (kind) => {
      mocks.servingsGet.mockReset();
      mocks.servingsPut.mockReset();
      const baseline = {
        referenceWeekStartDate: '2026-05-11',
        weekStartDate: '2026-05-11',
        weekOffset: 0,
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: null,
          editable: true,
        })),
      };
      const saved = {
        ...baseline,
        version: 'committed',
        defaultServings: 4,
        days: baseline.days.map((d) =>
          d.date === '2026-05-13'
            ? {
                ...d,
                servings: 6,
                overrideServings: 6,
              }
            : d
        ),
      };
      mocks.servingsGet
        .mockResolvedValueOnce({ data: baseline })
        .mockResolvedValue({ data: saved });
      mocks.servingsPut.mockRejectedValue(new Error('reply lost'));
      renderPlanner(0);
      fireEvent.click(screen.getByTestId('at-the-table-mode'));
      await screen.findByTestId('portion-input-2026-05-13');
      fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), {
        target: { value: '6' },
      });
      if (kind === 'departure') fireEvent.click(screen.getByTestId('grocery-tab'));
      else fireEvent.click(screen.getByTestId('save-portions'));

      await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
      expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
      if (kind === 'departure')
        await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    }
  );

  it.each(['lost reply', 'in-flight reload'])(
    'reconciles an uncertain portions save after %s automatically without replay',
    async (failure) => {
      mocks.servingsGet.mockReset();
      mocks.servingsPut.mockReset();
      const baseline = {
        referenceWeekStartDate: '2026-05-11',
        weekStartDate: '2026-05-11',
        weekOffset: 0,
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: null,
          editable: true,
        })),
      };
      const saved = {
        ...baseline,
        version: 'committed',
        days: baseline.days.map((d) =>
          d.date === '2026-05-13' ? { ...d, servings: 6, overrideServings: 6 } : d
        ),
        groceryRefresh: { status: 'failed', version: 'committed' },
      };
      mocks.servingsGet
        .mockResolvedValueOnce({ data: baseline })
        .mockRejectedValueOnce(new Error('read temporarily down'));
      mocks.servingsPut.mockImplementation(() =>
        failure === 'lost reply' ? Promise.reject(new Error('reply lost')) : new Promise(() => {})
      );
      const first = renderPlanner(0);
      fireEvent.click(screen.getByTestId('at-the-table-mode'));
      fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
        target: { value: '6' },
      });
      fireEvent.click(screen.getByTestId('save-portions'));
      await waitFor(() => expect(mocks.servingsPut).toHaveBeenCalledTimes(1));
      if (failure === 'lost reply') await screen.findByTestId('portions-retry-review');
      first.unmount();
      mocks.servingsGet.mockReset();
      mocks.servingsGet.mockResolvedValue({ data: saved });
      renderPlanner(0);
      await waitFor(() =>
        expect(mocks.getWeekState().groceryRefresh).toMatchObject({
          status: 'failed',
          version: 'committed',
        })
      );
      await waitFor(() =>
        expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toBeNull()
      );
      expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
      expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
    }
  );

  it('requires exact override intent when reconciling a count edit', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'before',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValueOnce({ data: baseline }).mockResolvedValue({
      data: {
        ...baseline,
        version: 'other',
        defaultServings: 6,
        days: baseline.days.map((d) => ({
          ...d,
          servings: 6,
          overrideServings: null,
        })),
      },
    });
    mocks.servingsPut.mockRejectedValue(new Error('reply lost'));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    await screen.findByTestId('portions-saved-review');
    expect(screen.getByTestId('save-portions')).toBeDisabled();
    expect(mocks.servingsPut).toHaveBeenCalledTimes(1);
  });

  it('saves one dated draft and returns before grocery work is current', async () => {
    const days = makeSchedule('2026-05-17').map((d) => ({
      date: d.date,
      servings: 2,
      overrideServings: null,
      editable: true,
    }));
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'baseline',
      defaultServings: null,
      days,
      groceryRefresh: { status: 'current', version: 'baseline' },
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({
      data: {
        ...baseline,
        version: 'saved',
        days: days.map((d, i) => (i === 2 ? { ...d, servings: 6, overrideServings: 6 } : d)),
        groceryRefresh: { status: 'updating', version: 'saved' },
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), { target: { value: '6' } });
    expect(mocks.servingsPut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() =>
      expect(mocks.servingsPut).toHaveBeenCalledWith(
        expect.objectContaining({
          expectedVersion: 'baseline',
          days: [{ date: '2026-05-13', servings: 6 }],
        }),
        expect.anything()
      )
    );
    await waitFor(() =>
      expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument()
    );
    expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
  });

  it('saves only a date portion edit without usual mutation or unchanged rows', async () => {
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      weekStartDate: '2026-05-11',
      weekOffset: 0,
      version: 'baseline',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d, i) => ({
        date: d.date,
        servings: i === 2 ? 6 : 4,
        overrideServings: i === 2 ? 6 : null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({ data: { ...baseline, version: 'saved' } });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const input = await screen.findByTestId('portion-input-2026-05-13');
    expect(screen.queryByTestId('usual-portions')).not.toBeInTheDocument();
    expect(screen.queryByTestId('reset-portions-2026-05-13')).not.toBeInTheDocument();
    fireEvent.change(input, { target: { value: '4' } });
    expect(input).toHaveValue(4);
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() =>
      expect(mocks.servingsPut).toHaveBeenCalledWith(
        expect.objectContaining({
          days: [{ date: '2026-05-13', servings: 4 }],
        }),
        expect.anything()
      )
    );
    expect(mocks.servingsPut.mock.calls[0]?.[0]).not.toHaveProperty('defaultServings');
  });
  it('auto-saves valid edits on tab departure and pauses invalid departure with Hearth discard escape', async () => {
    mocks.servingsGet.mockReset();
    mocks.servingsPut.mockReset();
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      version: 'baseline',
      defaultServings: 4,
      days: makeSchedule('2026-05-17').map((d) => ({
        date: d.date,
        servings: 4,
        overrideServings: null,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({ data: { ...baseline, version: 'saved' } });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const input = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByTestId('grocery-tab'));
    expect(mocks.setActiveTab).not.toHaveBeenCalledWith('grocery');
    expect(screen.getByTestId('portions-departure')).toBeInTheDocument();
    expect(screen.getByTestId('portions-save-continue')).toBeDisabled();
    fireEvent.click(screen.getByTestId('portions-discard'));
    await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    expect(mocks.servingsPut).not.toHaveBeenCalled();

    mocks.setActiveTab.mockClear();
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const secondInput = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(secondInput, { target: { value: '6' } });
    fireEvent.click(screen.getByTestId('grocery-tab'));
    await waitFor(() => expect(mocks.servingsPut).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(mocks.setActiveTab).toHaveBeenCalledWith('grocery'));
    expect(screen.queryByTestId('portions-departure')).not.toBeInTheDocument();
  });

  it('keeps confirmed saves usable when draft storage is unavailable', async () => {
    const originalGet = Storage.prototype.getItem;
    const originalRemove = Storage.prototype.removeItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      if (key.startsWith('wfs-portions-draft:')) throw new Error('denied');
      return originalGet.call(this, key);
    });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, key) {
      if (key.startsWith('wfs-portions-draft:')) throw new Error('denied');
      return originalRemove.call(this, key);
    });
    const baseline = {
      referenceWeekStartDate: '2026-05-11',
      version: 'before',
      days: makeSchedule('2026-05-17').map((d) => ({ date: d.date, servings: 4, editable: true })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    mocks.servingsPut.mockResolvedValue({
      data: {
        ...baseline,
        version: 'saved',
        groceryRefresh: { status: 'updating', version: 'saved' },
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    fireEvent.change(await screen.findByTestId('portion-input-2026-05-13'), {
      target: { value: '6' },
    });
    fireEvent.click(screen.getByTestId('save-portions'));
    await waitFor(() => expect(screen.getByTestId('at-the-table-mode')).toBeVisible());
    expect(mocks.getWeekState().groceryRefresh).toMatchObject({ version: 'saved' });
  });
  it('removes an obsolete persisted draft when a date override is changed back', async () => {
    mocks.servingsGet.mockResolvedValue({
      data: {
        referenceWeekStartDate: '2026-05-11',
        version: 'before',
        defaultServings: 4,
        days: makeSchedule('2026-05-17').map((d) => ({
          date: d.date,
          servings: 4,
          overrideServings: 4,
          editable: true,
        })),
      },
    });
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    const dateInput = await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(dateInput, { target: { value: '5' } });
    expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toContain('"2026-05-13":"5"');
    fireEvent.change(dateInput, { target: { value: '4' } });
    expect(sessionStorage.getItem('wfs-portions-draft:2026-05-11')).toBeNull();
  });

  it('does not restore an older session over a newly opened serving read', async () => {
    const key = '2026-05-11';
    sessionStorage.setItem(
      `wfs-portions-draft:${key}`,
      JSON.stringify({
        key,
        state: {
          referenceWeekStartDate: '2026-05-11',
          weekStartDate: '2026-05-11',
          version: 'stored',
          weekOffset: 0,
          days: makeSchedule('2026-05-17').map((d) => ({
            date: d.date,
            servings: 4,
            editable: true,
          })),
        },
        draft: { '2026-05-13': '8' },
      })
    );
    mocks.servingsGet.mockReturnValue(new Promise(() => {}));
    renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
  });

  it('does not show retained old-week rows while opening another week', async () => {
    mocks.servingsGet.mockResolvedValueOnce({
      data: {
        version: 'old',
        weekOffset: 0,
        referenceWeekStartDate: '2026-05-11',
        days: makeSchedule('2026-05-17').map((day) => ({
          date: day.date,
          servings: 2,
          editable: true,
        })),
      },
    });
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    mocks.servingsGet.mockReturnValue(new Promise(() => {}));
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
  });
  it('does not install an old serving read after changing the displayed week', async () => {
    let resolve!: (value: unknown) => void;
    mocks.servingsGet.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    view.rerender(<PlannerPage />);
    await act(async () =>
      resolve({
        data: {
          version: 'old',
          weekOffset: 0,
          referenceWeekStartDate: '2026-05-11',
          days: makeSchedule('2026-05-17').map((day) => ({
            date: day.date,
            servings: 6,
            editable: true,
          })),
        },
      })
    );
    expect(screen.queryByTestId('portion-input-2026-05-13')).not.toBeInTheDocument();
    expect(screen.getByTestId('at-the-table-mode')).toBeVisible();
  });
  it('does not install an old save acknowledgement into another week grocery state', async () => {
    const baseline = {
      version: 'old',
      weekOffset: 0,
      referenceWeekStartDate: '2026-05-11',
      days: makeSchedule('2026-05-17').map((day) => ({
        date: day.date,
        servings: 2,
        editable: true,
      })),
    };
    mocks.servingsGet.mockResolvedValue({ data: baseline });
    let resolve!: (value: unknown) => void;
    mocks.servingsPut.mockReturnValue(
      new Promise((done) => {
        resolve = done;
      })
    );
    const view = renderPlanner(0);
    fireEvent.click(screen.getByTestId('at-the-table-mode'));
    await screen.findByTestId('portion-input-2026-05-13');
    fireEvent.change(screen.getByTestId('portion-input-2026-05-13'), { target: { value: '6' } });
    fireEvent.click(screen.getByTestId('save-portions'));
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 1 });
    mocks.setWeekState({
      ...mocks.getWeekState(),
      weekOffset: 1,
      groceryRefresh: { status: 'current', version: 'new-week' },
    });
    view.rerender(<PlannerPage />);
    await act(async () =>
      resolve({
        data: {
          ...baseline,
          version: 'saved',
          groceryRefresh: { status: 'updating', version: 'old-week' },
        },
      })
    );
    expect(mocks.getWeekState().groceryRefresh).toEqual({ status: 'current', version: 'new-week' });
  });
  it('offers the separate inline Portions control without hiding voting', () => {
    renderPlanner(0);
    expect(screen.getByTestId('at-the-table-mode')).toHaveAccessibleName('Portions');
    expect(screen.getByTestId('ask-family-cta')).toBeVisible();
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.setSearchParams('');
    mocks.setLocale('en');
    mocks.getVotingLink.mockResolvedValue('http://example.com/discovery');
    mocks.assignRecipe.mockResolvedValue(undefined);
    mocks.resolveOccupiedSlot.mockResolvedValue(undefined);
    mocks.saveNonCookingDay.mockResolvedValue(undefined);
    mocks.getSchedule.mockResolvedValue({
      weekOffset: 0,
      status: 0,
      locked: false,
      days: makeSchedule('2026-05-17'),
    });

    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query) => ({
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

    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: mockClipboardWriteText },
    });

    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: mockShare,
    });
  });

  for (const locale of ['en', 'fr'] as const) {
    it.each([
      [1, '1 voted', '1 vote'],
      [2, '2 voted', '2 votes'],
      [12, '12 voted', '12 votes'],
      [0, 'Chosen', 'Choisie'],
      [undefined, 'Chosen', 'Choisie'],
    ] as const)(`localizes assigned and pending counts in ${locale}: %s`, (count, en, fr) => {
      mocks.setLocale(locale);
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      const firstDish = headlineDish(state.schedule[0].plan)?.recipe;
      expect(firstDish).toBeTruthy();
      state.schedule[0] = {
        ...state.schedule[0],
        plan: mealPlan({ ...firstDish!, voteCount: count }),
      };
      state.schedule[1] = {
        ...state.schedule[1],
        plan: mealPlan({ ...firstDish!, voteCount: count === undefined ? undefined : 12 }),
        _isPending: true,
        _voteCount: count,
      };
      mocks.setWeekState({ ...state });
      view.rerender(<PlannerPage />);
      const notSaved = locale === 'fr' ? 'Pas encore enregistré' : 'Not saved yet';
      for (const index of [0, 1]) {
        const row = within(screen.getByTestId(`day-card-${index}`));
        const base = locale === 'fr' ? fr : en;
        const expected =
          index === 1 ? (count != null && count > 0 ? `${base} · ${notSaved}` : notSaved) : base;
        expect(row.getByTestId('vote-count').textContent).toBe(expected);
        expect(row.queryByTestId('change-recipe-button') !== null).toBe(index === 0);
      }
      expect(mocks.assignRecipe).not.toHaveBeenCalled();
    });
  }

  it.each([
    ['en', '2026-05-10', 'May 4 — 10', 'Mon', 'May'],
    ['fr', '2026-05-10', '4 — 10 mai', 'lun.', 'mai'],
    ['en', '2026-06-07', 'Jun 1 — 7', 'Mon', 'Jun'],
    ['fr', '2026-05-03', '27 avr. — 3 mai', 'lun.', 'avr.'],
  ] as const)('localizes planner dates in %s for %s', (locale, sunday, range, weekday, month) => {
    mocks.setLocale(locale);
    renderPlanner(0, sunday);
    expect(screen.getByRole('heading', { name: range })).toBeInTheDocument();
    const date = within(screen.getByTestId('day-card-0')).getByTestId('planner-date');
    expect(within(date).getByText(weekday)).toBeInTheDocument();
    expect(within(date).getByText(month)).toBeInTheDocument();
  });

  it.each(['en', 'fr'] as const)('uses localized readable planner labels in %s', (locale) => {
    mocks.setLocale(locale);
    renderPlanner(0);
    expect(screen.getByTestId('week-range')).toHaveTextContent(
      locale === 'fr' ? 'Cette semaine' : 'This week'
    );
    for (const action of screen.getAllByTestId('plan-meal-button')) {
      expect(action).toHaveAccessibleName(locale === 'fr' ? 'Planifier le souper' : 'Plan supper');
    }
  });

  it.each([-3, -1, 1, 3])('points the return control toward this week from offset %s', (offset) => {
    mocks.setSearchParams(`weekOffset=${offset}&view=family`);
    renderPlanner(0, '2026-05-17', offset);
    const button = screen.getByTestId('planner-this-week-pill');
    expect(button).toHaveAccessibleName('Back to this week');
    expect(button).toHaveAttribute('title', 'Back to this week');
    const arrow = button.querySelector('svg')!;
    expect(arrow).toHaveClass(offset < 0 ? 'lucide-chevron-right' : 'lucide-chevron-left');
    expect(arrow).toHaveAttribute('aria-hidden', 'true');
    expect(offset < 0 ? button.lastChild : button.firstChild).toBe(arrow);
    expect(button.textContent).toBe('Back to this week');
    fireEvent.click(button);
    expect(mocks.replace).toHaveBeenCalledWith('/planner?view=family');
  });

  it('follows the selected offset while retaining loaded dates, and hides at zero', () => {
    mocks.setSearchParams('weekOffset=1');
    const view = renderPlanner(0, '2026-05-17', 1);
    const retainedSchedule = mocks.getWeekState().schedule;
    expect(screen.getByTestId('planner-this-week-pill').firstChild).toHaveClass(
      'lucide-chevron-left'
    );
    mocks.setSearchParams('weekOffset=-2');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: -2 });
    view.rerender(<PlannerPage />);
    expect(mocks.getWeekState().schedule).toBe(retainedSchedule);
    expect(screen.getByTestId('planner-this-week-pill').lastChild).toHaveClass(
      'lucide-chevron-right'
    );
    mocks.setSearchParams('');
    mocks.setPlannerState({ ...mocks.getPlannerState(), currentWeekOffset: 0 });
    view.rerender(<PlannerPage />);
    expect(screen.queryByTestId('planner-this-week-pill')).not.toBeInTheDocument();
  });

  it('shows Ask the Family for a draft non-past week', () => {
    renderPlanner(0);

    const askBtn = screen.getByTestId('ask-family-cta');
    expect(askBtn).toBeInTheDocument();
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(screen.queryByTestId('nudge-family-cta')).not.toBeInTheDocument();
  });

  it('shows an explanatory error toast when Ask the Family fails with 409 or generic error', async () => {
    renderPlanner(0);

    mocks.openVoting.mockRejectedValueOnce(
      Object.assign(new Error('Failed to open voting'), { responseStatusCode: 409 })
    );
    fireEvent.click(screen.getByTestId('ask-family-cta'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'error',
        message:
          'Another week is already open for voting. Close it first to ask the family for this week.',
      })
    );

    mocks.addToast.mockClear();
    mocks.openVoting.mockRejectedValueOnce(new Error('Failed to open voting'));
    fireEvent.click(screen.getByTestId('ask-family-cta'));

    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'error',
        message: 'Could not open voting right now. Please try again.',
      })
    );
  });

  it('keeps fixed dates outside recipe surfaces and gives empty/non-cooking slots no handle', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[2] = {
      ...state.schedule[2],
      status: 3,
      plan: notCookingPlan({ kind: 'order_in' }),
    };
    view.rerender(<PlannerPage />);
    const row = screen.getByTestId('day-card-0');
    const date = within(row).getByTestId('planner-date');
    const content = within(row).getByTestId('planner-meal');
    expect(content).not.toContainElement(date);
    expect(within(content).getByTestId('planner-drag-handle')).toBeVisible();
    expect(
      within(screen.getByTestId('day-card-1')).queryByTestId('planner-drag-handle')
    ).toBeNull();
    expect(
      within(screen.getByTestId('day-card-2')).queryByTestId('planner-drag-handle')
    ).toBeNull();
  });

  it('renders seven empty days without a weekly progress indicator', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    mocks.setWeekState({
      ...state,
      schedule: state.schedule.map((day: any) => ({ ...day, plan: emptyPlan() })),
    });
    view.rerender(<PlannerPage />);
    expect(screen.getAllByTestId('plan-meal-button')).toHaveLength(7);
    expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
    expect(screen.getByTestId('ask-family-cta')).toBeInTheDocument();
  });

  it('does not offer the empty-day conversion on a legacy recipe-backed skipped day', () => {
    const view = renderPlanner(0);
    const state = mocks.getWeekState();
    state.schedule[0] = {
      ...state.schedule[0],
      status: 3,
      plan: mealPlan({ id: '11111111-1111-1111-1111-111111111111', name: 'Pasta', image: '' }),
    };
    view.rerender(<PlannerPage />);
    const day0 = within(screen.getByTestId('day-card-0'));
    expect(day0.queryByTestId('ordered-in-indicator')).not.toBeInTheDocument();
    fireEvent.click(day0.getByTestId('change-recipe-button'));
    expect(screen.getByTestId('mock-planning-pivot-sheet')).toHaveAttribute(
      'data-has-no-cooking',
      'false'
    );
  });

  it.each([0, 1, 2] as const)('allows the empty-day action in week state %s', (status) => {
    renderPlanner(status);
    fireEvent.click(within(screen.getByTestId('day-card-1')).getByTestId('plan-meal-button'));
    fireEvent.click(screen.getByTestId('mock-pivot-no-cooking'));
    expect(screen.getByTestId('non-cooking-sheet')).toHaveTextContent('Tuesday, May 12');
  });

  it.each(['order_in', 'eating_out', 'mystery', 'custom'] as const)(
    'renders the saved %s icon on the meal plan',
    (kind) => {
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      state.schedule[1] = {
        ...state.schedule[1],
        status: 3,
        plan: planFromNonCooking({ kind, customLabel: kind === 'custom' ? 'Family supper' : null }),
      };
      mocks.setWeekState({ ...state, schedule: [...state.schedule] });
      view.rerender(<PlannerPage />);
      const indicator = within(screen.getByTestId('day-card-1')).getByTestId(
        'ordered-in-indicator'
      );
      const iconClass =
        kind === 'custom'
          ? 'lucide-calendar-days'
          : kind === 'eating_out'
            ? 'lucide-utensils-crossed'
            : kind === 'mystery'
              ? 'lucide-sparkles'
              : 'lucide-shopping-bag';
      expect(indicator.querySelector(`.${iconClass}`)).not.toBeNull();
      expect(indicator).not.toHaveTextContent('🥡');
      expect(screen.queryByTestId('planned-count-badge')).not.toBeInTheDocument();
      if (kind === 'mystery') {
        expect(indicator).toHaveTextContent('We’ll figure out supper that day.');
        expect(indicator).not.toHaveTextContent('No cook tonight');
      } else {
        expect(indicator).not.toHaveTextContent('No cook tonight');
        expect(indicator).not.toHaveTextContent('We’ll figure out supper that day.');
      }
    }
  );

  it.each(['order_in', 'eating_out'] as const)(
    'shows the %s note beneath its preset heading',
    (kind) => {
      const view = renderPlanner(0);
      const state = mocks.getWeekState();
      state.schedule[1] = {
        ...state.schedule[1],
        status: 3,
        plan: notCookingPlan({ kind, customLabel: 'Try Luigi’s' }),
      };
      mocks.setWeekState({ ...state, schedule: [...state.schedule] });
      view.rerender(<PlannerPage />);
      const day = within(screen.getByTestId('day-card-1'));
      expect(day.getByTestId('non-cooking-indicator')).toHaveTextContent(
        kind === 'order_in' ? 'Take Out' : 'Eating out'
      );
      expect(day.getByTestId('non-cooking-note')).toHaveTextContent('Try Luigi’s');
      expect(day.getByTestId('ordered-in-indicator')).not.toHaveTextContent('No cook tonight');
    }
  );
});
