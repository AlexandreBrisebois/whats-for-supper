import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSearchPromotionStore } from '@/store/searchPromotionStore';
import { useFamilyStore } from '@/store/familyStore';
import { useHeroMediaStore } from '@/store/heroMediaStore';
import { demoSession } from '@/lib/api/demo-session';

const mockApplySnapshot = vi.fn();
const mockApplySlotUpdate = vi.fn();
const mockApplyVoteUpdate = vi.fn();
const mockApplySmartDefaultsUpdate = vi.fn();
const mockInvalidateFillTheGap = vi.fn();
const mockInvalidateAllSuggestions = vi.fn();
const mockDiscoveryApplyVoteUpdate = vi.fn();
const mockApplySession = vi.fn();
const mockRefreshSession = vi.fn().mockResolvedValue(undefined);
const mockSetConnected = vi.fn();
const mockMarkPendingDiscoveryMembers = vi.fn();
const mockMarkReady = vi.fn();
const mockGetCaptureActivity = vi.fn();
const mockGetVotingSession = vi.fn();
const mockApplyGroceryExtrasUpdate = vi.fn();
const mockApplyGrocerySnapshot = vi.fn();
const mockRefreshGroceries = vi.fn().mockResolvedValue(undefined);
const mockResetRevisionBaseline = vi.fn();

let mockSession: { phase: string; weekStartDate: string | null } | null = null;
let mockWeekOffset = 0;
let mockWeekStartDate = '2025-01-13';
let mockCalendar = {
  timeZone: 'UTC',
  capturedAtUtc: '2025-01-15T12:00:00Z',
  today: '2025-01-15',
  currentWeekStartDate: '2025-01-13',
  referenceWeekStartDate: '2025-01-13',
  nextDayAtUtc: '2025-01-16T00:00:00Z',
};
const mockWeekSync = vi.fn().mockResolvedValue(undefined);
const mockInvalidateCalendar = vi.fn();

const mockGetPending = vi.fn<
  () => { recipeId: string; name?: string; submittedAt: number } | undefined
>(() => undefined);
const mockRemovePending = vi.fn();
const mockCaptureHydrate = vi.fn().mockResolvedValue(undefined);

const mockPushNotification = vi.fn();

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    setState: vi.fn(),
    getState: () => ({
      weekOffset: mockWeekOffset,
      weekStartDate: mockWeekStartDate,
      calendar: mockCalendar,
      acceptedRevision: 0,
      demoGeneration: null,
      sync: mockWeekSync,
      syncToday: mockWeekSync,
      invalidateCalendar: mockInvalidateCalendar,
      resetRevisionBaseline: mockResetRevisionBaseline,
      applySnapshot: mockApplySnapshot,
      applySlotUpdate: mockApplySlotUpdate,
      applyVoteUpdate: mockApplyVoteUpdate,
      applySmartDefaultsUpdate: mockApplySmartDefaultsUpdate,
      applyGroceryExtrasUpdate: mockApplyGroceryExtrasUpdate,
      applyGrocerySnapshot: mockApplyGrocerySnapshot,
      refreshGroceries: mockRefreshGroceries,
    }),
  },
}));

vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: {
    getState: () => ({
      invalidateFillTheGap: mockInvalidateFillTheGap,
      invalidateAllSuggestions: mockInvalidateAllSuggestions,
      applyVoteUpdate: mockDiscoveryApplyVoteUpdate,
      session: mockSession,
      applySession: mockApplySession,
      refreshSession: mockRefreshSession,
      setConnected: mockSetConnected,
      markPendingDiscoveryMembers: mockMarkPendingDiscoveryMembers,
    }),
  },
}));

vi.mock('@/lib/api/captures', () => ({
  getCaptureActivity: (...args: unknown[]) => mockGetCaptureActivity(...args),
}));

vi.mock('@/lib/api/discovery', () => ({
  getVotingSession: (...args: unknown[]) => mockGetVotingSession(...args),
}));

vi.mock('@/store/gotoStore', () => ({
  useGotoStore: {
    getState: () => ({
      markReady: mockMarkReady,
    }),
  },
}));

vi.mock('@/store/captureStore', () => ({
  useCaptureStore: {
    getState: () => ({
      getPending: mockGetPending,
      removePending: mockRemovePending,
      hydrate: mockCaptureHydrate,
    }),
  },
}));

vi.mock('@/store/libraryStore', () => ({
  useLibraryStore: {
    getState: () => ({
      pushNotification: mockPushNotification,
    }),
  },
}));

import { useScheduleStream } from './useScheduleStream';

type EventHandler = (event: MessageEvent) => void;

