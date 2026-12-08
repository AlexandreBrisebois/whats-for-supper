import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  readQuickVotesSettings: vi.fn(),
  saveQuickVotesSettings: vi.fn(),
}));

vi.mock('@/lib/api/quick-votes', async () => {
  const actual =
    await vi.importActual<typeof import('@/lib/api/quick-votes')>('@/lib/api/quick-votes');
  return {
    ...actual,
    readQuickVotesSettings: (...args: unknown[]) => mocks.readQuickVotesSettings(...args),
    saveQuickVotesSettings: (...args: unknown[]) => mocks.saveQuickVotesSettings(...args),
  };
});

vi.mock('@/locales', () => ({
  t: (_key: string, fallback: string) => fallback,
}));

import { QuickVotesSettingsSection } from './QuickVotesSettingsSection';

describe('QuickVotesSettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: false, targetLikes: 16 });
    mocks.saveQuickVotesSettings.mockImplementation(async (next) => next);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('defaults switch to OFF and shows family scope inline without an accordion', async () => {
    render(<QuickVotesSettingsSection />);

    const toggle = await screen.findByTestId('quick-votes-switch');
    expect(toggle).toHaveAttribute('role', 'switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('quick-votes-target-input')).not.toBeInTheDocument();

    expect(screen.queryByTestId('quick-votes-how-it-works-toggle')).not.toBeInTheDocument();
    expect(screen.queryByTestId('quick-votes-how-it-works-body')).not.toBeInTheDocument();
    expect(screen.getByText(/Applies to everyone in the family\./i)).toBeVisible();
  });

  it('toggles ON, reveals numeric target (default 16) + min-h-12 steppers, and saves immediately', async () => {
    render(<QuickVotesSettingsSection />);

    const toggle = await screen.findByTestId('quick-votes-switch');
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 16,
      });
    });

    expect(toggle).toHaveAttribute('aria-checked', 'true');
    const input = screen.getByTestId('quick-votes-target-input');
    expect(input).toHaveValue(16);

    const decrease = screen.getByTestId('quick-votes-decrease');
    const increase = screen.getByTestId('quick-votes-increase');
    expect(decrease.className).toContain('min-h-12');
    expect(increase.className).toContain('min-h-12');
  });

  it('supports numbers above 18 with no upper cap and stepper adjustments', async () => {
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: true, targetLikes: 16 });
    render(<QuickVotesSettingsSection />);

    const input = await screen.findByTestId('quick-votes-target-input');
    fireEvent.click(screen.getByTestId('quick-votes-increase'));

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 17,
      });
    });

    fireEvent.change(input, { target: { value: '24' } });
    fireEvent.blur(input);

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 24,
      });
    });

    fireEvent.change(input, { target: { value: '100' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 100,
      });
    });
  });

  it('disables decrement at 1 and rejects < 1 or non-integer values inline without posting', async () => {
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: true, targetLikes: 1 });
    render(<QuickVotesSettingsSection />);

    const decrease = await screen.findByTestId('quick-votes-decrease');
    expect(decrease).toBeDisabled();

    const input = screen.getByTestId('quick-votes-target-input');
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.blur(input);

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toBeVisible();
    expect(mocks.saveQuickVotesSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '1.5' } });
    fireEvent.blur(input);

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(mocks.saveQuickVotesSettings).not.toHaveBeenCalled();

    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);

    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(mocks.saveQuickVotesSettings).not.toHaveBeenCalled();
  });

  it('shows inline Hearth recovery with Retry when loading fails', async () => {
    mocks.readQuickVotesSettings
      .mockRejectedValueOnce(new Error('Network down'))
      .mockResolvedValueOnce({ enabled: true, targetLikes: 12 });

    render(<QuickVotesSettingsSection />);

    const alert = await screen.findByRole('alert');
    expect(alert).toBeVisible();
    const retry = screen.getByTestId('quick-votes-retry');
    fireEvent.click(retry);

    await waitFor(() => {
      expect(screen.getByTestId('quick-votes-switch')).toHaveAttribute('aria-checked', 'true');
    });
    expect(screen.getByTestId('quick-votes-target-input')).toHaveValue(12);
  });

  it('preserves user intent and shows inline Retry when saving fails', async () => {
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: false, targetLikes: 16 });
    mocks.saveQuickVotesSettings
      .mockRejectedValueOnce(new Error('Save failed'))
      .mockResolvedValueOnce({ enabled: true, targetLikes: 16 });

    render(<QuickVotesSettingsSection />);

    const toggle = await screen.findByTestId('quick-votes-switch');
    fireEvent.click(toggle);

    const alert = await screen.findByRole('alert');
    expect(alert).toBeVisible();
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    const retry = screen.getByTestId('quick-votes-retry');
    await act(async () => {
      fireEvent.click(retry);
    });

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledTimes(2);
      expect(mocks.saveQuickVotesSettings).toHaveBeenLastCalledWith({
        enabled: true,
        targetLikes: 16,
      });
    });
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('quick-votes-retry')).not.toBeInTheDocument();
  });

  it('preserves typed targetLikes if switch save resolves while user is editing', async () => {
    let resolveSwitch!: (val: { enabled: boolean; targetLikes: number }) => void;
    mocks.saveQuickVotesSettings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSwitch = resolve;
          })
      )
      .mockImplementation(async (next) => next);

    render(<QuickVotesSettingsSection />);
    const toggle = await screen.findByTestId('quick-votes-switch');
    fireEvent.click(toggle);

    const input = screen.getByTestId('quick-votes-target-input');
    fireEvent.change(input, { target: { value: '24' } });

    await act(async () => {
      resolveSwitch({ enabled: true, targetLikes: 16 });
    });

    expect(input).toHaveValue(24);
    fireEvent.blur(input);

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenLastCalledWith({
        enabled: true,
        targetLikes: 24,
      });
    });
  });

  it('does not skip reverting targetLikes back to saved value while a different save is in-flight', async () => {
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: true, targetLikes: 16 });
    let resolveFirst!: (val: { enabled: boolean; targetLikes: number }) => void;
    let resolveSecond!: (val: { enabled: boolean; targetLikes: number }) => void;
    mocks.saveQuickVotesSettings
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveFirst = resolve;
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSecond = resolve;
          })
      );

    render(<QuickVotesSettingsSection />);
    const input = await screen.findByTestId('quick-votes-target-input');

    fireEvent.change(input, { target: { value: '24' } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 24,
      });
    });

    // Revert back to 16 while 24 is still in-flight
    fireEvent.change(input, { target: { value: '16' } });
    fireEvent.blur(input);
    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledTimes(2);
      expect(mocks.saveQuickVotesSettings).toHaveBeenLastCalledWith({
        enabled: true,
        targetLikes: 16,
      });
    });

    // Stale first response resolves before second; last-write-wins keeps 16
    await act(async () => {
      resolveFirst({ enabled: true, targetLikes: 24 });
    });
    expect(input).toHaveValue(16);

    await act(async () => {
      resolveSecond({ enabled: true, targetLikes: 16 });
    });
    expect(input).toHaveValue(16);
  });

  it('does not let input blur block stepper or switch clicks', async () => {
    mocks.readQuickVotesSettings.mockResolvedValue({ enabled: true, targetLikes: 16 });
    render(<QuickVotesSettingsSection />);

    const input = await screen.findByTestId('quick-votes-target-input');
    const increase = screen.getByTestId('quick-votes-increase');
    const toggle = screen.getByTestId('quick-votes-switch');

    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.blur(input, { relatedTarget: increase });
    fireEvent.click(increase);

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledTimes(1);
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledWith({
        enabled: true,
        targetLikes: 21,
      });
    });

    fireEvent.change(input, { target: { value: '22' } });
    fireEvent.blur(input, { relatedTarget: toggle });
    fireEvent.click(toggle);

    await waitFor(() => {
      expect(mocks.saveQuickVotesSettings).toHaveBeenCalledTimes(2);
      expect(mocks.saveQuickVotesSettings).toHaveBeenLastCalledWith({
        enabled: false,
        targetLikes: 22,
      });
    });
  });
});
