import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  commitMove: vi.fn(),
  reorderLocally: vi.fn(),
  releaseDeferredSnapshotIfSettled: vi.fn(),
  setIsDragActive: vi.fn(),
  requestHostingFindDate: vi.fn(),
  schedule: [] as any[],
}));

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({
      weekOffset: 0,
      weekStartDate: '2026-12-14',
      calendar: { today: '2026-12-16', referenceWeekStartDate: '2026-12-14' },
      schedule: mocks.schedule,
      commitMove: mocks.commitMove,
      reorderLocally: mocks.reorderLocally,
      releaseDeferredSnapshotIfSettled: mocks.releaseDeferredSnapshotIfSettled,
    }),
    setState: vi.fn(),
  },
}));

vi.mock('@/store/plannerStore', () => ({
  usePlannerStore: {
    getState: () => ({
      currentWeekOffset: 0,
      setIsDragActive: mocks.setIsDragActive,
    }),
  },
}));

vi.mock('@/lib/planner/plannerOverlay', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/planner/plannerOverlay')>();
  return {
    ...actual,
    requestHostingFindDate: mocks.requestHostingFindDate,
  };
});

import { usePlannerDrag } from './usePlannerDrag';

function setupCardBoxes(count = 7) {
  document.body.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const card = document.createElement('div');
    card.setAttribute('data-testid', `day-card-${i}`);
    card.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 300,
        top: i * 100,
        bottom: (i + 1) * 100 - 1,
        width: 300,
        height: 99,
      }) as DOMRect;
    const meal = document.createElement('div');
    meal.setAttribute('data-testid', 'planner-meal');
    meal.getBoundingClientRect = card.getBoundingClientRect;
    card.appendChild(meal);
    document.body.appendChild(card);
  }
}

describe('usePlannerDrag hosting rules', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupCardBoxes();
    mocks.schedule = [
      { date: '2026-12-14', plan: { kind: 'empty' } },
      { date: '2026-12-15', plan: { kind: 'empty' } },
      {
        date: '2026-12-16',
        plan: {
          kind: 'meal',
          dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Tacos', image: '' } }],
        },
      },
      { date: '2026-12-17', plan: { kind: 'empty' } },
      {
        date: '2026-12-18',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-2',
          title: 'Other Hosting',
          status: 'open',
          canShare: false,
          votedCount: 0,
          voterCount: 1,
          headcount: 1,
        },
      },
      {
        date: '2026-12-19',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-1',
          title: "Grandma's Birthday",
          status: 'open',
          canShare: true,
          votedCount: 1,
          voterCount: 2,
          headcount: 2,
        },
      },
      {
        date: '2026-12-20',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-3',
          title: 'Sunday Feast',
          status: 'chosen',
          canShare: true,
          votedCount: 2,
          voterCount: 2,
          headcount: 4,
          dishes: [{ role: 'main', recipe: { id: 'r-lasagna', name: 'Lasagna', image: '' } }],
        },
      },
    ];
  });

  it('refuses hosting days as drop targets when dragging an ordinary meal', () => {
    const { result } = renderHook(() => usePlannerDrag(0, 'planner'));

    act(() => {
      result.current.start(
        2,
        new PointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 250 })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 1, clientX: 50, clientY: 550 })
      );
    });

    // Hovering over hosting day 5 should NOT mark it as target
    expect(result.current.preview?.target).toBeNull();

    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 1, clientX: 50, clientY: 550 })
      );
    });
    expect(mocks.commitMove).not.toHaveBeenCalled();
  });

  it('dragging an Open or Chosen hosting day onto an empty/meal date opens Find a new date targeting that date', () => {
    const { result } = renderHook(() => usePlannerDrag(0, 'planner'));

    // Drag Open hosting day (index 5) onto empty Thursday (index 3, 2026-12-17)
    act(() => {
      result.current.start(
        5,
        new PointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 550 })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 1, clientX: 50, clientY: 350 })
      );
    });
    expect(result.current.preview?.target).toBe(3);

    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 1, clientX: 50, clientY: 350 })
      );
    });
    expect(mocks.commitMove).not.toHaveBeenCalled();
    expect(mocks.requestHostingFindDate).toHaveBeenCalledWith({
      occasionId: 'occ-1',
      occasionTitle: "Grandma's Birthday",
      currentDate: '2026-12-19',
      targetDate: '2026-12-17',
    });

    mocks.requestHostingFindDate.mockClear();

    // Drag Chosen hosting day (index 6) onto meal Wednesday (index 2, 2026-12-16)
    act(() => {
      result.current.start(
        6,
        new PointerEvent('pointerdown', { pointerId: 2, clientX: 50, clientY: 650 })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 2, clientX: 50, clientY: 250 })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 2, clientX: 50, clientY: 250 })
      );
    });
    expect(mocks.requestHostingFindDate).toHaveBeenCalledWith({
      occasionId: 'occ-3',
      occasionTitle: 'Sunday Feast',
      currentDate: '2026-12-20',
      targetDate: '2026-12-16',
    });
  });

  it('refuses another occasion date as drop target when dragging a hosting day', () => {
    const { result } = renderHook(() => usePlannerDrag(0, 'planner'));

    act(() => {
      result.current.start(
        5,
        new PointerEvent('pointerdown', { pointerId: 1, clientX: 50, clientY: 550 })
      );
    });
    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointermove', { pointerId: 1, clientX: 50, clientY: 450 })
      );
    });
    expect(result.current.preview?.target).toBeNull();

    act(() => {
      window.dispatchEvent(
        new PointerEvent('pointerup', { pointerId: 1, clientX: 50, clientY: 450 })
      );
    });
    expect(mocks.requestHostingFindDate).not.toHaveBeenCalled();
  });
});