class MockEventSource {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSED = 2;
  static instances: MockEventSource[] = [];
  static throwOnConstruct = false;

  url: string;
  withCredentials: boolean;
  readyState = MockEventSource.OPEN;
  onopen: (() => void) | null = null;
  onerror: ((e?: unknown) => void) | null = null;

  private listeners: Map<string, EventHandler[]> = new Map();

  constructor(url: string, options?: { withCredentials?: boolean }) {
    if (MockEventSource.throwOnConstruct) {
      throw new Error('construct failed');
    }
    this.url = url;
    this.withCredentials = options?.withCredentials ?? false;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, handler: EventHandler) {
    const existing = this.listeners.get(type) ?? [];
    this.listeners.set(type, [...existing, handler]);
  }

  emit(type: string, data: unknown) {
    const handlers = this.listeners.get(type) ?? [];
    const event = { data: JSON.stringify(data) } as MessageEvent;
    handlers.forEach((h) => h(event));
  }

  close = vi.fn();
}

let originalEventSource: typeof EventSource;

beforeEach(() => {
  originalEventSource = global.EventSource;
  // @ts-expect-error — replacing with mock
  global.EventSource = MockEventSource;
  MockEventSource.instances = [];
  MockEventSource.throwOnConstruct = false;
  mockSession = null;
  mockWeekOffset = 0;
  mockWeekStartDate = '2025-01-13';
  mockCalendar = {
    timeZone: 'UTC',
    capturedAtUtc: '2025-01-15T12:00:00Z',
    today: '2025-01-15',
    currentWeekStartDate: '2025-01-13',
    referenceWeekStartDate: '2025-01-13',
    nextDayAtUtc: '2025-01-16T00:00:00Z',
  };
  vi.clearAllMocks();
  useFamilyStore.setState({ selectedFamilyMemberId: 'member-1' });
  useSearchPromotionStore.getState().reset();
});

afterEach(() => {
  vi.useRealTimers();
  global.EventSource = originalEventSource;
  delete process.env.NEXT_PUBLIC_API_BASE_URL;
});

function setupHook(baseUrl = 'http://localhost:5000') {
  process.env.NEXT_PUBLIC_API_BASE_URL = baseUrl;
  const result = renderHook(() => useScheduleStream());
  const source = MockEventSource.instances[0];
  if (!source) {
    throw new Error('Expected MockEventSource instance to be created');
  }
  return { result, source };
}

describe('URL resolution', () => {
  it('uses relative /api/stream when NEXT_PUBLIC_API_BASE_URL is undefined', () => {
    delete process.env.NEXT_PUBLIC_API_BASE_URL;

    renderHook(() => useScheduleStream());

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]?.url).toBe('/api/stream');
  });

  it('uses relative /api/stream when NEXT_PUBLIC_API_BASE_URL is empty string', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = '';

    renderHook(() => useScheduleStream());

    expect(MockEventSource.instances).toHaveLength(1);
    expect(MockEventSource.instances[0]?.url).toBe('/api/stream');
  });

  it('creates EventSource with correct absolute URL when base URL is set', () => {
    const { source } = setupHook('http://localhost:5000');

    expect(source).toBeDefined();
    expect(source.url).toBe('http://localhost:5000/api/stream');
  });

  it('creates EventSource with withCredentials: true', () => {
    const { source } = setupHook('https://api.example.com');

    expect(source.withCredentials).toBe(true);
  });
});

describe('connected event', () => {
  it('calls applySnapshot on weekStore with the schedule', () => {
    const { source } = setupHook();

    const schedule = { days: [{ date: '2025-01-15' }] };
    source.emit('connected', { schedule });

    expect(mockApplySnapshot).toHaveBeenCalledWith(schedule);
  });

  it('refreshes the selected week after the document becomes visible', () => {
    setupHook();
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    document.dispatchEvent(new Event('visibilitychange'));

    expect(mockInvalidateCalendar).toHaveBeenCalled();
    expect(mockWeekSync).toHaveBeenCalled();
  });

  it('updates pinned current week and refreshes the selected next-week view when reconnect supplies current week', () => {
    mockWeekOffset = 1;
    mockWeekStartDate = '2025-01-20';
    const { source } = setupHook();
    const schedule = { weekStartDate: '2025-01-13', days: [] };

    source.emit('connected', { schedule });

    expect(mockApplySnapshot).toHaveBeenCalledWith(schedule);
    expect(mockWeekSync).toHaveBeenCalled();
  });

  it('resets acceptedRevision baseline on demo_reset', () => {
    const { source } = setupHook();
    source.emit('demo_reset', { generation: 'gen-reset-2' });
    expect(mockResetRevisionBaseline).toHaveBeenCalledWith('gen-reset-2');
  });
});

