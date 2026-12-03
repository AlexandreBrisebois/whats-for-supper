import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  resetShellBootstrapForTests,
  useShellBootstrapStore,
} from '@/components/AppShellBootstrap';
import { useFamilyStore } from '@/store/familyStore';
import { useFeatureFlagStore } from '@/store/featureFlagStore';
import { FeatureFlagProvider } from './FeatureFlagProvider';

const getFeatureFlagsMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/featureFlags', () => ({
  getFeatureFlags: getFeatureFlagsMock,
  updateFeatureFlag: vi.fn(),
}));

describe('FeatureFlagProvider', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetShellBootstrapForTests();
    useFamilyStore.setState({ selectedFamilyMemberId: 'member-alex' });
    useFeatureFlagStore.setState({
      memberId: null,
      hydrated: false,
      flags: {},
      loading: false,
      error: null,
      pending: {},
      mutationErrors: {},
    });
  });

  it('skips mount fetch when shell bootstrap already hydrated flags for the selected member, and refreshes on mid-session member switch', async () => {
    useShellBootstrapStore.setState({
      status: 'ready',
      demoMode: false,
      settled: true,
      error: null,
    });
    useFeatureFlagStore
      .getState()
      .hydrate('member-alex', [
        { key: 'pass-the-phone', enabled: true, mode: 'opt-in', memberEnabled: true },
      ]);

    render(
      <FeatureFlagProvider>
        <div>Shell</div>
      </FeatureFlagProvider>
    );

    await Promise.resolve();
    expect(getFeatureFlagsMock).not.toHaveBeenCalled();

    getFeatureFlagsMock.mockResolvedValueOnce([
      { key: 'pass-the-phone', enabled: false, mode: 'opt-in', memberEnabled: false },
    ]);

    await act(async () => {
      useFamilyStore.setState({ selectedFamilyMemberId: 'member-jordan' });
    });

    await waitFor(() => expect(getFeatureFlagsMock).toHaveBeenCalledTimes(1));
    expect(useFeatureFlagStore.getState().memberId).toBe('member-jordan');
    expect(useFeatureFlagStore.getState().flags['pass-the-phone']?.enabled).toBe(false);
  });

  it('waits without fetching while shell bootstrap is still loading', async () => {
    useShellBootstrapStore.setState({
      status: 'loading',
      demoMode: null,
      settled: false,
      error: null,
    });

    render(
      <FeatureFlagProvider>
        <div>Shell</div>
      </FeatureFlagProvider>
    );

    await Promise.resolve();
    expect(getFeatureFlagsMock).not.toHaveBeenCalled();
  });
});
