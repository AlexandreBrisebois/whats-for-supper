import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CapturePace } from '@/lib/api/settings';

const { readPace, savePace } = vi.hoisted(() => ({
  readPace: vi.fn<typeof import('@/lib/api/settings').readCapturePace>(),
  savePace: vi.fn<typeof import('@/lib/api/settings').saveCapturePace>(),
}));

vi.mock('@/lib/api/settings', () => ({
  readCapturePace: readPace,
  saveCapturePace: savePace,
}));

let mockLocale: 'en' | 'fr' = 'en';
vi.mock('@/locales', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/locales')>();
  return {
    ...actual,
    getLocale: () => mockLocale,
    t: (key: string, fallback: string) => actual.t(key, fallback, mockLocale),
  };
});

vi.mock('@/components/common/LocaleProvider', () => ({
  useLocale: () => ({ locale: mockLocale, setLocale: vi.fn() }),
}));

import { DemoModeProvider } from '@/components/demo/DemoModeProvider';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { CapturePaceSection } from './CapturePaceSection';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function renderSection() {
  return render(
    <DemoModeProvider>
      <CapturePaceSection />
    </DemoModeProvider>
  );
}

beforeEach(() => {
  mockLocale = 'en';
  readPace.mockReset().mockResolvedValue('fast');
  savePace.mockReset().mockImplementation(async (pace) => pace);
  useShellBootstrapStore.setState({
    status: 'ready',
    demoMode: false,
    error: null,
  });
});

describe('CapturePaceSection', () => {
  it('loads GET /api/settings/capture-pace and renders overnight switch ON with no Save button', async () => {
    const pending = deferred<CapturePace>();
    readPace.mockReturnValueOnce(pending.promise);

    renderSection();
    expect(screen.getByRole('heading', { name: 'Prepare recipes overnight' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Loading capture speed…');

    await act(async () => pending.resolve('economy'));

    const toggle = await screen.findByTestId('capture-pace-switch');
    expect(toggle).toHaveAttribute('role', 'switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByText(
        'On: new recipes are ready overnight (lower AI cost). Check “Need this tonight?” when adding a recipe to prepare it right away.'
      )
    ).toBeVisible();
    expect(screen.getByText('Regenerating a recipe photo always runs overnight.')).toBeVisible();
    expect(screen.queryByRole('button', { name: /^save$/i })).not.toBeInTheDocument();
  });

  it('shows role="alert" and Retry on failed initial load and reloads on Retry', async () => {
    readPace.mockRejectedValueOnce(new Error('Network error')).mockResolvedValueOnce('economy');

    renderSection();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't load capture speed. Try again.");

    fireEvent.click(screen.getByTestId('capture-pace-load-retry'));

    const toggle = await screen.findByTestId('capture-pace-switch');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    expect(readPace).toHaveBeenCalledTimes(2);
  });

  it('auto-saves immediately when toggling switch ON for overnight without a Save button', async () => {
    renderSection();
    const toggle = await screen.findByTestId('capture-pace-switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(toggle);

    await waitFor(() => expect(savePace).toHaveBeenCalledWith('economy'));
    expect(screen.getByTestId('capture-pace-switch')).toHaveAttribute('aria-checked', 'true');
    expect(
      screen.getByText(
        'On: new recipes are ready overnight (lower AI cost). Check “Need this tonight?” when adding a recipe to prepare it right away.'
      )
    ).toBeVisible();
  });

  it('keeps the last choice on rapid taps and ignores late or failed older responses', async () => {
    const first = deferred<CapturePace>();
    const second = deferred<CapturePace>();
    savePace.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    renderSection();
    const toggle = await screen.findByTestId('capture-pace-switch');

    fireEvent.click(toggle);
    fireEvent.click(toggle);

    await act(async () => second.resolve('fast'));
    expect(screen.getByTestId('capture-pace-switch')).toHaveAttribute('aria-checked', 'false');

    await act(async () => first.reject(new Error('Stale failure')));
    expect(screen.getByTestId('capture-pace-switch')).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reverts to last saved choice on save failure and retries the failed choice', async () => {
    savePace.mockRejectedValueOnce(new Error('Save failed')).mockResolvedValueOnce('economy');

    renderSection();
    const toggle = await screen.findByTestId('capture-pace-switch');

    fireEvent.click(toggle);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't save capture speed. Try again.");
    expect(screen.getByTestId('capture-pace-switch')).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(screen.getByTestId('capture-pace-save-retry'));

    await waitFor(() => expect(savePace).toHaveBeenCalledTimes(2));
    expect(savePace).toHaveBeenLastCalledWith('economy');
    expect(screen.getByTestId('capture-pace-switch')).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays usable in Demo Mode with an honesty note and is not gated by DemoAiActionGate', async () => {
    useShellBootstrapStore.setState({
      status: 'ready',
      demoMode: true,
      error: null,
    });

    renderSection();
    const toggle = await screen.findByTestId('capture-pace-switch');
    expect(toggle).toBeEnabled();
    expect(screen.queryByTestId('demo-ai-unavailable')).not.toBeInTheDocument();
    expect(screen.getByText('Demo mode active')).toBeVisible();
    expect(
      screen.getByText(
        'AI preparation is off in Demo mode. Your choice is saved for when live mode is active.'
      )
    ).toBeVisible();

    fireEvent.click(toggle);
    await waitFor(() => expect(savePace).toHaveBeenCalledWith('economy'));
  });

  it('renders natural French copy when locale is fr', async () => {
    mockLocale = 'fr';
    useShellBootstrapStore.setState({
      status: 'ready',
      demoMode: true,
      error: null,
    });

    renderSection();
    const toggle = await screen.findByTestId('capture-pace-switch');
    expect(toggle).toHaveAttribute('aria-checked', 'false');

    expect(
      screen.getByRole('heading', { name: 'Préparer les recettes durant la nuit' })
    ).toBeVisible();
    expect(screen.getByText('Mode démo actif')).toBeVisible();
  });
});