describe('slot_updated event', () => {
  it('invalidates the Search-only promotion generation', () => {
    const { source } = setupHook();

    source.emit('slot_updated', { date: '2026-09-20', plan: { kind: 'empty' }, status: 0 });

    expect(useSearchPromotionStore.getState().version).toBe(1);
  });

  it('forwards slot_updated payload (including plan, occurrenceId, and revision) to applySlotUpdate', () => {
    const { source } = setupHook();
    const plan = {
      kind: 'notCooking',
      notCooking: { kind: 'custom', customLabel: 'Birthday supper' },
    };

    source.emit('slot_updated', {
      date: '2025-01-20',
      plan,
      status: 3,
      occurrenceId: 'occ-1',
      revision: 10,
    });

    expect(mockApplySlotUpdate).toHaveBeenCalledWith({
      date: '2025-01-20',
      plan,
      status: 3,
      occurrenceId: 'occ-1',
      revision: 10,
    });
  });
});

describe('week_updated event', () => {
  it('calls applySnapshot on weekStore with the revisioned schedule', () => {
    const { source } = setupHook();

    const schedule = { days: [], status: 2, revision: 12 };
    source.emit('week_updated', { schedule });

    expect(mockApplySnapshot).toHaveBeenCalledWith(schedule);
  });
});

describe('vote_updated event', () => {
  it('calls applyVoteUpdate on weekStore with recipeId and voteCount', () => {
    const { source } = setupHook();

    source.emit('vote_updated', { recipeId: 'recipe-abc', voteCount: 3 });

    expect(mockApplyVoteUpdate).toHaveBeenCalledWith({
      recipeId: 'recipe-abc',
      voteCount: 3,
    });
  });

  it('also calls applyVoteUpdate on discoveryStore with recipeId and voteCount', () => {
    const { source } = setupHook();

    source.emit('vote_updated', { recipeId: 'recipe-abc', voteCount: 3 });

    expect(mockDiscoveryApplyVoteUpdate).toHaveBeenCalledWith({
      recipeId: 'recipe-abc',
      voteCount: 3,
    });
  });
});

describe('smart_defaults_updated event', () => {
  it('calls applySmartDefaultsUpdate on weekStore with defaults for current week', () => {
    const { source } = setupHook();

    const defaults = {
      weekOffset: 0,
      weekStartDate: '2025-01-13',
      preSelectedRecipes: [{ dayIndex: 0, recipeId: 'r1' }],
    };
    source.emit('smart_defaults_updated', { defaults });

    expect(mockApplySmartDefaultsUpdate).toHaveBeenCalledWith(defaults);
  });

  it('ignores smart defaults for a different weekOffset', () => {
    const { source } = setupHook();
    mockWeekOffset = 0;

    const defaults = {
      weekOffset: 1,
      weekStartDate: '2025-01-20',
      preSelectedRecipes: [{ dayIndex: 0, recipeId: 'r1' }],
    };
    source.emit('smart_defaults_updated', { defaults });

    expect(mockApplySmartDefaultsUpdate).not.toHaveBeenCalled();
  });
});

describe('fill_the_gap_invalidated event', () => {
  it('refreshes all suggestion weeks for a household rotation or history change', () => {
    const { source } = setupHook();
    source.emit('fill_the_gap_invalidated', { allWeeks: true });
    expect(mockInvalidateAllSuggestions).toHaveBeenCalledOnce();
    expect(mockInvalidateFillTheGap).not.toHaveBeenCalled();
  });
  it('calls invalidateFillTheGap on discoveryStore with weekOffset', () => {
    const { source } = setupHook();

    source.emit('fill_the_gap_invalidated', { weekOffset: 0, weekStartDate: '2025-01-13' });

    expect(mockInvalidateFillTheGap).toHaveBeenCalledWith(0);
  });

  it('passes the weekOffset value through correctly', () => {
    const { source } = setupHook();

    source.emit('fill_the_gap_invalidated', { weekOffset: 1, weekStartDate: '2025-01-20' });

    expect(mockInvalidateFillTheGap).toHaveBeenCalledWith(1);
  });
});

