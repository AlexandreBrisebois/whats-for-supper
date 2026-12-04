import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
}));

vi.mock('@/lib/api/planner', () => ({
  getSchedule: (...args: unknown[]) => mocks.getSchedule(...args),
  normalizeScheduleRecipe: (recipe: unknown) =>
    recipe && typeof recipe === 'object' && 'id' in recipe ? recipe : null,
}));

vi.mock('@/locales', () => ({
  getLocale: () => 'en',
  t: (_key: string, fallback: string) => fallback,
}));

import { PlanningDayChooser } from './PlanningDayChooser';

describe('PlanningDayChooser', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-04',
        capturedAtUtc: '2026-05-04T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-05T00:00:00Z',
      },
      days: [
        {
          date: '2026-05-04',
          status: 0,
          occurrenceId: 'occ-meal-0',
          removalToken: 'tok-0',
          plan: {
            kind: 'meal',
            dishes: [
              {
                role: 'main',
                recipe: { id: 'recipe-1', name: 'Roast Chicken', image: '/chicken.jpg' },
              },
            ],
          },
        },
        {
          date: '2026-05-05',
          status: 3,
          occurrenceId: 'occ-nc-1',
          removalToken: 'tok-1',
          plan: {
            kind: 'notCooking',
            notCooking: { kind: 'order_in', customLabel: 'Thai palace' },
          },
        },
        {
          date: '2026-05-06',
          status: 3,
          occurrenceId: 'occ-mys-2',
          removalToken: 'tok-2',
          plan: {
            kind: 'mystery',
          },
        },
        {
          date: '2026-05-07',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: {
            kind: 'empty',
          },
        },
        {
          date: '2026-05-08',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-10',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
      ],
    });
  });

  it('populates normalized plan and occurrenceId on PlannerSlot when selecting meal, non-cooking, mystery, and empty days', async () => {
    const selected: PlannerSlot[] = [];
    render(
      <PlanningDayChooser
        reference="2026-05-04"
        weekOffset={0}
        onSelect={(slot) => selected.push(slot)}
        onClose={vi.fn()}
      />
    );

    await waitFor(() =>
      expect(screen.getByTestId('planning-day-0')).toHaveTextContent('Roast Chicken')
    );
    expect(screen.getByTestId('planning-day-1')).toHaveTextContent('Take Out · Thai palace');
    expect(screen.getByTestId('planning-day-2')).toHaveTextContent('Mystery night');
    expect(screen.getByTestId('planning-day-3')).toHaveTextContent('No supper planned');

    fireEvent.click(screen.getByTestId('planning-day-0'));
    fireEvent.click(screen.getByTestId('planning-day-1'));
    fireEvent.click(screen.getByTestId('planning-day-2'));
    fireEvent.click(screen.getByTestId('planning-day-3'));

    expect(selected).toHaveLength(4);

    expect(selected[0]).toMatchObject({
      dayIndex: 0,
      date: '2026-05-04',
      occurrenceId: 'occ-meal-0',
      plan: {
        kind: 'meal',
        dishes: [
          {
            role: 'main',
            recipe: { id: 'recipe-1', name: 'Roast Chicken', image: '/chicken.jpg' },
          },
        ],
      },
    });

    expect(selected[1]).toMatchObject({
      dayIndex: 1,
      date: '2026-05-05',
      occurrenceId: 'occ-nc-1',
      plan: {
        kind: 'notCooking',
        notCooking: { kind: 'order_in', customLabel: 'Thai palace' },
      },
    });

    expect(selected[2]).toMatchObject({
      dayIndex: 2,
      date: '2026-05-06',
      occurrenceId: 'occ-mys-2',
      plan: { kind: 'mystery' },
    });

    expect(selected[3]).toMatchObject({
      dayIndex: 3,
      date: '2026-05-07',
      occurrenceId: null,
      plan: { kind: 'empty' },
    });
  });
});
