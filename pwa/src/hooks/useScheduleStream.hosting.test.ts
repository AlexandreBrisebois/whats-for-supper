import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  sync: vi.fn().mockResolvedValue(undefined),
  syncToday: vi.fn().mockResolvedValue(undefined),
  publishHostingUpdated: vi.fn(),
  acceptedRevision: 5,
  weekOffset: 0,
  weekStartDate: '2026-12-14',
  today: '2026-12-15',
  pinnedCurrentWeek: null as {
    weekStartDate: string;
    days: Array<{ date: string; plan?: { kind: string; occasionId?: string } }>;
  } | null,
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    setState: vi.fn(),
    getState: () => ({
      weekOffset: mocks.weekOffset,
      weekStartDate: mocks.weekStartDate,
      calendar: {
        today: mocks.today,
        currentWeekStartDate: '2026-12-14',
        referenceWeekStartDate: '2026-12-14',
      },
      acceptedRevision: mocks.acceptedRevision,
      pinnedCurrentWeek: mocks.pinnedCurrentWeek,
      demoGeneration: null,
      sync: mocks.sync,
      syncToday: mocks.syncToday,
      invalidateCalendar: vi.fn(),
      resetRevisionBaseline: vi.fn(),
      applySnapshot: vi.fn(),
      applySlotUpdate: vi.fn(),
      applyVoteUpdate: vi.fn(),
      applySmartDefaultsUpdate: vi.fn(),
      applyGroceryExtrasUpdate: vi.fn(),
      applyGrocerySnapshot: vi.fn(),
      refreshGroceries: vi.fn(),
    }),
  },
}));

vi.mock('@/store/discoveryStore', () => ({
  useDiscoveryStore: {
    getState: () => ({
      setConnected: vi.fn(),
      refreshSession: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

vi.mock('@/store/familyStore', () => {
  const fn = (selector: (s: { selectedFamilyMemberId: string }) => unknown) =>
    selector({ selectedFamilyMemberId: 'fam-1' });
  fn.getState = () => ({ familyMembers: [] });
  return { useFamilyStore: fn };
});

vi.mock('@/store/gotoStore', () => ({
  useGotoStore: { getState: () => ({ markReady: vi.fn() }) },
}));

vi.mock('@/store/captureStore', () => ({
  useCaptureStore: {
    getState: () => ({
      getPending: () => undefined,
      removePending: vi.fn(),
      hydrate: vi.fn().mockResolvedValue(undefined),
    }),
  },
}));

vi.mock('@/store/searchPromotionStore', () => ({
  useSearchPromotionStore: { getState: () => ({ invalidate: vi.fn() }) },
}));

vi.mock('@/lib/api/hosting', () => ({
  publishHostingUpdated: mocks.publishHostingUpdated,
}));

import { useScheduleStream } from './useScheduleStream';

class MockEventSource {
  static instances: MockEventSource[] = [];
  listeners = new Map<string, Array<(event: MessageEvent) => void>>();
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) {
    MockEventSource.instances.push(this);
  }
  addEventListener(type: string, handler: (event: MessageEvent) => void) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), handler]);
  }
  emit(type: string, payload: unknown) {
    const event = new MessageEvent(type, { data: JSON.stringify(payload) });
    for (const handler of this.listeners.get(type) ?? []) {
      handler(event);
    }
  }
  close() {}
}

describe('useScheduleStream hosting_updated', () => {
  const originalEventSource = globalThis.EventSource;

  beforeEach(() => {
    vi.clearAllMocks();
    MockEventSource.instances = [];
    mocks.acceptedRevision = 5;
    mocks.weekOffset = 0;
    mocks.weekStartDate = '2026-12-14';
    mocks.pinnedCurrentWeek = null;
    (globalThis as unknown as { EventSource: typeof EventSource }).EventSource =
      MockEventSource as unknown as typeof EventSource;
  });

  afterEach(() => {
    (globalThis as unknown as { EventSource: typeof EventSource }).EventSource =
      originalEventSource;
  });

  it('registers hosting_updated on the single EventSource, notifies hosting views, and syncs only when revision advances', () => {
    renderHook(() => useScheduleStream());
    expect(MockEventSource.instances).toHaveLength(1);
    const source = MockEventSource.instances[0]!;
    expect(source.listeners.has('hosting_updated')).toBe(true);

    act(() => {
      source.emit('hosting_updated', {
        type: 'hosting_updated',
        occasionId: 'occ-1',
        supperDate: '2026-12-19',
        weekStartDate: '2026-12-14',
        revision: null,
        occasionVersion: 2,
      });
    });

    expect(mocks.publishHostingUpdated).toHaveBeenCalledWith(
      expect.objectContaining({ occasionId: 'occ-1', revision: null, occasionVersion: 2 })
    );
    expect(mocks.sync).not.toHaveBeenCalled();

    act(() => {
      source.emit('hosting_updated', {
        type: 'hosting_updated',
        occasionId: 'occ-1',
        supperDate: '2026-12-19',
        weekStartDate: '2026-12-14',
        revision: 6,
        occasionVersion: 3,
      });
    });

    expect(mocks.sync).toHaveBeenCalledTimes(1);
  });

  it('calls syncToday when viewing another week and a hosting occasion moves off Today in pinnedCurrentWeek', () => {
    mocks.weekOffset = 1;
    mocks.weekStartDate = '2026-12-21';
    mocks.pinnedCurrentWeek = {
      weekStartDate: '2026-12-14',
      days: [
        {
          date: '2026-12-15',
          plan: { kind: 'hosting', occasionId: 'occ-1' },
        },
      ],
    };

    renderHook(() => useScheduleStream());
    const source = MockEventSource.instances[0]!;

    act(() => {
      source.emit('hosting_updated', {
        type: 'hosting_updated',
        occasionId: 'occ-1',
        supperDate: '2026-12-26',
        weekStartDate: '2026-12-21',
        revision: 6,
        occasionVersion: 4,
      });
    });

    expect(mocks.sync).toHaveBeenCalledTimes(1);
    expect(mocks.syncToday).toHaveBeenCalledTimes(1);
  });
});