describe('recipe_ready event', () => {
  it('always calls markReady on gotoStore with recipeId and syncs captureStore without pushing a global toast', () => {
    const { source } = setupHook();

    source.emit('recipe_ready', { recipeId: 'recipe-xyz', name: 'Pasta', imageUrl: null });

    expect(mockMarkReady).toHaveBeenCalledWith('recipe-xyz');
    expect(mockCaptureHydrate).toHaveBeenCalled();
    expect(mockPushNotification).not.toHaveBeenCalled();
  });

  it('calls removePending and syncs captureStore when recipe IS in captureStore without pushing a global toast', () => {
    mockGetPending.mockReturnValueOnce({
      recipeId: 'recipe-xyz',
      name: 'My Recipe',
      submittedAt: Date.now(),
    });
    const { source } = setupHook();

    source.emit('recipe_ready', {
      recipeId: 'recipe-xyz',
      name: 'Pasta Bake',
      imageUrl: 'https://img.example.com/pasta.jpg',
    });

    expect(mockRemovePending).toHaveBeenCalledWith('recipe-xyz');
    expect(mockCaptureHydrate).toHaveBeenCalled();
    expect(mockPushNotification).not.toHaveBeenCalled();
  });
});

describe('search-stage and step progress events', () => {
  it.each([
    [
      'recipe_searchable',
      { recipeId: 'recipe-1', name: 'Lemon Pasta', isSuspectedDuplicate: false },
    ],
    ['recipe_enriched', { recipeId: 'recipe-1' }],
    ['recipe_enrichment_failed', { recipeId: 'recipe-1' }],
    [
      'capture_step_updated',
      {
        workflowInstanceId: 'wf-1',
        recipeId: 'recipe-1',
        stepName: 'extract_recipe',
        stepLabel: 'Extracting recipe',
      },
    ],
  ])('hydrates captureStore on %s without launching global popups', (eventName, payload) => {
    mockCaptureHydrate.mockClear();
    const { source } = setupHook();

    source.emit(eventName, payload);

    expect(mockCaptureHydrate).toHaveBeenCalledTimes(1);
    expect(mockPushNotification).not.toHaveBeenCalled();
  });
});

describe('recipe_failed event', () => {
  it('syncs captureStore on recipe_failed without pushing global overlays', () => {
    mockGetPending.mockReturnValueOnce({
      recipeId: 'recipe-fail',
      name: 'My Dish',
      submittedAt: Date.now(),
    });
    mockCaptureHydrate.mockClear();
    const { source } = setupHook();

    source.emit('recipe_failed', {
      recipeId: 'recipe-fail',
      workflowInstanceId: 'workflow-fail',
      errorMessage: 'Timeout',
      failedStep: 'image_generation',
      partialData: { name: 'My Dish', imageUrl: undefined },
    });

    expect(mockRemovePending).toHaveBeenCalledWith('recipe-fail');
    expect(mockCaptureHydrate).toHaveBeenCalled();
    expect(mockPushNotification).not.toHaveBeenCalled();
  });
});

describe('grocery_updated event', () => {
  it('grocery_updated event applies a versioned absolute-week snapshot', () => {
    mockWeekOffset = 0;
    const { source } = setupHook();

    const groceryState = { '05000000-0000-4000-8000-000000000001': true };
    const snapshot = {
      weekOffset: 0,
      weekStartDate: '2025-01-13',
      groceryState,
      groceryListVersion: '2',
      groceryItems: [],
    };
    source.emit('grocery_updated', snapshot);

    expect(mockApplyGrocerySnapshot).toHaveBeenCalledWith(snapshot);
    expect(mockRefreshGroceries).toHaveBeenCalledTimes(1);
  });

  it('grocery_updated for different weekOffset is ignored', () => {
    mockWeekOffset = 0;
    const { source } = setupHook();

    const groceryState = { flour: true };
    source.emit('grocery_updated', { weekOffset: 1, weekStartDate: '2025-01-20', groceryState });

    expect(mockApplyGrocerySnapshot).not.toHaveBeenCalled();
  });
});

describe('grocery_extras_updated event', () => {
  it('forwards the absolute occurrence week and authoritative collection', () => {
    const { source } = setupHook();
    const extras = [
      {
        id: '11111111-1111-4111-8111-111111111111',
        occurrenceWeekStartDate: '2025-01-13',
        version: 2,
      },
    ];
    source.emit('grocery_extras_updated', { weekStartDate: '2025-01-13', groceryExtras: extras });
    expect(mockApplyGroceryExtrasUpdate).toHaveBeenCalledWith('2025-01-13', extras);
  });

  it('refreshes rather than guessing when absolute week identity is absent', () => {
    const { source } = setupHook();
    source.emit('grocery_extras_updated', { groceryExtras: [] });
    expect(mockWeekSync).toHaveBeenCalled();
    expect(mockApplyGroceryExtrasUpdate).not.toHaveBeenCalled();
  });
});

