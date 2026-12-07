import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DateOnly } from '@microsoft/kiota-abstractions';

const mocks = vi.hoisted(() => ({
  getSchedule: vi.fn(),
  moveHostingDate: vi.fn(),
  weekSync: vi.fn().mockResolvedValue(undefined),
  weekSyncToday: vi.fn().mockResolvedValue(undefined),
  weekInit: vi.fn().mockResolvedValue(undefined),
  weekOffset: 0,
  matchMediaMatches: true,
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({ children, ...props }: React.HTMLAttributes<HTMLDivElement>) => (
      <div {...props}>{children}</div>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    getSchedule: mocks.getSchedule,
  };
});

vi.mock('@/lib/api/hosting', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/hosting')>();
  return {
    ...actual,
    moveHostingDate: mocks.moveHostingDate,
  };
});

vi.mock('@/store/weekStore', () => ({
  useWeekStore: {
    getState: () => ({
      calendar: {
        timeZone: 'UTC',
        today: '2026-12-16',
        currentWeekStartDate: '2026-12-14',
        referenceWeekStartDate: '2026-12-14',
        capturedAtUtc: '2026-12-16T12:00:00Z',
        nextDayAtUtc: '2026-12-17T00:00:00Z',
      },
      schedule: [],
      weekOffset: mocks.weekOffset,
      sync: mocks.weekSync,
      syncToday: mocks.weekSyncToday,
      init: mocks.weekInit,
    }),
  },
}));

import { setLocale } from '@/locales';
import { HostingDateConflictError } from '@/lib/api/hosting';
import { HostingFindDateSheet } from './HostingFindDateSheet';

function makeWeekResponse(weekOffset: number, daysOverride: Record<string, any> = {}) {
  const refMondayMs = Date.parse('2026-12-14T00:00:00Z');
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(refMondayMs + (weekOffset * 7 + i) * 86400000).toISOString().slice(0, 10);
    return (
      daysOverride[date] ?? {
        date,
        status: 0,
        plan: { kind: 'empty' },
        removalToken: null,
      }
    );
  });
  return {
    weekOffset,
    weekStartDate: days[0].date,
    calendar: {
      timeZone: 'UTC',
      today: '2026-12-16',
      currentWeekStartDate: '2026-12-14',
      referenceWeekStartDate: '2026-12-14',
      capturedAtUtc: '2026-12-16T12:00:00Z',
      nextDayAtUtc: '2026-12-17T00:00:00Z',
    },
    status: 0,
    days,
  };
}

