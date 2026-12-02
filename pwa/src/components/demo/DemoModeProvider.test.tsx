import { render, screen, waitFor, fireEvent, act } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetShellBootstrapForTests,
  useShellBootstrapStore,
} from '@/components/AppShellBootstrap';
import { DemoModeProvider, useDemoMode } from './DemoModeProvider';

const health = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/api-client', () => ({ apiClient: { api: { health: { get: health } } } }));

function Probe() {
  const state = useDemoMode();
  return (
    <button onClick={state.retry}>
      {state.error ? 'retry' : state.mode === null ? 'checking' : state.mode ? 'demo' : 'normal'}
    </button>
  );
}

describe('API demo mode discovery', () => {
  beforeEach(() => {
    health.mockReset();
    resetShellBootstrapForTests();
  });

  it('stays fail-closed while shell bootstrap is loading and adopts bootstrap demoMode without calling /api/health', async () => {
    useShellBootstrapStore.setState({
      status: 'loading',
      demoMode: null,
      settled: false,
      error: null,
    });

    render(
      <DemoModeProvider>
        <Probe />
        <Probe />
      </DemoModeProvider>
    );

    expect(screen.getAllByText('checking')).toHaveLength(2);
    expect(health).not.toHaveBeenCalled();

    act(() => {
      useShellBootstrapStore.setState({
        status: 'ready',
        demoMode: true,
        settled: true,
        error: null,
      });
    });

    await waitFor(() => expect(screen.getAllByText('demo')).toHaveLength(2));
    expect(health).not.toHaveBeenCalled();
  });

  it('falls back to /api/health when bootstrap is idle or errored and permits explicit retry', async () => {
    health.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ demoMode: false });
    render(
      <DemoModeProvider>
        <Probe />
      </DemoModeProvider>
    );
    fireEvent.click(await screen.findByText('retry'));
    expect(await screen.findByText('normal')).toBeInTheDocument();
    expect(health).toHaveBeenCalledTimes(2);
  });
});