describe('cleanup', () => {
  it('closes the EventSource when the hook unmounts', () => {
    const { result, source } = setupHook();

    result.unmount();

    expect(source.close).toHaveBeenCalledOnce();
  });
});

it.each(['connected', 'week_updated'])(
  'reconciles non-cooking metadata from %s snapshots',
  (event) => {
    const { source } = setupHook();
    const plan = { kind: 'notCooking', notCooking: { kind: 'eating_out', customLabel: null } };
    const schedule = {
      weekOffset: 0,
      weekStartDate: '2025-01-13',
      days: [{ date: '2025-01-15', status: 3, plan }],
    };
    source.emit(event, { schedule });
    expect(mockApplySnapshot.mock.calls.at(-1)?.[0]).toEqual(schedule);
  }
);

it('routes slot_updated by deployment date regardless of browser device date', async () => {
  renderHook(() => useScheduleStream());
  MockEventSource.instances.at(-1)!.emit('slot_updated', {
    date: '2026-10-11',
    recipe: { id: '660e8400-e29b-41d4-a716-446655440011' },
    status: 0,
  });
  await Promise.resolve();
  expect(mockApplySlotUpdate).toHaveBeenCalledWith(
    expect.objectContaining({
      date: '2026-10-11',
      status: 0,
    })
  );
});

describe('authoritative voting session', () => {
  it('dispatches replacement session state from the existing stream', () => {
    const { source } = setupHook();
    const session = {
      incarnationId: '00000000-0000-4000-8000-000000000001',
      revision: 1,
      phase: 'converged',
    };
    source.emit('voting_session_updated', { session });
    expect(mockApplySession).toHaveBeenCalledWith(session);
  });

  it('ignores non-persisted pageshow and reconciles only on persisted bfcache restoration', () => {
    setupHook();
    const nonPersisted = new Event('pageshow');
    Object.defineProperty(nonPersisted, 'persisted', { value: false });
    window.dispatchEvent(nonPersisted);

    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockCaptureHydrate).not.toHaveBeenCalled();
    expect(mockWeekSync).not.toHaveBeenCalled();

    const persisted = new Event('pageshow');
    Object.defineProperty(persisted, 'persisted', { value: true });
    window.dispatchEvent(persisted);

    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockCaptureHydrate).toHaveBeenCalledTimes(1);
    expect(mockWeekSync).toHaveBeenCalledTimes(1);
  });

  it('does not duplicate bootstrap reads on initial onopen, but reconciles on reconnect onopen', () => {
    const { source } = setupHook();
    const onopen = (source as unknown as { onopen: () => void }).onopen;

    onopen();
    expect(mockSetConnected).toHaveBeenLastCalledWith(true);
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockCaptureHydrate).not.toHaveBeenCalled();

    onopen();
    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockCaptureHydrate).toHaveBeenCalledTimes(1);
  });

  it('reconnects the EventSource when selectedFamilyMemberId changes', () => {
    const { source: initialSource } = setupHook();
    expect(MockEventSource.instances).toHaveLength(1);

    act(() => {
      useFamilyStore.setState({ selectedFamilyMemberId: 'member-2' });
    });

    expect(initialSource.close).toHaveBeenCalledOnce();
    expect(MockEventSource.instances).toHaveLength(2);
    expect(MockEventSource.instances[1]?.withCredentials).toBe(true);
    expect(mockWeekSync).not.toHaveBeenCalled();
  });
});

it('a delayed legacy defaults event cannot repopulate a confirmed unowned session', () => {
  mockSession = { phase: 'unowned', weekStartDate: null };
  const { source } = setupHook();
  source.emit('smart_defaults_updated', {
    defaults: {
      weekStartDate: mockWeekStartDate,
      preSelectedRecipes: [{ dayIndex: 0, recipeId: 'old' }],
    },
  });
  expect(mockApplySmartDefaultsUpdate).not.toHaveBeenCalled();
  expect(mockRefreshSession).toHaveBeenCalledTimes(1);
});

it('carries persisted occurrence identity through slot and week events', () => {
  const { source } = setupHook();
  const occurrenceId = '990e8400-e29b-41d4-a716-446655440070';
  source.emit('slot_updated', { date: '2025-01-15', recipe: null, status: 0, occurrenceId });
  expect(mockApplySlotUpdate).toHaveBeenLastCalledWith(expect.objectContaining({ occurrenceId }));
  const weekSchedule = {
    weekStartDate: '2025-01-13',
    days: [{ date: '2025-01-15', recipe: null, status: 0, occurrenceId }],
  };
  source.emit('week_updated', { schedule: weekSchedule });
  expect(mockApplySnapshot).toHaveBeenLastCalledWith(weekSchedule);
});