describe('HostingFindDateSheet', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setLocale('en');
    mocks.matchMediaMatches = true;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('375px') ? mocks.matchMediaMatches : false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });

    mocks.getSchedule.mockImplementation(async (weekOffset: number) =>
      makeWeekResponse(weekOffset, {
        '2026-12-17': {
          date: '2026-12-17',
          status: 0,
          removalToken: 'tok-meal',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-tacos', name: 'Tacos', image: '' } }],
          },
        },
        '2026-12-18': {
          date: '2026-12-18',
          status: 0,
          plan: {
            kind: 'hosting',
            occasionId: 'occ-other',
            title: 'Other Party',
            status: 'open',
            canShare: false,
            votedCount: 0,
            voterCount: 1,
            headcount: 1,
          },
        },
        '2026-12-19': {
          date: '2026-12-19',
          status: 0,
          plan: {
            kind: 'hosting',
            occasionId: 'occ-1',
            title: "Grandma's Birthday",
            status: 'open',
            canShare: true,
            votedCount: 1,
            voterCount: 3,
            headcount: 3,
          },
        },
        '2026-12-20': {
          date: '2026-12-20',
          status: 3,
          removalToken: 'tok-nc',
          plan: { kind: 'notCooking', notCooking: { kind: 'order_in', customLabel: null } },
        },
        '2026-12-21': {
          date: '2026-12-21',
          status: 2,
          removalToken: 'tok-cooked',
          plan: {
            kind: 'meal',
            dishes: [
              {
                role: 'main',
                recipe: { id: 'r-chili', name: 'Beef Chili', image: '' },
                preparation: {
                  preparedOn: DateOnly.parse('2026-12-21')!,
                  preparedAtUtc: new Date('2026-12-21T18:00:00Z'),
                },
              },
            ],
          },
        },
      })
    );
  });

  it('renders 7-column month grid at >= 375px with meal/no-cook/hosting indicators and disables past and other occasions', async () => {
    mocks.matchMediaMatches = true;
    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const grid = await screen.findByTestId('hosting-find-date-grid');
    expect(grid).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-find-date-week-list')).toBeNull();

    // Past date disabled
    expect(screen.getByTestId('hosting-find-date-day-2026-12-15')).toBeDisabled();
    // Other occasion disabled with hosting marker
    const otherHostingDay = screen.getByTestId('hosting-find-date-day-2026-12-18');
    expect(otherHostingDay).toBeDisabled();
    expect(otherHostingDay).toHaveAttribute('data-plan-kind', 'hosting');
    // Meal & no-cook markers
    await waitFor(() => {
      expect(screen.getByTestId('hosting-find-date-day-2026-12-17')).toHaveAttribute(
        'data-plan-kind',
        'meal'
      );
      expect(screen.getByTestId('hosting-find-date-day-2026-12-20')).toHaveAttribute(
        'data-plan-kind',
        'notCooking'
      );
    });
  });

  it('renders PlanningDayChooser-style week list below 375px with 48x48 week controls and disabled other-occasion dates', async () => {
    mocks.matchMediaMatches = false;
    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const list = await screen.findByTestId('hosting-find-date-week-list');
    expect(list).toBeInTheDocument();
    expect(screen.queryByTestId('hosting-find-date-grid')).toBeNull();

    const prevBtn = screen.getByTestId('hosting-find-date-prev-week');
    const nextBtn = screen.getByTestId('hosting-find-date-next-week');
    expect(prevBtn).toHaveClass('min-h-[48px]', 'min-w-[48px]');
    expect(nextBtn).toHaveClass('min-h-[48px]', 'min-w-[48px]');

    await waitFor(() => {
      expect(screen.getByTestId('hosting-find-date-day-2026-12-18')).toBeDisabled();
    });
  });

  it('moves to a free future date after confirm and changes nothing on cancel', async () => {
    const onClose = vi.fn();
    const onMoved = vi.fn();
    const movedOverview = { id: 'occ-1', supperDate: DateOnly.parse('2026-12-26')! };
    mocks.moveHostingDate.mockResolvedValue({
      overview: movedOverview,
      displacedDestinationDate: null,
    });

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={onClose}
        onMoved={onMoved}
      />
    );

    const freeDay = await screen.findByTestId('hosting-find-date-day-2026-12-26');
    fireEvent.click(freeDay);

    // Cancel changes nothing
    fireEvent.click(screen.getByTestId('hosting-find-date-cancel'));
    expect(mocks.moveHostingDate).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalledTimes(1);

    // Select again and confirm
    fireEvent.click(freeDay);
    const confirmBtn = screen.getByTestId('hosting-find-date-confirm');
    expect(confirmBtn).toHaveTextContent(/Move to Sat, Dec 26/i);
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mocks.moveHostingDate).toHaveBeenCalledWith(
        'occ-1',
        { date: '2026-12-26' },
        '2026-12-14'
      );
      expect(onMoved).toHaveBeenCalledWith({
        overview: movedOverview,
        displacedDestinationDate: null,
      });
    });
  });

  it('shows displaced-supper choices before confirming an occupied date and preserves Cooked disposition for Next Week', async () => {
    const onMoved = vi.fn();
    mocks.moveHostingDate.mockResolvedValue({
      overview: { id: 'occ-1', supperDate: DateOnly.parse('2026-12-21')! },
      displacedDestinationDate: '2026-12-28',
    });

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={onMoved}
      />
    );

    // Select meal date (Tacos)
    await waitFor(() => {
      expect(screen.getByTestId('hosting-find-date-day-2026-12-17')).toHaveAttribute(
        'data-plan-kind',
        'meal'
      );
    });
    fireEvent.click(screen.getByTestId('hosting-find-date-day-2026-12-17'));

    expect(screen.getByTestId('hosting-find-date-displaced')).toHaveTextContent('Tacos');
    expect(screen.getByTestId('hosting-find-date-displaced-tomorrow')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-find-date-displaced-next-week')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-find-date-displaced-drop')).toBeInTheDocument();
    expect(mocks.moveHostingDate).not.toHaveBeenCalled();

    // Select Cooked meal date (Beef Chili) and choose Save for next week -> Preserve cooked
    fireEvent.click(screen.getByTestId('hosting-find-date-day-2026-12-21'));
    expect(screen.getByTestId('hosting-find-date-displaced')).toHaveTextContent('Beef Chili');
    fireEvent.click(screen.getByTestId('hosting-find-date-displaced-next-week'));
    fireEvent.click(screen.getByTestId('hosting-find-date-cooked-preserve'));
    fireEvent.click(screen.getByTestId('hosting-find-date-confirm'));

    await waitFor(() => {
      expect(mocks.moveHostingDate).toHaveBeenCalledWith(
        'occ-1',
        {
          date: '2026-12-21',
          displaced: {
            action: 'next_week',
            expectedPlanToken: 'tok-cooked',
            cookedDisposition: 'preserve',
          },
        },
        '2026-12-14'
      );
      expect(onMoved).toHaveBeenCalled();
    });
  });

  it('recovers into displaced-supper choices if server returns 409 TARGET_DATE_OCCUPIED', async () => {
    mocks.moveHostingDate.mockRejectedValueOnce(
      new HostingDateConflictError('Occupied', 409, 'TARGET_DATE_OCCUPIED')
    );

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const freeDay = await screen.findByTestId('hosting-find-date-day-2026-12-26');
    fireEvent.click(freeDay);

    // Server updates Dec 26 to have a meal right before submit
    mocks.getSchedule.mockImplementation(async (weekOffset: number) =>
      makeWeekResponse(weekOffset, {
        '2026-12-26': {
          date: '2026-12-26',
          status: 0,
          removalToken: 'tok-new',
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main', recipe: { id: 'r-soup', name: 'Tomato Soup', image: '' } }],
          },
        },
      })
    );

    fireEvent.click(screen.getByTestId('hosting-find-date-confirm'));

    expect(await screen.findByTestId('hosting-find-date-displaced')).toHaveTextContent(
      'Tomato Soup'
    );
  });

  it('supports pre-selected initialTargetDate from drag and non-cooking Clear that supper', async () => {
    const onMoved = vi.fn();
    mocks.moveHostingDate.mockResolvedValue({
      overview: { id: 'occ-1', supperDate: DateOnly.parse('2026-12-20')! },
      displacedDestinationDate: null,
    });

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        initialTargetDate="2026-12-20"
        onClose={vi.fn()}
        onMoved={onMoved}
      />
    );

    const displaced = await screen.findByTestId('hosting-find-date-displaced');
    expect(displaced).toHaveTextContent('Take Out');
    expect(screen.queryByTestId('hosting-find-date-displaced-drop')).toBeNull();
    fireEvent.click(screen.getByTestId('hosting-find-date-confirm'));

    await waitFor(() => {
      expect(mocks.moveHostingDate).toHaveBeenCalledWith(
        'occ-1',
        {
          date: '2026-12-20',
          displaced: { action: 'drop', expectedPlanToken: 'tok-nc' },
        },
        '2026-12-14'
      );
      expect(onMoved).toHaveBeenCalled();
    });
  });

  it('informs the user when target date is a mystery night without showing Clear that supper', async () => {
    mocks.getSchedule.mockImplementation(async (offset: number) => ({
      calendar: { today: '2026-12-16', referenceWeekStartDate: '2026-12-14' },
      days:
        offset === 0
          ? [
              {
                date: '2026-12-19',
                status: 0,
                plan: {
                  kind: 'hosting',
                  occasionId: 'occ-1',
                  title: "Grandma's Birthday",
                  status: 'open',
                },
              },
              {
                date: '2026-12-20',
                status: 3,
                removalToken: 'tok-mys',
                plan: { kind: 'mystery', sourceType: 'mystery' },
              },
            ]
          : [],
    }));

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const mysteryDay = await screen.findByTestId('hosting-find-date-day-2026-12-20');
    fireEvent.click(mysteryDay);

    const displaced = await screen.findByTestId('hosting-find-date-displaced');
    expect(displaced).toHaveTextContent(/mystery night/i);
    expect(screen.queryByTestId('hosting-find-date-displaced-drop')).toBeNull();
  });

  it('handles 409 TARGET_DATE_HAS_OCCASION by showing conflict alert and disabling the target date', async () => {
    mocks.moveHostingDate.mockRejectedValueOnce(
      new HostingDateConflictError('Already has occasion', 409, 'TARGET_DATE_HAS_OCCASION')
    );

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const freeDay = await screen.findByTestId('hosting-find-date-day-2026-12-26');
    fireEvent.click(freeDay);
    fireEvent.click(screen.getByTestId('hosting-find-date-confirm'));

    expect(await screen.findByTestId('hosting-find-date-error')).toHaveTextContent(
      /already a hosting occasion/i
    );
  });

  it('renders as a full-viewport screen without negative-margin calendar grid overflow', async () => {
    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const panel = await screen.findByTestId('hosting-find-date-sheet');
    expect(panel).toHaveAttribute('role', 'dialog');
    expect(panel).toHaveAttribute('aria-modal', 'true');
    expect(panel.className).toContain('fixed');
    expect(panel.className).toContain('inset-0');
    expect(panel.className).toContain('h-dvh');
    expect(panel.className).toContain('w-full');
    expect(screen.queryByTestId('hosting-find-date-backdrop')).toBeNull();

    const grid = await screen.findByTestId('hosting-find-date-grid');
    for (const row of grid.querySelectorAll('.grid-cols-7')) {
      expect(row.className).not.toContain('-mx-4');
    }

    expect(screen.getByTestId('hosting-find-date-header')).toBeInTheDocument();
    expect(screen.getByTestId('hosting-find-date-footer')).toContainElement(
      screen.getByTestId('hosting-find-date-cancel')
    );
  });

  it('calls syncToday when moving an occasion onto Today while Planner is viewing another week', async () => {
    mocks.weekOffset = 1;
    const movedOverview = { id: 'occ-1', supperDate: DateOnly.parse('2026-12-16')! };
    mocks.moveHostingDate.mockResolvedValue({
      overview: movedOverview,
      displacedDestinationDate: null,
    });

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-26"
        weekOffset={1}
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const todayBtn = await screen.findByTestId('hosting-find-date-day-2026-12-16');
    fireEvent.click(todayBtn);
    fireEvent.click(screen.getByTestId('hosting-find-date-confirm'));

    await waitFor(() => {
      expect(mocks.weekSync).toHaveBeenCalledTimes(1);
      expect(mocks.weekSyncToday).toHaveBeenCalledTimes(1);
    });
    mocks.weekOffset = 0;
  });

  it('requires source cookedDisposition when the moving hosting supper has prepared dishes and passes it to moveHostingDate', async () => {
    mocks.getSchedule.mockImplementation(async (weekOffset: number) =>
      makeWeekResponse(weekOffset, {
        '2026-12-19': {
          date: '2026-12-19',
          status: 0,
          removalToken: 'tok-host',
          plan: {
            kind: 'hosting',
            occasionId: 'occ-1',
            title: "Grandma's Birthday",
            status: 'chosen',
            canShare: true,
            votedCount: 2,
            voterCount: 2,
            headcount: 4,
            dishes: [
              {
                role: 'main',
                recipe: { id: 'r-1', name: 'Lasagna', image: '' },
                preparation: null,
              },
              {
                role: 'dessert',
                recipe: { id: 'r-2', name: 'Tiramisu', image: '' },
                preparation: { preparedOn: '2026-12-18', preparedAtUtc: '2026-12-18T18:00:00Z' },
              },
            ],
          },
        },
      })
    );
    mocks.moveHostingDate.mockResolvedValue({
      overview: { id: 'occ-1', supperDate: DateOnly.parse('2026-12-20')! },
      displacedDestinationDate: null,
    });

    render(
      <HostingFindDateSheet
        isOpen
        occasionId="occ-1"
        occasionTitle="Grandma's Birthday"
        currentDate="2026-12-19"
        referenceWeekStartDate="2026-12-14"
        onClose={vi.fn()}
        onMoved={vi.fn()}
      />
    );

    const sunBtn = await screen.findByTestId('hosting-find-date-day-2026-12-20');
    fireEvent.click(sunBtn);

    const confirmBtn = screen.getByTestId('hosting-find-date-confirm');
    expect(confirmBtn).toBeDisabled();

    const resetBtn = screen.getByTestId('hosting-find-date-source-cooked-reset');
    expect(screen.getByTestId('hosting-find-date-source-cooked-preserve')).toHaveTextContent(
      /keep prepared dishes/i
    );
    fireEvent.click(resetBtn);

    expect(confirmBtn).not.toBeDisabled();
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(mocks.moveHostingDate).toHaveBeenCalledWith(
        'occ-1',
        {
          date: '2026-12-20',
          cookedDisposition: 'reset',
        },
        '2026-12-14'
      );
    });
  });
});
