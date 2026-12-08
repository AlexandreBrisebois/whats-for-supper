import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  deferPost: vi.fn().mockResolvedValue({ data: { message: 'Moved' } }),
  movePost: vi.fn(),
  removeDelete: vi.fn(),
}));

vi.mock('@microsoft/kiota-abstractions', () => ({
  DateOnly: { parse: (value: string) => value },
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        defer: { post: mocks.deferPost },
        move: { post: mocks.movePost },
        day: { byDate: () => ({ remove: { delete: mocks.removeDelete } }) },
      },
    },
  },
}));

vi.mock('@/lib/api/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/planner')>()),
  getSchedule: vi.fn(),
}));

import { createReplacementSession, continueReplacementSession } from './replacementSession';
import { disposeReplacementOriginal, resolveOccupiedSlot } from './slotDisposition';

describe('slotDisposition', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.movePost.mockImplementation(async (body, config) => {
      if (body?.intent === 'defer') {
        const offset = body.targetWeekOffset ?? 1;
        const reference = config?.queryParameters?.referenceWeekStartDate ?? '2026-05-11';
        const destinationDate = new Date(
          Date.parse(`${reference}T00:00:00Z`) + offset * 7 * 86400000
        )
          .toISOString()
          .slice(0, 10);
        return {
          data: {
            moved: true,
            sourceDate: body.sourceDate,
            destinationDate,
            scheduledWeekOffset: offset,
            affectedWeekStartDates: [reference, destinationDate],
            refreshComplete: true,
            message: 'Moved',
          },
        };
      }
      return { data: { moved: true, refreshComplete: true } };
    });
  });

  it('uses unified move intent defer with the exact source date for next-week recovery', async () => {
    await resolveOccupiedSlot(
      {
        weekOffset: 0,
        referenceWeekStartDate: '2026-05-11',
        dayIndex: 2,
        date: '2026-05-13',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      },
      'next_week'
    );

    expect(mocks.movePost).toHaveBeenCalledWith(
      {
        weekOffset: 0,
        fromIndex: 2,
        sourceDate: '2026-05-13',
        recipeId: '550e8400-e29b-41d4-a716-446655440000',
        intent: 'defer',
        targetWeekOffset: 1,
      },
      {
        queryParameters: { referenceWeekStartDate: '2026-05-11' },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
    expect(mocks.deferPost).not.toHaveBeenCalled();
  });

  it.each([2, 6])('preserves Tomorrow movement for day %i', async (dayIndex) => {
    await resolveOccupiedSlot(
      {
        weekOffset: 1,
        referenceWeekStartDate: '2026-10-12',
        dayIndex,
        date: '2026-10-21',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      },
      'tomorrow'
    );
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        fromIndex: dayIndex,
        toIndex: dayIndex === 6 ? 0 : dayIndex + 1,
        targetWeekOffset: dayIndex === 6 ? 2 : 1,
      }),
      {
        queryParameters: { referenceWeekStartDate: '2026-10-12' },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
    expect(mocks.deferPost).not.toHaveBeenCalled();
  });

  it('preserves Drop without deferral or movement', async () => {
    await resolveOccupiedSlot(
      {
        weekOffset: 1,
        dayIndex: 2,
        date: '2026-10-21',
        recipe: null,
        removalToken: 'v1.' + 'a'.repeat(43),
      },
      'drop'
    );
    expect(mocks.removeDelete).toHaveBeenCalledWith({
      queryParameters: { expectedPlanToken: 'v1.' + 'a'.repeat(43) },
      options: [expect.objectContaining({ maxRetries: 0 })],
    });
    expect(mocks.deferPost).not.toHaveBeenCalled();
    expect(mocks.movePost).not.toHaveBeenCalled();
  });

  it('Drop fails closed when the authoritative source has no removal token', async () => {
    await expect(
      resolveOccupiedSlot({ weekOffset: 1, dayIndex: 2, date: '2026-10-21', recipe: null }, 'drop')
    ).rejects.toThrow(/refresh|confirm/i);
    expect(mocks.removeDelete).not.toHaveBeenCalled();
  });

  it('Drop propagates a concurrent changed-original conflict without another write', async () => {
    mocks.removeDelete.mockRejectedValueOnce({ responseStatusCode: 409 });
    await expect(
      resolveOccupiedSlot(
        {
          weekOffset: 1,
          dayIndex: 2,
          date: '2026-10-21',
          recipe: { id: 'original' } as any,
          removalToken: 'v1.' + 'a'.repeat(43),
        },
        'drop'
      )
    ).rejects.toMatchObject({ responseStatusCode: 409 });
    expect(mocks.removeDelete).toHaveBeenCalledWith(
      expect.objectContaining({
        queryParameters: { expectedPlanToken: 'v1.' + 'a'.repeat(43) },
      })
    );
    expect(mocks.movePost).not.toHaveBeenCalled();
    expect(mocks.deferPost).not.toHaveBeenCalled();
  });

  it('retains the named non-cooking original after a committed but lost removal reply', async () => {
    const session = createReplacementSession(
      {
        date: '2026-10-12',
        weekOffset: 0,
        dayIndex: 0,
        plan: {
          kind: 'notCooking',
          notCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
        },
        recipe: null,
        removalToken: 'captured',
      },
      { id: 'replacement', name: 'Curry', image: '' },
      'drop'
    );
    await continueReplacementSession(session, {
      active: () => true,
      read: async () => ({ status: 0, recipe: null, nonCooking: null }),
      dispose: async () => {
        throw new Error('Reply lost');
      },
      save: vi.fn(),
      feedback: vi.fn(),
    });
    expect(session.disposed).toBe(true);
    expect(session.disposition?.recipeName).toBe('Birthday dinner');
  });

  it('disposeReplacementOriginal projects spillover for next_week and destinationDate for tomorrow', async () => {
    mocks.movePost.mockResolvedValueOnce({
      data: {
        moved: true,
        destinationDate: '2026-11-02',
        scheduledWeekOffset: 3,
        refreshComplete: true,
      },
    });
    const nextWeek = await disposeReplacementOriginal(
      {
        weekOffset: 0,
        dayIndex: 1,
        date: '2026-10-13',
        referenceWeekStartDate: '2026-10-12',
        recipe: { id: 'r-1', name: 'Pasta', image: '' } as any,
      },
      'next_week'
    );
    expect(nextWeek).toEqual({
      action: 'next_week',
      recipeName: 'Pasta',
      sourceDate: '2026-10-13',
      destinationDate: '2026-11-02',
      spillover: true,
    });

    mocks.movePost.mockResolvedValueOnce({
      data: {
        moved: true,
        destinationDate: '2026-10-15',
        refreshComplete: true,
      },
    });
    const tomorrow = await disposeReplacementOriginal(
      {
        weekOffset: 0,
        dayIndex: 1,
        date: '2026-10-13',
        referenceWeekStartDate: '2026-10-12',
        recipe: { id: 'r-1', name: 'Pasta', image: '' } as any,
      },
      'tomorrow'
    );
    expect(tomorrow).toEqual({
      action: 'tomorrow',
      recipeName: 'Pasta',
      sourceDate: '2026-10-13',
      destinationDate: '2026-10-15',
    });
  });
});