describe('capture burst coalescing and local recipe_ready discovery cue', () => {
  it('coalesces a burst of 10 rapid capture SSE events within 100ms after initial hydration into at most 1 in-flight + 1 trailing GET /api/captures/activity call without loading flicker', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-05-07T12:00:00Z'));

    const { useCaptureStore } =
      await vi.importActual<typeof import('@/store/captureStore')>('@/store/captureStore');
    useCaptureStore.setState({
      pendingRecipes: [],
      activityItems: [],
      activityLoaded: false,
      activityLoading: false,
      activityError: null,
    });
    mockCaptureHydrate.mockImplementation((opts?: { silent?: boolean }) =>
      useCaptureStore.getState().hydrate(opts)
    );

    const initialItems = [
      {
        id: 'act-1',
        workflowInstanceId: 'wf-1',
        recipeId: 'r-1',
        stage: 'preparing' as const,
        title: 'Chili',
        retryCount: 0,
        isReady: false,
        isSuspectedDuplicate: false,
        updatedAt: '2026-05-07T12:00:00Z',
      },
    ];
    const updatedItems = [
      {
        ...initialItems[0],
        stage: 'enriching' as const,
        isReady: true,
        updatedAt: '2026-05-07T12:00:01Z',
      },
    ];

    mockGetCaptureActivity.mockResolvedValueOnce(initialItems);
    await useCaptureStore.getState().hydrate();
    mockGetCaptureActivity.mockClear();
    mockGetCaptureActivity.mockResolvedValue(updatedItems);

    const loadingValues: boolean[] = [];
    const unsubscribe = useCaptureStore.subscribe((state) => {
      loadingValues.push(state.activityLoading);
    });

    const { source } = setupHook();

    for (let i = 0; i < 10; i++) {
      if (i % 2 === 0) {
        source.emit('capture_step_updated', { recipeId: 'r-1', stepName: 'synthesize_recipe' });
      } else {
        source.emit('recipe_ready', { recipeId: `r-${i}` });
      }
      await vi.advanceTimersByTimeAsync(10);
    }

    await vi.advanceTimersByTimeAsync(500);
    unsubscribe();

    expect(mockGetCaptureActivity.mock.calls.length).toBeGreaterThanOrEqual(1);
    expect(mockGetCaptureActivity.mock.calls.length).toBeLessThanOrEqual(2);
    expect(loadingValues.every((v) => v === false)).toBe(true);
    expect(useCaptureStore.getState().activityLoading).toBe(false);
    expect(useCaptureStore.getState().activityItems).toEqual(updatedItems);
  });

  it('updates pendingDiscoveryMemberIds locally on recipe_ready during collecting phase without a voting-session HTTP read', async () => {
    const { useDiscoveryStore } =
      await vi.importActual<typeof import('@/store/discoveryStore')>('@/store/discoveryStore');
    useFamilyStore.setState({
      selectedFamilyMemberId: 'member-1',
      familyMembers: [
        { id: 'member-1', name: 'Alex', browseViewMode: 'stack', preferredLanguage: 'en' },
        { id: 'member-2', name: 'Sam', browseViewMode: 'stack', preferredLanguage: 'en' },
      ],
    });
    useDiscoveryStore.setState({
      session: {
        incarnationId: 'inc-1',
        revision: 1,
        phase: 'collecting',
        roundId: 'round-1',
        weekStartDate: '2025-01-13',
        requiredSlots: 5,
        coveredSlots: 2,
        candidateCount: 10,
        smartDefaults: { slots: [] },
        pendingDiscoveryMemberIds: ['member-1'],
      } as any,
      sessionStatus: 'ready',
    });
    mockMarkPendingDiscoveryMembers.mockImplementation((memberIds?: readonly string[]) =>
      useDiscoveryStore.getState().markPendingDiscoveryMembers(memberIds)
    );

    const { source } = setupHook();
    source.emit('recipe_ready', { recipeId: 'recipe-new' });

    expect(mockMarkPendingDiscoveryMembers).toHaveBeenCalledTimes(1);
    expect(mockGetVotingSession).not.toHaveBeenCalled();
    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([
      'member-1',
      'member-2',
    ]);

    useDiscoveryStore.setState({
      session: {
        incarnationId: 'inc-1',
        revision: 2,
        phase: 'converged',
        roundId: 'round-1',
        weekStartDate: '2025-01-13',
        requiredSlots: 5,
        coveredSlots: 5,
        candidateCount: 10,
        smartDefaults: { slots: [] },
        pendingDiscoveryMemberIds: [],
      } as any,
    });
    source.emit('recipe_ready', { recipeId: 'recipe-new-2' });

    expect(useDiscoveryStore.getState().session?.pendingDiscoveryMemberIds).toEqual([]);
    expect(mockGetVotingSession).not.toHaveBeenCalled();
  });
});

