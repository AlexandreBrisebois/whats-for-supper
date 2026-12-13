import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/planner', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/planner')>()),
  assignRecipeToDay: vi.fn(),
  getSchedule: vi.fn(),
}));

import { assignRecipeToDay, getSchedule } from '@/lib/api/planner';
import { assignRecipeToEmptySlot, findFirstOpenPlannerSlot, getPlannerSlot } from './slotQueries';

const calendar = {
  timeZone: 'UTC',
  today: '2026-10-12',
  capturedAtUtc: '2026-10-12T12:00:00Z',
  currentWeekStartDate: '2026-10-12',
  referenceWeekStartDate: '2026-10-12',
  nextDayAtUtc: '2026-10-13T00:00:00Z',
};

describe('slotQueries', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('first-open placement skips recipe-free non-cooking days', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      calendar,
      days: [
        { day: 'Mon', date: '2026-10-12', status: 3, recipe: null },
        { day: 'Tue', date: '2026-10-13', status: 0, recipe: null },
        ...Array.from({ length: 5 }, (_, i) => ({
          date: `2026-10-${14 + i}`,
          status: 0,
          recipe: null,
        })),
      ],
    } as any);

    expect(await findFirstOpenPlannerSlot(0, 0, 1)).toEqual({
      weekOffset: 0,
      dayIndex: 1,
      referenceWeekStartDate: '2026-10-12',
    });
  });

  it('rejects a dated slot when the server cannot supply authoritative calendar context', async () => {
    vi.mocked(getSchedule).mockResolvedValueOnce({
      days: [
        '2026-10-05',
        '2026-10-06',
        '2026-10-07',
        '2026-10-08',
        '2026-10-09',
        '2026-10-10',
        '2026-10-11',
      ].map((date) => ({ date, recipe: null })),
    } as any);

    await expect(getPlannerSlot(0, 6, '2026-10-05')).rejects.toThrow(
      "Could not confirm today's date"
    );
  });

  it('guards a captured empty target so a competing supper cannot be overwritten', async () => {
    const recipe = { id: '550e8400-e29b-41d4-a716-446655440000', name: 'Curry', image: '' };
    vi.mocked(assignRecipeToDay).mockRejectedValueOnce(
      Object.assign(new Error('Changed plan'), { responseStatusCode: 409 })
    );
    await expect(assignRecipeToEmptySlot(1, 2, recipe, '2026-05-04')).rejects.toThrow(
      'Changed plan'
    );
    expect(assignRecipeToDay).toHaveBeenLastCalledWith(1, 2, recipe, '2026-05-04', true);
  });

  it('rejects assignRecipeToEmptySlot when referenceWeekStartDate is missing', async () => {
    const recipe = { id: '550e8400-e29b-41d4-a716-446655440000', name: 'Curry', image: '' };
    await expect(assignRecipeToEmptySlot(0, 0, recipe)).rejects.toThrow(
      "Could not confirm today's date"
    );
    expect(assignRecipeToDay).not.toHaveBeenCalled();
  });

  it('rejects a schedule response for a different absolute target date', async () => {
    vi.mocked(getSchedule).mockResolvedValueOnce({
      calendar,
      days: [{ date: '2026-10-12', status: 0, recipe: null }],
    } as any);
    await expect(getPlannerSlot(1, 0, '2026-10-12')).rejects.toThrow();
  });

  describe('dated recommendation safety', () => {
    it.each([
      { status: 0, removalToken: 'saved' },
      { status: 0, plan: { kind: 'notCooking', notCooking: { kind: 'order_in' } } },
      { status: 2 },
      { status: 4 },
    ])('skips persisted or protected supper %j', async (occupied) => {
      vi.mocked(getSchedule).mockResolvedValue({
        calendar,
        days: [
          { date: '2026-10-12', recipe: null, ...occupied },
          { date: '2026-10-13', status: 0, recipe: null },
          ...Array.from({ length: 5 }, (_, i) => ({
            date: `2026-10-${14 + i}`,
            status: 0,
            recipe: null,
          })),
        ],
      } as any);
      expect(await findFirstOpenPlannerSlot(0, 0, 1)).toMatchObject({ dayIndex: 1 });
    });

    it.each([undefined, { calendar, days: [] }])(
      'blocks missing week data instead of scanning past it',
      async (missing) => {
        vi.mocked(getSchedule).mockResolvedValue(missing as any);
        await expect(findFirstOpenPlannerSlot(0, 0, 520)).rejects.toThrow();
        expect(getSchedule).toHaveBeenCalledTimes(1);
      }
    );

    it('retains authoritative non-cooking kind and label for explicit consent', async () => {
      vi.mocked(getSchedule).mockResolvedValue({
        calendar,
        days: [
          {
            date: '2026-10-12',
            status: 3,
            plan: {
              kind: 'notCooking',
              notCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
            },
            removalToken: 'saved',
          },
        ],
      } as any);
      expect(await getPlannerSlot(0, 0)).toMatchObject({
        plan: {
          kind: 'notCooking',
          notCooking: { kind: 'custom', customLabel: 'Birthday dinner' },
        },
        removalToken: 'saved',
      });
    });

    it('bounds a full calendar to the near-term scan horizon (12 weeks)', async () => {
      vi.mocked(getSchedule).mockImplementation(
        async (week = 0) =>
          ({
            calendar,
            days: Array.from({ length: 7 }, (_, i) => ({
              date: new Date(Date.parse('2026-10-12T00:00:00Z') + (week * 7 + i) * 86400000)
                .toISOString()
                .slice(0, 10),
              status: 0,
              removalToken: 'saved',
              recipe: null,
            })),
          }) as any
      );
      expect(await findFirstOpenPlannerSlot()).toBeNull();
      expect(getSchedule).toHaveBeenCalledTimes(12);
    });

    it('clamps oversized maxWeeksToScan to 12 and handles 0 weeks without requests', async () => {
      vi.mocked(getSchedule).mockImplementation(
        async (week = 0) =>
          ({
            calendar,
            days: Array.from({ length: 7 }, (_, i) => ({
              date: new Date(Date.parse('2026-10-12T00:00:00Z') + (week * 7 + i) * 86400000)
                .toISOString()
                .slice(0, 10),
              status: 0,
              removalToken: 'saved',
              recipe: null,
            })),
          }) as any
      );
      expect(await findFirstOpenPlannerSlot(0, 0, 520)).toBeNull();
      expect(getSchedule).toHaveBeenCalledTimes(12);

      vi.mocked(getSchedule).mockClear();
      expect(await findFirstOpenPlannerSlot(0, 0, 0)).toBeNull();
      expect(getSchedule).not.toHaveBeenCalled();
    });
  });

  it('blocks a partial occupied week instead of skipping an unknown Sunday', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      calendar,
      days: Array.from({ length: 6 }, (_, i) => ({
        date: `2026-10-${12 + i}`,
        status: 3,
        recipe: null,
      })),
    } as any);
    await expect(findFirstOpenPlannerSlot()).rejects.toThrow();
    expect(getSchedule).toHaveBeenCalledTimes(1);
  });

  it('rejects a server reference different from the captured explicit target', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      calendar,
      days: [{ date: '2026-10-12', status: 0, recipe: null }],
    } as any);
    await expect(getPlannerSlot(0, 0, '2026-10-05')).rejects.toThrow();
  });

  it('treats a generated empty non-cooking DTO as absence rather than Take Out', async () => {
    vi.mocked(getSchedule).mockResolvedValue({
      calendar,
      days: Array.from({ length: 7 }, (_, i) => ({
        date: `2026-10-${12 + i}`,
        status: 0,
        plan: { kind: 'empty' },
      })),
    } as any);
    expect((await getPlannerSlot(0, 0, '2026-10-12'))?.plan).toEqual({ kind: 'empty' });
    expect(await findFirstOpenPlannerSlot(0, 0, 1, '2026-10-12')).toMatchObject({ dayIndex: 0 });
  });

  describe('automatic deployment date lower bound', () => {
    it.each([
      ['2026-10-12', '2026-10-14', 0, 2],
      ['2026-10-05', '2026-10-14', 1, 2],
      ['2026-10-12', '2026-10-18', 0, 6],
      ['2026-10-12', '2026-10-19', 1, 0],
    ])(
      'skips empty past days from reference %s on %s',
      async (reference, today, weekOffset, dayIndex) => {
        vi.mocked(getSchedule).mockImplementation(
          async (week = 0) =>
            ({
              calendar: {
                timeZone: 'America/Toronto',
                today,
                currentWeekStartDate: today === '2026-10-19' ? today : '2026-10-12',
                referenceWeekStartDate: reference,
                capturedAtUtc: today + 'T16:00:00Z',
                nextDayAtUtc: new Date(Date.parse(today + 'T04:00:00Z') + 86400000).toISOString(),
              },
              days: Array.from({ length: 7 }, (_, i) => ({
                date: new Date(Date.parse(reference + 'T00:00:00Z') + (week * 7 + i) * 86400000)
                  .toISOString()
                  .slice(0, 10),
                status: 0,
                recipe: null,
              })),
            }) as any
        );
        vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-10-20T12:00:00Z'));
        try {
          expect(await findFirstOpenPlannerSlot(0, 0, 3, reference)).toEqual({
            weekOffset,
            dayIndex,
            referenceWeekStartDate: reference,
          });
          expect(getSchedule).toHaveBeenLastCalledWith(weekOffset, reference);
        } finally {
          vi.mocked(Date.now).mockRestore();
        }
      }
    );

    it('rejects incoherent dates rather than treating a malformed week as empty', async () => {
      vi.mocked(getSchedule).mockResolvedValue({
        calendar,
        days: Array.from({ length: 7 }, () => ({ date: '2026-10-12', status: 0 })),
      } as any);
      await expect(findFirstOpenPlannerSlot()).rejects.toThrow();
      expect(getSchedule).toHaveBeenCalledTimes(1);
    });
  });

  describe('PlannerSlot SupperPlan and occurrenceId projection', () => {
    it('populates plan and occurrenceId on getPlannerSlot for meal, notCooking, mystery, and empty days', async () => {
      const recipe = { id: 'r-slot', name: 'Baked Ziti', image: '/ziti.jpg' };

      vi.mocked(getSchedule).mockResolvedValueOnce({
        calendar,
        days: [
          {
            date: '2026-10-12',
            status: 0,
            occurrenceId: 'occ-1',
            plan: { kind: 'meal', dishes: [{ role: 'main', recipe }] },
            recipe,
          },
          {
            date: '2026-10-13',
            status: 3,
            occurrenceId: 'occ-2',
            plan: {
              kind: 'notCooking',
              notCooking: { kind: 'eating_out', customLabel: 'Bistro' },
            },
            recipe: null,
          },
        ],
      } as any);

      const mealSlot = await getPlannerSlot(0, 0, '2026-10-12');
      expect(mealSlot).toMatchObject({
        occurrenceId: 'occ-1',
        plan: { kind: 'meal', dishes: [{ role: 'main', recipe }] },
        recipe,
      });

      vi.mocked(getSchedule).mockResolvedValueOnce({
        calendar,
        days: [
          { date: '2026-10-12', status: 0, plan: { kind: 'empty' } },
          {
            date: '2026-10-13',
            status: 3,
            occurrenceId: 'occ-2',
            plan: { kind: 'mystery' },
          },
        ],
      } as any);
      const mysterySlot = await getPlannerSlot(0, 1, '2026-10-12');
      expect(mysterySlot).toMatchObject({
        occurrenceId: 'occ-2',
        plan: { kind: 'mystery' },
        recipe: null,
      });
    });

    it('findFirstOpenPlannerSlot checks plan.kind === empty', async () => {
      vi.mocked(getSchedule).mockResolvedValueOnce({
        calendar,
        days: [
          {
            date: '2026-10-12',
            status: 0,
            plan: {
              kind: 'meal',
              dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Soup', image: '' } }],
            },
          },
          { date: '2026-10-13', status: 0, plan: { kind: 'mystery' } },
          { date: '2026-10-14', status: 0, plan: { kind: 'empty' } },
          ...Array.from({ length: 4 }, (_, i) => ({
            date: `2026-10-${15 + i}`,
            status: 0,
            plan: { kind: 'empty' },
          })),
        ],
      } as any);

      expect(await findFirstOpenPlannerSlot(0, 0, 1, '2026-10-12')).toEqual({
        weekOffset: 0,
        dayIndex: 2,
        referenceWeekStartDate: '2026-10-12',
      });
    });
  });
});
