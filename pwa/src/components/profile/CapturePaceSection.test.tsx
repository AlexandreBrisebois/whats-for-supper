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
  it('loads GET /api/settings/capture-pace and renders No rush selected with no Save button', async () => {
    const pending = deferred<CapturePace>();
    readPace.mockReturnValueOnce(pending.promise);

    renderSection();
    expect(screen.getByRole('heading', { name: 'Capture speed' })).toBeVisible();
    expect(screen.getByRole('status')).toHaveTextContent('Loading capture speed…');

    await act(async () => pending.resolve('economy'));

    const fastBtn = await screen.findByTestId('capture-pace-fast');
    const economyBtn = screen.getByTestId('capture-pace-economy');

    expect(economyBtn).toHaveAttribute('aria-pressed', 'true');
    expect(fastBtn).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByText(
        'Ready overnight (lower AI cost). You can uncheck No rush when adding a recipe.'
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

    const economyBtn = await screen.findByTestId('capture-pace-economy');
    expect(economyBtn).toHaveAttribute('aria-pressed', 'true');
    expect(readPace).toHaveBeenCalledTimes(2);
  });

  it('auto-saves immediately when tapping No rush without a Save button', async () => {
    renderSection();
    await screen.findByTestId('capture-pace-fast');

    fireEvent.click(screen.getByTestId('capture-pace-economy'));

    await waitFor(() => expect(savePace).toHaveBeenCalledWith('economy'));
    expect(screen.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'false');
    expect(
      screen.getByText(
        'Ready overnight (lower AI cost). You can uncheck No rush when adding a recipe.'
      )
    ).toBeVisible();
  });

  it('keeps the last choice on rapid taps and ignores late or failed older responses', async () => {
    const first = deferred<CapturePace>();
    const second = deferred<CapturePace>();
    savePace.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);

    renderSection();
    await screen.findByTestId('capture-pace-fast');

    fireEvent.click(screen.getByTestId('capture-pace-economy'));
    fireEvent.click(screen.getByTestId('capture-pace-fast'));

    await act(async () => second.resolve('fast'));
    expect(screen.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');

    await act(async () => first.reject(new Error('Stale failure')));
    expect(screen.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reverts to last saved choice on save failure and retries the failed choice', async () => {
    savePace.mockRejectedValueOnce(new Error('Save failed')).mockResolvedValueOnce('economy');

    renderSection();
    await screen.findByTestId('capture-pace-fast');

    fireEvent.click(screen.getByTestId('capture-pace-economy'));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent("Couldn't save capture speed. Try again.");
    expect(screen.getByTestId('capture-pace-fast')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(screen.getByTestId('capture-pace-save-retry'));

    await waitFor(() => expect(savePace).toHaveBeenCalledTimes(2));
    expect(savePace).toHaveBeenLastCalledWith('economy');
    expect(screen.getByTestId('capture-pace-economy')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('stays usable in Demo Mode with an honesty note and is not gated by DemoAiActionGate', async () => {
    useShellBootstrapStore.setState({
      status: 'ready',
      demoMode: true,
      error: null,
    });

    renderSection();
    const economyBtn = await screen.findByTestId('capture-pace-economy');
    expect(economyBtn).toBeEnabled();
    expect(screen.queryByTestId('demo-ai-unavailable')).not.toBeInTheDocument();
    expect(screen.getByText('Demo mode active')).toBeVisible();
    expect(
      screen.getByText(
        'AI preparation is off in Demo mode. Your choice is saved for when live mode is active.'
      )
    ).toBeVisible();

    fireEvent.click(economyBtn);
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
    await screen.findByTestId('capture-pace-fast');

    expect(screen.getByRole('heading', { name: 'Vitesse d’ajout' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Rapide' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Sans presse' })).toBeVisible();
    expect(screen.getByText('Mode démo actif')).toBeVisible();
  });
});