describe('demoSession.resetRequired gating and onResume coalescing', () => {
  const initialResetRequired = demoSession.resetRequired;

  afterEach(() => {
    demoSession.resetRequired = initialResetRequired;
    vi.useRealTimers();
  });

  it('ignores domain SSE events and onResume when demoSession.resetRequired is true', () => {
    const { source } = setupHook();
    demoSession.resetRequired = true;

    source.emit('slot_updated', { date: '2025-01-15', status: 2 });
    source.emit('week_updated', { schedule: { weekStartDate: '2025-01-13', days: [] } });
    source.emit('vote_updated', { recipeId: 'r-1', voteCount: 2 });
    source.emit('voting_session_updated', { session: { phase: 'collecting' } });
    source.emit('smart_defaults_updated', { defaults: { weekStartDate: '2025-01-13', slots: [] } });
    source.emit('fill_the_gap_invalidated', { allWeeks: true });
    source.emit('recipe_ready', { recipeId: 'r-1' });
    source.emit('recipe_searchable', {});
    source.emit('recipe_failed', { recipeId: 'r-1' });
    source.emit('grocery_updated', { weekStartDate: '2025-01-13' });
    source.emit('grocery_extras_updated', { weekStartDate: '2025-01-13', groceryExtras: [] });
    source.emit('hosting_updated', { occasionId: 'occ-1', revision: 99 });

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(mockApplySlotUpdate).not.toHaveBeenCalled();
    expect(mockApplySnapshot).not.toHaveBeenCalled();
    expect(mockApplyVoteUpdate).not.toHaveBeenCalled();
    expect(mockApplySession).not.toHaveBeenCalled();
    expect(mockApplySmartDefaultsUpdate).not.toHaveBeenCalled();
    expect(mockInvalidateAllSuggestions).not.toHaveBeenCalled();
    expect(mockMarkReady).not.toHaveBeenCalled();
    expect(mockCaptureHydrate).not.toHaveBeenCalled();
    expect(mockApplyGrocerySnapshot).not.toHaveBeenCalled();
    expect(mockApplyGroceryExtrasUpdate).not.toHaveBeenCalled();
    expect(mockWeekSync).not.toHaveBeenCalled();
  });

  it('coalesces back-to-back pageshow and visibilitychange resume triggers', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-15T12:00:00Z'));
    setupHook();

    const persisted = new Event('pageshow');
    Object.defineProperty(persisted, 'persisted', { value: true });
    window.dispatchEvent(persisted);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));

    expect(mockRefreshSession).toHaveBeenCalledTimes(1);
    expect(mockCaptureHydrate).toHaveBeenCalledTimes(1);
    expect(mockInvalidateCalendar).toHaveBeenCalledTimes(1);
    expect(mockWeekSync).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(150);
    document.dispatchEvent(new Event('visibilitychange'));

    expect(mockRefreshSession).toHaveBeenCalledTimes(2);
    expect(mockCaptureHydrate).toHaveBeenCalledTimes(2);
    expect(mockInvalidateCalendar).toHaveBeenCalledTimes(2);
    expect(mockWeekSync).toHaveBeenCalledTimes(2);
  });

  it('reconnects with jittered exponential backoff when EventSource enters CLOSED state', () => {
    vi.useFakeTimers();
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { source: first } = setupHook();
      expect(MockEventSource.instances).toHaveLength(1);

      first.readyState = MockEventSource.CLOSED;
      first.onerror?.({});
      expect(mockSetConnected).toHaveBeenLastCalledWith(false);
      expect(MockEventSource.instances).toHaveLength(1);

      vi.advanceTimersByTime(1999);
      expect(MockEventSource.instances).toHaveLength(1);
      vi.advanceTimersByTime(1);
      expect(MockEventSource.instances).toHaveLength(2);

      const second = MockEventSource.instances[1]!;
      second.readyState = MockEventSource.CLOSED;
      second.onerror?.({});
      vi.advanceTimersByTime(3999);
      expect(MockEventSource.instances).toHaveLength(2);
      vi.advanceTimersByTime(1);
      expect(MockEventSource.instances).toHaveLength(3);

      const third = MockEventSource.instances[2]!;
      third.onopen?.();
      expect(mockSetConnected).toHaveBeenLastCalledWith(true);

      third.readyState = MockEventSource.CLOSED;
      third.onerror?.({});
      vi.advanceTimersByTime(2000);
      expect(MockEventSource.instances).toHaveLength(4);
    } finally {
      randomSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('does not close or recreate EventSource on transient non-CLOSED error', () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { source } = setupHook();
      source.readyState = MockEventSource.CONNECTING;
      source.onerror?.({});

      expect(mockSetConnected).toHaveBeenLastCalledWith(false);
      expect(source.close).not.toHaveBeenCalled();
      vi.advanceTimersByTime(60000);
      expect(MockEventSource.instances).toHaveLength(1);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('does not schedule retry if initial EventSource construction throws, but retries if reconnect construction throws', () => {
    vi.useFakeTimers();
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      MockEventSource.throwOnConstruct = true;
      renderHook(() => useScheduleStream());
      expect(MockEventSource.instances).toHaveLength(0);
      vi.advanceTimersByTime(60000);
      expect(MockEventSource.instances).toHaveLength(0);

      MockEventSource.throwOnConstruct = false;
      const { source } = setupHook();
      source.readyState = MockEventSource.CLOSED;
      source.onerror?.({});

      MockEventSource.throwOnConstruct = true;
      vi.advanceTimersByTime(2000);
      expect(MockEventSource.instances).toHaveLength(1);

      MockEventSource.throwOnConstruct = false;
      vi.advanceTimersByTime(4000);
      expect(MockEventSource.instances).toHaveLength(2);
    } finally {
      randomSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('recreates closed EventSource immediately on visibilitychange, pageshow, and online', () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { source: first } = setupHook();
      first.readyState = MockEventSource.CLOSED;
      first.onerror?.({});

      Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
      document.dispatchEvent(new Event('visibilitychange'));
      expect(MockEventSource.instances).toHaveLength(2);

      const second = MockEventSource.instances[1]!;
      second.readyState = MockEventSource.CLOSED;
      vi.advanceTimersByTime(150);
      const persisted = new Event('pageshow');
      Object.defineProperty(persisted, 'persisted', { value: true });
      window.dispatchEvent(persisted);
      expect(MockEventSource.instances).toHaveLength(3);

      const third = MockEventSource.instances[2]!;
      third.readyState = MockEventSource.CLOSED;
      vi.advanceTimersByTime(150);
      window.dispatchEvent(new Event('online'));
      expect(MockEventSource.instances).toHaveLength(4);
      expect(mockRefreshGroceries).toHaveBeenCalledTimes(1);
      expect(mockRefreshSession).toHaveBeenCalledTimes(3);
      expect(mockCaptureHydrate).toHaveBeenCalledTimes(3);
      expect(mockWeekSync).toHaveBeenCalledTimes(2);
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('cancels pending reconnect timer and ignores late callbacks on unmount', () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const { result, source } = setupHook();
      source.readyState = MockEventSource.CLOSED;
      source.onerror?.({});

      result.unmount();
      vi.advanceTimersByTime(60000);
      expect(MockEventSource.instances).toHaveLength(1);
      expect(source.onopen).toBeNull();
      expect(source.onerror).toBeNull();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('handles hero_updated without refreshing week, voting, discovery, or capture stores', () => {
    useHeroMediaStore.getState().reset();
    useHeroMediaStore.getState().markRefreshQueued('recipe-1');
    const { source } = setupHook();

    act(() => {
      source.emit('hero_updated', {
        recipeId: 'recipe-1',
        etag: '"etag-9"',
        updatedAt: '2026-12-16T12:30:00Z',
      });
    });

    expect(useHeroMediaStore.getState().revisions['recipe-1']).toBe('etag-9');
    expect(useHeroMediaStore.getState().queuedRefreshes['recipe-1']).toBeUndefined();
    expect(mockWeekSync).not.toHaveBeenCalled();
    expect(mockRefreshSession).not.toHaveBeenCalled();
    expect(mockMarkPendingDiscoveryMembers).not.toHaveBeenCalled();
    expect(mockCaptureHydrate).not.toHaveBeenCalled();
  });

  it('ignores hero_updated when demoSession.resetRequired is true', () => {
    useHeroMediaStore.getState().reset();
    useHeroMediaStore.getState().markRefreshQueued('recipe-1');
    const { source } = setupHook();
    demoSession.resetRequired = true;

    act(() => {
      source.emit('hero_updated', {
        recipeId: 'recipe-1',
        etag: '"etag-10"',
        updatedAt: '2026-12-16T12:35:00Z',
      });
    });

    expect(useHeroMediaStore.getState().revisions['recipe-1']).toBeUndefined();
    expect(useHeroMediaStore.getState().queuedRefreshes['recipe-1']).toBe(true);
  });
});
