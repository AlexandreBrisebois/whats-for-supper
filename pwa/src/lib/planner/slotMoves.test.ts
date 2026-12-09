import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  movePost: vi.fn(),
}));

vi.mock('@microsoft/kiota-abstractions', () => ({
  DateOnly: { parse: (value: string) => value },
}));

vi.mock('@/lib/api/api-client', () => ({
  apiClient: {
    api: {
      schedule: {
        move: { post: mocks.movePost },
      },
    },
  },
}));

vi.mock('@/lib/api/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/planner')>()),
  getSchedule: vi.fn(),
}));

import { getSchedule } from '@/lib/api/planner';
import { useUiStore } from '@/store/uiStore';
import { deferToFollowingWeek, formatTomorrowMoveConfirmation, moveTomorrow } from './slotMoves';

describe('slotMoves', () => {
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

  it('defers offset one to offset two using the captured reference and exact source date', async () => {
    await deferToFollowingWeek({
      weekOffset: 1,
      referenceWeekStartDate: '2026-10-12',
      dayIndex: 2,
      date: '2026-10-21',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    });
    expect(mocks.movePost).toHaveBeenLastCalledWith(
      {
        weekOffset: 1,
        fromIndex: 2,
        sourceDate: '2026-10-21',
        recipeId: '550e8400-e29b-41d4-a716-446655440000',
        intent: 'defer',
        targetWeekOffset: 2,
      },
      {
        queryParameters: { referenceWeekStartDate: '2026-10-12' },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
  });

  it.each([0, 2])(
    'defers captured source offset %i to its following week after clock rollover',
    async (weekOffset) => {
      const date = weekOffset === 0 ? '2026-10-14' : '2026-10-28';
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-10-19T12:00:00Z'));
      try {
        await deferToFollowingWeek({
          weekOffset,
          referenceWeekStartDate: '2026-10-12',
          dayIndex: 2,
          date,
          recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
        });
        expect(mocks.movePost).toHaveBeenLastCalledWith(
          expect.objectContaining({
            intent: 'defer',
            sourceDate: date,
            targetWeekOffset: weekOffset + 1,
          }),
          {
            queryParameters: {
              referenceWeekStartDate: '2026-10-12',
            },
            options: [expect.objectContaining({ maxRetries: 0 })],
          }
        );
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each([0, 1, 2])(
    'uses exact-source defer for Search/Browse offset %i and retains a spillover destination',
    async (weekOffset) => {
      const date = `2026-10-${14 + weekOffset * 7}`;
      const destinationDate = new Date(Date.UTC(2026, 9, 12 + (weekOffset + 2) * 7))
        .toISOString()
        .slice(0, 10);
      mocks.movePost.mockResolvedValueOnce({
        data: {
          moved: true,
          sourceDate: date,
          destinationDate,
          scheduledWeekOffset: weekOffset + 2,
          refreshComplete: true,
          message: 'Full week',
        },
      });
      const result = await deferToFollowingWeek({
        weekOffset,
        referenceWeekStartDate: '2026-10-12',
        dayIndex: 2,
        date,
        recipe: { id: 'original' } as any,
      });
      expect(mocks.movePost).toHaveBeenCalledWith(
        {
          weekOffset,
          fromIndex: 2,
          sourceDate: date,
          recipeId: 'original',
          intent: 'defer',
          targetWeekOffset: weekOffset + 1,
        },
        {
          queryParameters: { referenceWeekStartDate: '2026-10-12' },
          options: [expect.objectContaining({ maxRetries: 0 })],
        }
      );
      expect(result).toMatchObject({
        data: { destinationDate, scheduledWeekOffset: weekOffset + 2 },
      });
    }
  );

  it.each([
    {},
    { moved: false, destinationDate: '2026-10-26', scheduledWeekOffset: 2 },
    { moved: true, destinationDate: '2026-10-32', scheduledWeekOffset: 2 },
    { moved: true, destinationDate: '2027-02-31', scheduledWeekOffset: 20 },
    { moved: true, destinationDate: '2026-10-21', scheduledWeekOffset: 1 },
    { moved: true, destinationDate: '2026-11-02', scheduledWeekOffset: 2 },
  ])('blocks Next Week without a coherent following-week destination: %j', async (data) => {
    mocks.movePost.mockResolvedValueOnce({ data });
    await expect(
      deferToFollowingWeek({
        weekOffset: 1,
        dayIndex: 2,
        date: '2026-10-21',
        referenceWeekStartDate: '2026-10-12',
        recipe: { id: 'original' } as any,
      })
    ).rejects.toThrow();
  });

  it('does not lock source in WeakMap when defer returns 200 { moved: false }', async () => {
    const source = {
      weekOffset: 1,
      dayIndex: 2,
      date: '2026-10-21',
      referenceWeekStartDate: '2026-10-12',
      recipe: { id: 'original' } as any,
    };
    mocks.movePost.mockResolvedValueOnce({
      data: { moved: false, destinationDate: '2026-10-26', scheduledWeekOffset: 2 },
    });

    await expect(deferToFollowingWeek(source)).rejects.toThrow(
      'The original meal could not be confirmed. Review your plan before choosing again.'
    );
    expect(getSchedule).not.toHaveBeenCalled();

    const retryResult = await deferToFollowingWeek(source);
    expect(retryResult.data.moved).toBe(true);
    expect(mocks.movePost).toHaveBeenCalledTimes(2);
  });

  it('retains an acknowledged defer and never repeats it after a replacement rejection', async () => {
    const source = {
      weekOffset: 1,
      dayIndex: 2,
      date: '2026-10-21',
      referenceWeekStartDate: '2026-10-12',
      recipe: { id: 'original' } as any,
    };
    mocks.movePost.mockResolvedValueOnce({
      data: {
        moved: true,
        destinationDate: '2026-11-02',
        scheduledWeekOffset: 3,
        refreshComplete: true,
        message: 'Full week',
      },
    });
    await deferToFollowingWeek(source);
    await deferToFollowingWeek(source);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });

  it('does not replay a lost defer reply, even with an empty source', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      days: [{ date: '2026-10-21', recipe: null, status: 0 }],
    } as any);
    mocks.movePost.mockRejectedValueOnce(new Error('Reply lost'));
    const source = {
      weekOffset: 1,
      dayIndex: 2,
      date: '2026-10-21',
      referenceWeekStartDate: '2026-10-12',
      recipe: { id: 'original' } as any,
    };
    await expect(deferToFollowingWeek(source)).rejects.toThrow();
    await expect(deferToFollowingWeek(source)).rejects.toThrow();
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
    expect(getSchedule).toHaveBeenCalled();
  });

  it('forwards cookedDisposition and sourceNonCooking and warns on refreshComplete === false', async () => {
    const addToast = vi.spyOn(useUiStore.getState(), 'addToast');
    mocks.movePost.mockResolvedValueOnce({
      data: {
        moved: true,
        sourceDate: '2026-10-14',
        destinationDate: '2026-10-19',
        scheduledWeekOffset: 1,
        affectedWeekStartDates: ['2026-10-12', '2026-10-19'],
        refreshComplete: false,
        message: 'Moved Pasta to Monday, October 19.',
      },
    });
    const result = await deferToFollowingWeek(
      {
        weekOffset: 0,
        dayIndex: 2,
        date: '2026-10-14',
        referenceWeekStartDate: '2026-10-12',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      },
      { kind: 'eating_out', customLabel: null },
      { cookedDisposition: 'preserve' }
    );
    expect(result.data.refreshComplete).toBe(false);
    expect(mocks.movePost).toHaveBeenLastCalledWith(
      {
        weekOffset: 0,
        fromIndex: 2,
        sourceDate: '2026-10-14',
        recipeId: '550e8400-e29b-41d4-a716-446655440000',
        intent: 'defer',
        targetWeekOffset: 1,
        sourceNonCooking: { kind: 'eating_out', customLabel: null },
        cookedDisposition: 'preserve',
      },
      {
        queryParameters: { referenceWeekStartDate: '2026-10-12' },
        options: [expect.objectContaining({ maxRetries: 0 })],
      }
    );
    expect(addToast).toHaveBeenCalledWith({
      type: 'warning',
      message: 'Meal moved. Some updates could not refresh. Refresh your plan to check it.',
    });
    addToast.mockRestore();
  });

  it('supports sourceNonCooking without a headline recipe in deferToFollowingWeek and moveTomorrow', async () => {
    await deferToFollowingWeek(
      {
        weekOffset: 0,
        dayIndex: 2,
        date: '2026-10-14',
        referenceWeekStartDate: '2026-10-12',
        recipe: null,
      },
      { kind: 'eating_out', customLabel: 'Bistro' }
    );
    expect(mocks.movePost).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: 'defer',
        sourceNonCooking: { kind: 'eating_out', customLabel: 'Bistro' },
      }),
      expect.anything()
    );
    expect(mocks.movePost.mock.calls.at(-1)?.[0]).not.toHaveProperty('recipeId');

    await moveTomorrow(
      {
        weekOffset: 0,
        dayIndex: 2,
        date: '2026-10-14',
        referenceWeekStartDate: '2026-10-12',
        recipe: null,
      },
      { kind: 'eating_out', customLabel: 'Bistro' }
    );
    expect(mocks.movePost).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: 'tomorrow',
        sourceNonCooking: { kind: 'eating_out', customLabel: 'Bistro' },
      }),
      expect.anything()
    );
    expect(mocks.movePost.mock.calls.at(-1)?.[0]).not.toHaveProperty('recipeId');
  });

  it('Tomorrow requires an explicit committed result and preserves Movement was not confirmed without locking source', async () => {
    mocks.movePost.mockResolvedValueOnce({ data: { moved: false, message: 'Not moved' } });
    const slot = {
      weekOffset: 0,
      dayIndex: 6,
      date: '2026-10-11',
      referenceWeekStartDate: '2026-10-05',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    };
    await expect(moveTomorrow(slot)).rejects.toMatchObject({
      name: 'TomorrowMoveError',
      message: 'Movement was not confirmed.',
    });
    expect(getSchedule).not.toHaveBeenCalled();
    expect(mocks.movePost).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: 'tomorrow',
        fromIndex: 6,
        toIndex: 0,
        targetWeekOffset: 1,
      }),
      expect.anything()
    );

    const retryResult = await moveTomorrow(slot);
    expect(retryResult.moved).toBe(true);
    expect(mocks.movePost).toHaveBeenCalledTimes(2);
  });

  it.each([400, 401, 403, 404, 409])(
    'preserves known Tomorrow rejection status %i for retained recovery',
    async (responseStatusCode) => {
      mocks.movePost.mockRejectedValueOnce(
        Object.assign(new Error('Rejected'), { responseStatusCode })
      );
      const source = {
        weekOffset: 0,
        dayIndex: 6,
        date: '2026-10-11',
        referenceWeekStartDate: '2026-10-05',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      };
      await expect(moveTomorrow(source)).rejects.toMatchObject({
        name: 'TomorrowMoveError',
        responseStatusCode,
      });
      expect(getSchedule).not.toHaveBeenCalled();
      expect(mocks.movePost).toHaveBeenCalledTimes(1);

      const retryResult = await moveTomorrow(source);
      expect(retryResult.moved).toBe(true);
      expect(mocks.movePost).toHaveBeenCalledTimes(2);
    }
  );

  it('does not replay a committed Tomorrow when replacement needs another attempt', async () => {
    mocks.movePost.mockResolvedValue({ data: { moved: true, refreshComplete: true } });
    const slot = {
      weekOffset: 0,
      dayIndex: 6,
      date: '2026-10-11',
      referenceWeekStartDate: '2026-10-05',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    };
    await moveTomorrow(slot);
    await moveTomorrow(slot);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });

  it('rereads unknown outcomes and blocks a blind repeat even when the reread fails', async () => {
    vi.mocked(getSchedule).mockRejectedValue(new Error('offline'));
    mocks.movePost.mockRejectedValue(new Error('response lost'));
    const slot = {
      weekOffset: 0,
      dayIndex: 6,
      date: '2026-10-11',
      referenceWeekStartDate: '2026-10-05',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    };
    await expect(moveTomorrow(slot)).rejects.toThrow();
    await expect(moveTomorrow(slot)).rejects.toThrow();
    expect(getSchedule).toHaveBeenCalled();
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });

  it('refreshes every server-reported week with noRetry after an incomplete refresh', async () => {
    vi.mocked(getSchedule).mockResolvedValue(undefined);
    mocks.movePost.mockResolvedValueOnce({
      data: {
        moved: true,
        refreshComplete: false,
        affectedWeekStartDates: ['2026-10-05', '2026-10-12', '2026-10-19', '2026-10-26'],
      },
    });
    const source = {
      weekOffset: 0,
      dayIndex: 6,
      date: '2026-10-11',
      referenceWeekStartDate: '2026-10-05',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    };
    await moveTomorrow(source);
    expect(getSchedule).toHaveBeenCalledWith(2, '2026-10-05', true);
    expect(getSchedule).toHaveBeenCalledWith(3, '2026-10-05', true);
    await moveTomorrow(source);
    expect(mocks.movePost).toHaveBeenCalledTimes(1);
  });

  it('disables transport retries for the non-idempotent Tomorrow request', async () => {
    mocks.movePost.mockResolvedValueOnce({ data: { moved: true, refreshComplete: true } });
    await moveTomorrow({
      weekOffset: 0,
      dayIndex: 6,
      date: '2026-10-11',
      referenceWeekStartDate: '2026-10-05',
      recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
    });
    expect(mocks.movePost.mock.calls[0]?.[1]?.options).toEqual(
      expect.arrayContaining([expect.objectContaining({ maxRetries: 0 })])
    );
  });

  describe('moveTomorrow sourceNonCooking', () => {
    it('sends sourceNonCooking for full non-cooking plans while staying compatible with legacy order_in', async () => {
      const baseSlot = () => ({
        weekOffset: 0,
        dayIndex: 5,
        date: '2026-11-21',
        referenceWeekStartDate: '2026-11-16',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      });

      await moveTomorrow(baseSlot(), { kind: 'eating_out', customLabel: null });
      expect(mocks.movePost).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: 'tomorrow',
          sourceNonCooking: { kind: 'eating_out', customLabel: null },
        }),
        expect.anything()
      );
      expect(mocks.movePost.mock.calls.at(-1)?.[0]).not.toHaveProperty('sourceDisposition');

      await moveTomorrow(baseSlot(), { kind: 'custom', customLabel: "Supper at Grandma's" });
      expect(mocks.movePost).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: 'tomorrow',
          sourceNonCooking: { kind: 'custom', customLabel: "Supper at Grandma's" },
        }),
        expect.anything()
      );

      await moveTomorrow(baseSlot(), 'order_in');
      expect(mocks.movePost).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: 'tomorrow',
          sourceDisposition: 'order_in',
        }),
        expect.anything()
      );
    });
  });

  describe('Slice 4 anchored Tomorrow reread and landing date confirmation', () => {
    it('rereads weekOffset + 1 with noRetry on unknown Tomorrow outcome even when source is Friday (dayIndex 4)', async () => {
      vi.mocked(getSchedule).mockResolvedValue(undefined);
      mocks.movePost.mockRejectedValueOnce(new Error('network timeout'));

      const fridaySlot = {
        weekOffset: 0,
        dayIndex: 4,
        date: '2026-10-09',
        referenceWeekStartDate: '2026-10-05',
        recipe: { id: '550e8400-e29b-41d4-a716-446655440000' } as any,
      };

      await expect(moveTomorrow(fridaySlot)).rejects.toThrow();
      expect(getSchedule).toHaveBeenCalledWith(0, '2026-10-05', true);
      expect(getSchedule).toHaveBeenCalledWith(1, '2026-10-05', true);
    });

    it('formats Tomorrow confirmation naming actual landing date when destinationDate skips anchored days', () => {
      expect(formatTomorrowMoveConfirmation('Pasta', '2026-05-08', '2026-05-11')).toBe(
        'Pasta moved to Monday, May 11.'
      );
      expect(formatTomorrowMoveConfirmation('Pasta', '2026-05-08', '2026-05-09')).toBeNull();
    });
  });
});
