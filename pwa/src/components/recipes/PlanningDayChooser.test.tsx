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
  tWithVars: (_key: string, fallback: string, vars: Record<string, string | number>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_, k) => String(vars[k] ?? '')),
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

  it('shows multi-dish secondary text and Add or replace cue on editable meal days, but omits Add on past or fully prepared days', async () => {
    mocks.getSchedule.mockResolvedValue({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-06',
        capturedAtUtc: '2026-05-06T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-07T00:00:00Z',
      },
      days: [
        // Monday (past meal day)
        {
          date: '2026-05-04',
          status: 0,
          occurrenceId: 'occ-past',
          removalToken: 'tok-past',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-past', name: 'Past Stew', image: '' } }],
          },
        },
        // Tuesday (past cooked)
        {
          date: '2026-05-05',
          status: 2,
          occurrenceId: 'occ-past-cooked',
          removalToken: 'tok-pc',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-pc', name: 'Tacos', image: '' } }],
          },
        },
        // Wednesday (today, editable single-dish meal)
        {
          date: '2026-05-06',
          status: 0,
          occurrenceId: 'occ-today',
          removalToken: 'tok-today',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-curry', name: 'Curry', image: '' } }],
          },
        },
        // Thursday (future, fully prepared meal via status 2 / preparation)
        {
          date: '2026-05-07',
          status: 2,
          occurrenceId: 'occ-prep',
          removalToken: 'tok-prep',
          preparation: { preparedOn: '2026-05-06', preparedAtUtc: '2026-05-06T11:00:00Z' },
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-prep', name: 'Baked Ziti', image: '' } }],
          },
        },
        // Friday (future, empty)
        {
          date: '2026-05-08',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        // Saturday (future, multi-dish editable meal)
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: 'occ-sat',
          removalToken: 'tok-sat',
          plan: {
            kind: 'meal',
            dishes: [
              { role: 'main', recipe: { id: 'r-lasagna', name: 'Lasagna', image: '' } },
              { role: 'side', recipe: { id: 'r-salad', name: 'Caesar Salad', image: '' } },
            ],
          },
        },
        // Sunday (future, empty)
        {
          date: '2026-05-10',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
      ],
    });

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
      expect(screen.getByTestId('planning-day-5')).toHaveTextContent('Lasagna · with Caesar Salad')
    );

    // Editable current/future meal rows show "Tap to add as side or replace"
    expect(screen.getByTestId('planning-day-2')).toHaveTextContent('Tap to add as side or replace');
    expect(screen.getByTestId('planning-day-5')).toHaveTextContent('Tap to add as side or replace');

    // Past meal row and upcoming fully prepared meal row do NOT offer Add
    expect(screen.getByTestId('planning-day-0')).not.toHaveTextContent(
      /Tap to add as side or replace|Add or replace|\bAdd\b/
    );
    expect(screen.getByTestId('planning-day-1')).not.toHaveTextContent(
      /Tap to add as side or replace|Add or replace|\bAdd\b/
    );
    expect(screen.getByTestId('planning-day-3')).not.toHaveTextContent(
      /Tap to add as side or replace|Add or replace|\bAdd\b/
    );

    // Selecting Saturday passes isPast: false and full dishes
    fireEvent.click(screen.getByTestId('planning-day-5'));
    expect(selected[0]).toMatchObject({
      date: '2026-05-09',
      isPast: false,
      occurrenceId: 'occ-sat',
    });
    // Selecting Monday passes isPast: true
    fireEvent.click(screen.getByTestId('planning-day-0'));
    expect(selected[1]).toMatchObject({
      date: '2026-05-04',
      isPast: true,
    });
  });

  it('shows Voting open for Open hosting days and Add-only for Chosen hosting days', async () => {
    mocks.getSchedule.mockResolvedValueOnce({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-06',
        capturedAtUtc: '2026-05-06T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-07T00:00:00Z',
      },
      days: [
        {
          date: '2026-05-04',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-05',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-06',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-07',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: {
            kind: 'hosting',
            occasionId: 'occ-open',
            title: "Grandma's Birthday",
            status: 'open',
            canShare: true,
            votedCount: 1,
            voterCount: 3,
            headcount: 3,
          },
        },
        {
          date: '2026-05-08',
          status: 0,
          occurrenceId: 'occ-supper-chosen',
          removalToken: null,
          plan: {
            kind: 'hosting',
            occasionId: 'occ-chosen',
            title: 'Friday Feast',
            status: 'chosen',
            canShare: true,
            votedCount: 3,
            voterCount: 3,
            headcount: 4,
            dishes: [{ role: 'main', recipe: { id: 'r-1', name: 'Lasagna', image: '' } }],
          },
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

    const selected: PlannerSlot[] = [];
    render(
      <PlanningDayChooser
        reference="2026-05-04"
        weekOffset={0}
        onSelect={(slot) => selected.push(slot)}
        onClose={vi.fn()}
      />
    );

    const openRow = await screen.findByTestId('planning-day-3');
    expect(openRow).toHaveTextContent("Grandma's Birthday · Voting open");
    expect(openRow).toHaveTextContent('Manage occasion');
    expect(openRow).not.toHaveTextContent('No supper planned');

    const chosenRow = screen.getByTestId('planning-day-4');
    expect(chosenRow).toHaveTextContent('Lasagna');
    expect(chosenRow).toHaveTextContent("Add to Friday's supper");
    expect(chosenRow).not.toHaveTextContent(/replace/i);
  });

  it('shows Add to <Title> vote cue for an open non-past hosting day when a recipe is selected', async () => {
    mocks.getSchedule.mockResolvedValueOnce({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-06',
        capturedAtUtc: '2026-05-06T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-07T00:00:00Z',
      },
      days: [
        {
          date: '2026-05-04',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-05',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-06',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        {
          date: '2026-05-07',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: {
            kind: 'hosting',
            occasionId: 'occ-open',
            title: "Grandma's Birthday",
            status: 'open',
            canShare: true,
            votedCount: 1,
            voterCount: 3,
            headcount: 3,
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

    render(
      <PlanningDayChooser
        reference="2026-05-04"
        weekOffset={0}
        selectedRecipeId="r-new"
        onSelect={vi.fn()}
        onClose={vi.fn()}
      />
    );

    const openRow = await screen.findByTestId('planning-day-3');
    expect(openRow).toHaveTextContent("Add to Grandma's Birthday's vote");
    expect(openRow).not.toHaveTextContent('Manage occasion');
  });

  it('disables past empty days while keeping past planned days interactive and renders a single 2-zone cue per row', async () => {
    mocks.getSchedule.mockResolvedValueOnce({
      calendar: {
        timeZone: 'UTC',
        today: '2026-05-06',
        capturedAtUtc: '2026-05-06T12:00:00Z',
        currentWeekStartDate: '2026-05-04',
        referenceWeekStartDate: '2026-05-04',
        nextDayAtUtc: '2026-05-07T00:00:00Z',
      },
      days: [
        // Past empty day -> disabled
        {
          date: '2026-05-04',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        // Past planned day -> clickable for review
        {
          date: '2026-05-05',
          status: 2,
          occurrenceId: 'occ-past',
          removalToken: 'tok-past',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-past', name: 'Past Stew', image: '' } }],
          },
        },
        // Today editable meal
        {
          date: '2026-05-06',
          status: 0,
          occurrenceId: 'occ-today',
          removalToken: 'tok-today',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-curry', name: 'Curry', image: '' } }],
          },
        },
        // Future empty
        {
          date: '2026-05-07',
          status: 0,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        // Future voting
        {
          date: '2026-05-08',
          status: 4,
          occurrenceId: null,
          removalToken: null,
          plan: { kind: 'empty' },
        },
        // Future already in meal
        {
          date: '2026-05-09',
          status: 0,
          occurrenceId: 'occ-dup',
          removalToken: 'tok-dup',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-selected', name: 'Selected', image: '' } }],
          },
        },
        // Future non-cooking
        {
          date: '2026-05-10',
          status: 3,
          occurrenceId: 'occ-nc',
          removalToken: 'tok-nc',
          plan: { kind: 'notCooking', notCooking: { kind: 'order_in', customLabel: null } },
        },
      ],
    });

    const onSelect = vi.fn();
    render(
      <PlanningDayChooser
        reference="2026-05-04"
        weekOffset={0}
        selectedRecipeId="r-selected"
        onSelect={onSelect}
        onClose={vi.fn()}
      />
    );

    const pastEmpty = await screen.findByTestId('planning-day-0');
    expect(pastEmpty).toBeDisabled();
    expect(pastEmpty).toHaveTextContent('Past');
    expect(pastEmpty).toHaveTextContent('No supper planned');
    fireEvent.click(pastEmpty);
    expect(onSelect).not.toHaveBeenCalled();

    const pastPlanned = screen.getByTestId('planning-day-1');
    expect(pastPlanned).toBeEnabled();
    expect(pastPlanned).toHaveTextContent('Review plan');
    fireEvent.click(pastPlanned);
    expect(onSelect).toHaveBeenCalledTimes(1);

    // Every row has at most one 2-zone cue element inside the header line
    for (let i = 0; i < 7; i++) {
      const row = screen.getByTestId(`planning-day-${i}`);
      const cues = row.querySelectorAll('[data-testid="planning-day-cue"]');
      expect(cues).toHaveLength(1);
    }
    expect(screen.getByTestId('planning-day-2')).toHaveTextContent('Tap to add as side or replace');
    expect(screen.getByTestId('planning-day-3')).toHaveTextContent('Plan');
    expect(screen.getByTestId('planning-day-4')).toHaveTextContent('Open vote in Planner');
    expect(screen.getByTestId('planning-day-5')).toHaveTextContent(
      'Already in this supper · Open in Planner'
    );
    expect(screen.getByTestId('planning-day-6')).toHaveTextContent('Replace plan');
  });
});
