import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PlannerPage,
  RESULT_TRUST_RECEIPT as receipt,
  expectNoWrites as noWrites,
  makeSchedule,
  mocks,
  rememberResult as remember,
  renderPlanner,
  resetPlannerResultTrustTestState,
} from './page.test-helpers';

describe('Planner result trust', () => {
  beforeEach(resetPlannerResultTrustTestState);
  it('does not invent confirmation or emphasis from a success query alone', async () => {
    renderPlanner(0);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(mocks.getSchedule).not.toHaveBeenCalled();
    noWrites();
  });
  it('ignores an incoherent receipt whose date differs from its week and index', async () => {
    remember({ date: '2026-05-12' });
    renderPlanner(0);
    await act(async () => {});
    expect(mocks.getSchedule).not.toHaveBeenCalled();
    expect(mocks.addToast).not.toHaveBeenCalled();
  });
  it('reads authoritative state then confirms once transiently, retiring old URL/reload receipts', async () => {
    remember();
    const view = renderPlanner(0);
    await waitFor(() => expect(mocks.getSchedule).toHaveBeenCalledWith(0, '2026-05-11', true));
    await waitFor(() =>
      expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).toHaveClass(
        'ring-4'
      )
    );
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(mocks.applySnapshot).toHaveBeenCalledWith(
      expect.objectContaining({ days: makeSchedule('2026-05-17') })
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      behavior: 'auto',
      block: 'center',
    });
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-11',
      { scroll: false }
    );
    view.rerender(<PlannerPage />);
    view.unmount();
    renderPlanner(0);
    await act(async () => {});
    expect(mocks.addToast).not.toHaveBeenCalled();
    expect(mocks.getSchedule).toHaveBeenCalledTimes(1);
    noWrites();
  });
  it('fades the planning highlight ring after about three seconds, then removes it', async () => {
    remember();
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const meal = () => within(screen.getByTestId('day-card-0')).getByTestId('planner-meal');
    await waitFor(() => expect(meal()).toHaveClass('ring-4', 'ring-sage'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2000);
    });
    expect(meal()).toHaveClass('ring-4', 'ring-sage');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(meal()).toHaveClass('ring-transparent', 'transition-shadow');
    expect(meal()).not.toHaveClass('ring-sage');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600);
    });
    expect(meal()).not.toHaveClass('ring-4');
    expect(meal()).not.toHaveClass('ring-transparent');
  });
  it('removes the planning highlight ring without a transition under reduced motion', async () => {
    remember();
    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    const meal = () => within(screen.getByTestId('day-card-0')).getByTestId('planner-meal');
    await waitFor(() => expect(meal()).toHaveClass('ring-4', 'ring-sage'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2800);
    });
    expect(meal()).toHaveClass('ring-sage');
    expect(meal()).not.toHaveClass('ring-transparent');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(meal()).not.toHaveClass('ring-4');
  });
  it('keeps a replacement receipt after the highlight ring has faded', async () => {
    remember({
      original: {
        action: 'next_week',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-25',
        spillover: true,
      },
    });
    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderPlanner(0);
    await screen.findByTestId('planner-planning-confirmation');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3500);
    });
    expect(within(screen.getByTestId('day-card-0')).getByTestId('planner-meal')).not.toHaveClass(
      'ring-4'
    );
    expect(screen.getByTestId('planner-planning-confirmation')).toBeInTheDocument();
  });
  it('keeps replacement spillover readable without Refresh until keyboard dismissal, then prevents replay', async () => {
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
      'The following week was full. Lasagna moved to Monday, May 25.'
    );
    expect(screen.getByTestId('planner-planning-confirmation')).toHaveTextContent(
      'Pasta Carbonara'
    );
    expect(screen.queryByTestId('planner-confirmation-refresh')).not.toBeInTheDocument();
    expect(mocks.addToast).not.toHaveBeenCalled();
    const dismiss = screen.getByTestId('planner-confirmation-dismiss');
    expect(dismiss).toHaveAccessibleName('Close');
    fireEvent.click(dismiss);
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    view.unmount();
    renderPlanner(0);
    await act(async () => {});
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    noWrites();
  });
  it('shows a routine drop replacement as a concise toast without an inline banner', async () => {
    remember({ original: { action: 'drop', recipeName: 'Lasagna', sourceDate: receipt.date } });
    renderPlanner(0);
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Lasagna was removed from Monday, May 11. The recipe remains in your library.',
      })
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    expect(mocks.replace).toHaveBeenCalledWith(
      '/planner?dayIndex=0&weekOffset=0&referenceWeekStartDate=2026-05-11',
      { scroll: false }
    );
    noWrites();
  });
  it('shows a same-week replacement move as a concise toast without repeating the new plan', async () => {
    remember({
      original: {
        action: 'tomorrow',
        recipeName: 'Lasagna',
        sourceDate: receipt.date,
        destinationDate: '2026-05-12',
      },
    });
    renderPlanner(0);
    await waitFor(() =>
      expect(mocks.addToast).toHaveBeenCalledWith({
        type: 'success',
        message: 'Lasagna moved to Tuesday, May 12.',
      })
    );
    expect(screen.queryByTestId('planner-planning-confirmation')).not.toBeInTheDocument();
    expect(sessionStorage.getItem('wfs.planning-result')).toBeNull();
    noWrites();
  });
});
