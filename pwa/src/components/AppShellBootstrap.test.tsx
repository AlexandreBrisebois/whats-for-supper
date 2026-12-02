import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { builders } from '@/testing/builders';
import { MOCK_IDS } from '@/testing/mock-ids';
import { demoSession } from '@/lib/api/demo-session';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useFeatureFlagStore } from '@/store/featureFlagStore';
import { useTodayStore } from '@/store/todayStore';
import { useWeekStore } from '@/store/weekStore';
import {
  AppShellBootstrap,
  resetShellBootstrapForTests,
  runShellBootstrap,
  useShellBootstrapStore,
} from './AppShellBootstrap';

const bootstrapGetMock = vi.hoisted(() => vi.fn());

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      bootstrap: {
        get: bootstrapGetMock,
      },
    },
  },
}));

describe('AppShellBootstrap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetShellBootstrapForTests();
    demoSession.generation = null;
    demoSession.resetRequired = false;
    useFamilyStore.setState({
      familyMembers: [],
      selectedFamilyMemberId: MOCK_IDS.MEMBER_ALEX,
      hasLoaded: false,
      isLoading: false,
      activeGoto: null,
      activeGotoChecked: false,
    });
    useFeatureFlagStore.setState({
      memberId: null,
      hydrated: false,
      flags: {},
      loading: false,
      error: null,
    });
    useDiscoveryStore.setState({
      session: null,
      sessionStatus: 'unknown',
      hasPendingCards: false,
    });
    useCaptureStore.setState({
      activityItems: [],
      activityLoaded: false,
      activityLoading: false,
    });
    useTodayStore.setState({
      calendar: null,
      calendarAnchor: null,
      currentRecipe: null,
      status: 0,
      isLoading: false,
    });
    useWeekStore.setState({
      calendar: null,
      weekStartDate: null,
      weekOffset: 0,
      schedule: [],
      isLoading: false,
      lastSyncedAt: null,
    });
  });

  it('coalesces concurrent mounts into a single GET /api/bootstrap and hydrates all shell stores', async () => {
    const week0 = builders.scheduleDays(0);
    const session = builders.votingSession({
      phase: 'collecting',
      roundId: MOCK_IDS.VOTING_ROUND as any,
      weekStartDate: '2026-05-04' as any,
      requiredSlots: 3,
      coveredSlots: 1,
      candidateCount: 1,
      smartDefaults: { preSelectedRecipes: [], openSlots: [{ dayIndex: 0 }] },
      pendingDiscoveryMemberIds: [MOCK_IDS.MEMBER_ALEX as any],
    });
    bootstrapGetMock.mockResolvedValue({
      data: {
        currentMemberId: MOCK_IDS.MEMBER_ALEX,
        familyMembers: [
          builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex' }),
          builders.familyMember({ id: MOCK_IDS.MEMBER_JORDAN, name: 'Jordan' }),
        ],
        featureFlags: [
          { key: 'pass-the-phone', enabled: true, mode: 'opt-in', memberEnabled: true },
        ],
        demoMode: true,
        currentWeek: week0,
        votingSession: session,
        captureActivity: [
          {
            id: 'act-1',
            workflowInstanceId: 'wf-1',
            recipeId: MOCK_IDS.RECIPE_LASAGNA,
            stage: 'preparing',
            title: 'Lasagna',
            retryCount: 0,
            isReady: false,
            isSuspectedDuplicate: false,
            updatedAt: new Date('2026-05-04T12:00:00Z'),
          },
        ],
        activeGoto: {
          recipeId: MOCK_IDS.RECIPE_LASAGNA,
          description: 'Family GOTO',
          status: 'ready',
        },
      },
    });

    render(
      <>
        <AppShellBootstrap />
        <AppShellBootstrap />
      </>
    );

    await waitFor(() => expect(useShellBootstrapStore.getState().status).toBe('ready'));

    expect(bootstrapGetMock).toHaveBeenCalledTimes(1);
    expect(useShellBootstrapStore.getState().demoMode).toBe(true);
    expect(useFamilyStore.getState().hasLoaded).toBe(true);
    expect(useFamilyStore.getState().familyMembers).toHaveLength(2);
    expect(useFamilyStore.getState().activeGoto?.recipeId).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(useFamilyStore.getState().activeGotoChecked).toBe(true);
    expect(useFeatureFlagStore.getState().hydrated).toBe(true);
    expect(useFeatureFlagStore.getState().flags['pass-the-phone']?.enabled).toBe(true);
    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([
      MOCK_IDS.MEMBER_ALEX,
    ]);
    expect(useCaptureStore.getState().activityItems).toHaveLength(1);
    expect(useTodayStore.getState().calendar?.today).toBe('2026-05-04');
    expect(useTodayStore.getState().calendarIsFresh()).toBe(true);
    expect(useWeekStore.getState().weekOffset).toBe(0);
    expect(useWeekStore.getState().schedule).toHaveLength(7);
  });

  it('does not override weekStore when weekOffset is nonzero', async () => {
    useWeekStore.setState({ weekOffset: 2, weekStartDate: '2026-05-18' });
    bootstrapGetMock.mockResolvedValue({
      data: {
        currentMemberId: MOCK_IDS.MEMBER_ALEX,
        familyMembers: [builders.familyMember({ id: MOCK_IDS.MEMBER_ALEX, name: 'Alex' })],
        featureFlags: [],
        demoMode: false,
        currentWeek: builders.scheduleDays(0),
        votingSession: builders.votingSession(),
        captureActivity: [],
        activeGoto: null,
      },
    });

    await runShellBootstrap();

    expect(useWeekStore.getState().weekOffset).toBe(2);
    expect(useWeekStore.getState().weekStartDate).toBe('2026-05-18');
    expect(useTodayStore.getState().calendar?.today).toBe('2026-05-04');
  });

  it('recovers cleanly on 503 or transient bootstrap failure', async () => {
    bootstrapGetMock.mockRejectedValueOnce(new Error('503 Service Unavailable'));

    await runShellBootstrap();

    expect(useShellBootstrapStore.getState().status).toBe('error');
    expect(useShellBootstrapStore.getState().settled).toBe(true);
    expect(useFamilyStore.getState().isLoading).toBe(false);
    expect(useTodayStore.getState().isLoading).toBe(false);
    expect(useWeekStore.getState().isLoading).toBe(false);
  });

  it('observes X-Demo-Generation through demoFetch when bootstrap responds', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ data: {} }), {
        status: 200,
        headers: { 'X-Demo-Generation': MOCK_IDS.RECIPE_LASAGNA },
      })
    );
    const { DemoRequestSession } = await import('@/lib/api/demo-session');
    const session = new DemoRequestSession(fetchMock as unknown as typeof fetch, '/api/health');

    await session.fetch('/api/bootstrap');

    expect(session.generation).toBe(MOCK_IDS.RECIPE_LASAGNA);
    expect(session.resetRequired).toBe(false);
  });
});
