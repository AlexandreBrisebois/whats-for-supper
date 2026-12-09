import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { setLocale } from '@/locales';
import { MOCK_IDS } from '@/testing/mock-ids';
import { builders } from '@/testing/builders';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models';

const storeMocks = vi.hoisted(() => ({
  showDishFirst: vi.fn().mockResolvedValue(true),
  removeDish: vi.fn().mockResolvedValue(true),
}));

vi.mock('framer-motion', () => ({
  motion: {
    div: ({
      children,
      whileTap: _whileTap,
      initial: _initial,
      animate: _animate,
      exit: _exit,
      transition: _transition,
      ...props
    }: React.HTMLAttributes<HTMLDivElement> & Record<string, unknown>) => (
      <div {...props}>{children}</div>
    ),
    button: ({
      children,
      whileTap: _whileTap,
      initial: _initial,
      animate: _animate,
      ...props
    }: React.ButtonHTMLAttributes<HTMLButtonElement> & Record<string, unknown>) => (
      <button {...props}>{children}</button>
    ),
  },
  AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/components/planner/GroceryList', () => ({
  GroceryList: () => null,
}));

vi.mock('@/lib/api/planner', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/planner')>();
  return {
    ...actual,
    upsertSupperDish: vi.fn(),
    removeSupperDish: vi.fn(),
    getSchedule: vi.fn(),
  };
});

import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { PlannerWeekPanel } from './PlannerWeekPanel';

const lasagna: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_LASAGNA,
  name: 'Homemade Lasagna',
  image: '/lasagna.jpg',
};
const caesar: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_LIST_01,
  name: 'Caesar Salad',
  image: '/caesar.jpg',
};
const garlicBread: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_LIST_02,
  name: 'Garlic Bread',
  image: '/bread.jpg',
};
const tiramisu: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_LIST_03,
  name: 'Tiramisu',
  image: '/tiramisu.jpg',
};
const chicken: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_CHICKEN,
  name: 'Roast Chicken',
  image: '/chicken.jpg',
};
const curry: ScheduleRecipeDto = {
  id: MOCK_IDS.RECIPE_TACOS,
  name: 'Curry',
  image: '/curry.jpg',
};

function makeDays(overrides: Partial<Record<number, Partial<UILocalScheduleDay>>> = {}) {
  const base = builders.scheduleDays(0);
  return base.days.map((d, index) => ({
    ...d,
    _uiId: `day-${index}`,
    status: 0,
    plan: { kind: 'empty' as const },
    ...overrides[index],
  })) as UILocalScheduleDay[];
}

function renderWeekPanel(
  schedule: UILocalScheduleDay[],
  options: {
    weekOffset?: number;
    today?: string;
    onOpenDetail?: (recipeId: string) => void;
    onAddDish?: (dayIndex: number) => void;
  } = {}
) {
  useWeekStore.setState({
    schedule,
    weekOffset: options.weekOffset ?? 0,
    weekStartDate: '2026-05-04',
    calendar: builders.deploymentCalendar({
      today: options.today ?? '2026-05-07',
      currentWeekStartDate: '2026-05-04',
      referenceWeekStartDate: '2026-05-04',
    }),
    showDishFirst: storeMocks.showDishFirst,
    removeDish: storeMocks.removeDish,
  } as Record<string, unknown>);

  return render(
    <PlannerWeekPanel
      isWide={false}
      isLoading={false}
      activeTab="planner"
      setActiveTab={vi.fn()}
      currentWeekOffset={options.weekOffset ?? 0}
      prevOffset={options.weekOffset ?? 0}
      schedule={schedule}
      groceryItems={[]}
      groceryExtras={[]}
      portionsEditing={false}
      portionsStrip={null}
      portionsRows={null}
      isVotingOpen={false}
      canOpenVoting={false}
      isConvergedWeek={false}
      hasPendingSuggestions={false}
      onAskFamily={vi.fn()}
      onNudgeFamily={vi.fn()}
      onCloseVoting={vi.fn()}
      hasPendingResult={false}
      successDay={null}
      successFading={false}
      reviewDay={null}
      reviewFading={false}
      onOpenPivot={vi.fn()}
      onAddDish={options.onAddDish}
      onOpenDetail={options.onOpenDetail ?? vi.fn()}
      dragPreview={null}
      startDrag={vi.fn()}
      authoritativeToday={options.today ?? '2026-05-07'}
      showSuccess={false}
    />
  );
}

describe('Planner multi-dish inline card and list', () => {
  beforeEach(() => {
    setLocale('en');
    vi.clearAllMocks();
  });

  it('shows quiet collapsed dish line with >= 48px target, 1-line clamp, aria-expanded, and hides it for 1-dish days', () => {
    const schedule = makeDays({
      3: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: { kind: 'meal', dishes: [{ role: 'main', recipe: curry }] },
        recipe: curry,
      },
      5: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'side', recipe: caesar },
            { role: 'side', recipe: garlicBread },
            { role: 'dessert', recipe: tiramisu },
          ],
        },
        recipe: lasagna,
      },
    });

    const view = renderWeekPanel(schedule);

    const thursday = screen.getByTestId('day-card-3');
    expect(within(thursday).queryByTestId('dish-line-toggle')).not.toBeInTheDocument();

    const saturday = screen.getByTestId('day-card-5');
    const toggle = within(saturday).getByTestId('dish-line-toggle');
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveClass('min-h-12', 'w-full');
    expect(toggle).toHaveTextContent('with Caesar Salad, Garlic Bread, Tiramisu');
    expect(toggle.querySelector('svg')).not.toBeNull();
    expect(toggle.querySelector('.line-clamp-1')).not.toBeNull();

    setLocale('fr');
    view.rerender(
      <PlannerWeekPanel
        isWide={false}
        isLoading={false}
        activeTab="planner"
        setActiveTab={vi.fn()}
        currentWeekOffset={0}
        prevOffset={0}
        schedule={[...schedule]}
        groceryItems={[]}
        groceryExtras={[]}
        portionsEditing={false}
        portionsStrip={null}
        portionsRows={null}
        isVotingOpen={false}
        canOpenVoting={false}
        isConvergedWeek={false}
        hasPendingSuggestions={false}
        onAskFamily={vi.fn()}
        onNudgeFamily={vi.fn()}
        onCloseVoting={vi.fn()}
        hasPendingResult={false}
        successDay={null}
        successFading={false}
        reviewDay={null}
        reviewFading={false}
        onOpenPivot={vi.fn()}
        onOpenDetail={vi.fn()}
        dragPreview={null}
        startDrag={vi.fn()}
        authoritativeToday="2026-05-07"
        showSuccess={false}
      />
    );
    expect(
      within(screen.getByTestId('day-card-5')).getByTestId('dish-line-toggle')
    ).toHaveTextContent('avec Caesar Salad, Garlic Bread, Tiramisu');
  });

  it('expands a zero-repetition dish editor with Slot 1 accent, thumbnails, Trash2 remove, DragHandle reorder, Add a dish, and one day at a time', () => {
    const onOpenDetail = vi.fn();
    const onAddDish = vi.fn();
    const schedule = makeDays({
      3: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: curry },
            { role: 'side', recipe: caesar },
          ],
        },
        recipe: curry,
      },
      5: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'main', recipe: chicken },
            {
              role: 'dessert',
              recipe: tiramisu,
              preparation: {
                preparedOn: DateOnly.parse('2026-05-08')!,
                preparedAtUtc: new Date('2026-05-08T19:00:00Z'),
              },
            },
          ],
        },
        recipe: lasagna,
      },
    });

    renderWeekPanel(schedule, { onOpenDetail, onAddDish });

    const saturday = screen.getByTestId('day-card-5');
    fireEvent.click(within(saturday).getByTestId('dish-line-toggle'));

    const expandedToggle = within(saturday).getByTestId('dish-line-toggle');
    expect(expandedToggle).toHaveAttribute('aria-expanded', 'true');
    expect(expandedToggle).toHaveTextContent('3 dishes · Hide');

    // Zero repetition: collapsed meal header hidden while expanded; day-level grabber stays available alongside dish reorder handles
    expect(within(saturday).queryByTestId('edit-recipe-button')).not.toBeInTheDocument();
    expect(within(saturday).getByTestId('planner-drag-handle')).toBeInTheDocument();
    expect(within(saturday).getByTestId('change-recipe-button')).toBeInTheDocument();

    const list = within(saturday).getByTestId('planner-dish-list');
    // Slot 1 uses subtle left accent bar instead of Shown first / Primary pills
    expect(within(list).getByTestId(`dish-row-${lasagna.id}`)).toHaveClass(
      'border-l-[3px]',
      'border-l-garden-fill'
    );
    expect(within(list).queryByText('Shown first')).toBeNull();
    expect(within(list).queryByText('Primary')).toBeNull();
    expect(within(list).getByText(/Prepared Friday/i)).toBeInTheDocument();

    // No role headings or role pills
    expect(within(list).queryByText(/^(main|side|dessert|appetizer|beverage)$/i)).toBeNull();

    // Dish-named aria-labels and >= 48x48 classes on Trash2 & DragHandle
    const removeLasagna = within(list).getByRole('button', { name: 'Remove Homemade Lasagna' });
    const removeChicken = within(list).getByRole('button', { name: 'Remove Roast Chicken' });
    const reorderChicken = within(list).getByTestId(`dish-drag-handle-${chicken.id}`);
    expect(removeLasagna).toHaveClass('min-h-12', 'min-w-12');
    expect(removeChicken).toHaveClass('min-h-12', 'min-w-12');
    expect(reorderChicken).toHaveClass('min-h-12', 'min-w-12');

    // Clicking dish title opens detail
    fireEvent.click(within(list).getByRole('button', { name: 'Roast Chicken' }));
    expect(onOpenDetail).toHaveBeenCalledWith(chicken.id, expect.anything());

    // Pressing ArrowUp on dish 2 promotes it to Slot 1 via showDishFirst
    fireEvent.keyDown(reorderChicken, { key: 'ArrowUp' });
    expect(storeMocks.showDishFirst).toHaveBeenCalledWith(5, '2026-05-09', chicken.id);

    // Bottom "+ Add a dish" button targets this day
    const addDishBtn = within(saturday).getByTestId('add-dish-button');
    expect(addDishBtn).toHaveClass('min-h-12');
    expect(addDishBtn).toHaveTextContent('Add a dish');
    fireEvent.click(addDishBtn);
    expect(onAddDish).toHaveBeenCalledWith(5);

    // Expanding Thursday collapses Saturday (one day expanded at a time)
    const thursday = screen.getByTestId('day-card-3');
    fireEvent.click(within(thursday).getByTestId('dish-line-toggle'));
    expect(within(saturday).queryByTestId('planner-dish-list')).not.toBeInTheDocument();
    expect(within(thursday).getByTestId('planner-dish-list')).toBeInTheDocument();
  });

  it('expands past days as read-only while keeping Today editable even when prepared', () => {
    const schedule = makeDays({
      0: {
        // Past day (today is 2026-05-07)
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        status: 0,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'side', recipe: caesar },
          ],
        },
        recipe: lasagna,
      },
      3: {
        // Today (2026-05-07) even when prepared remains editable
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        status: 2,
        preparation: {
          preparedOn: DateOnly.parse('2026-05-07')!,
          preparedAtUtc: new Date('2026-05-07T18:00:00Z'),
        },
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: chicken },
            { role: 'dessert', recipe: tiramisu },
          ],
        },
        recipe: chicken,
      },
    });

    renderWeekPanel(schedule, { today: '2026-05-07', onAddDish: vi.fn() });

    // Past day read-only
    const monday = screen.getByTestId('day-card-0');
    fireEvent.click(within(monday).getByTestId('dish-line-toggle'));
    const mondayList = within(monday).getByTestId('planner-dish-list');
    expect(within(mondayList).getByTestId(`dish-row-${lasagna.id}`)).toHaveClass(
      'border-l-[3px]',
      'border-l-garden-fill'
    );
    expect(within(mondayList).queryByRole('button', { name: /Remove/i })).toBeNull();
    expect(within(mondayList).queryByTestId(`dish-drag-handle-${lasagna.id}`)).toBeNull();
    expect(within(monday).queryByTestId('change-recipe-button')).toBeNull();
    expect(within(monday).queryByTestId('add-dish-button')).toBeNull();

    // Today stays editable even when marked prepared
    const thursday = screen.getByTestId('day-card-3');
    fireEvent.click(within(thursday).getByTestId('dish-line-toggle'));
    const thursdayList = within(thursday).getByTestId('planner-dish-list');
    expect(
      within(thursdayList).getByRole('button', { name: 'Remove Roast Chicken' })
    ).toBeInTheDocument();
    expect(within(thursdayList).getByTestId(`dish-drag-handle-${chicken.id}`)).toBeInTheDocument();
    expect(within(thursday).getByTestId('change-recipe-button')).toBeInTheDocument();
    expect(within(thursday).getByTestId('add-dish-button')).toBeInTheDocument();
  });

  it('collapses and returns focus to edit-recipe-button when the 2nd dish of a 2-dish day is removed', () => {
    const twoDishSchedule = makeDays({
      5: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'side', recipe: caesar },
          ],
        },
        recipe: lasagna,
      },
    });

    const view = renderWeekPanel(twoDishSchedule);
    const saturday = screen.getByTestId('day-card-5');
    fireEvent.click(within(saturday).getByTestId('dish-line-toggle'));
    expect(within(saturday).getByTestId('planner-dish-list')).toBeInTheDocument();

    const removeCaesar = within(saturday).getByRole('button', { name: 'Remove Caesar Salad' });
    removeCaesar.focus();
    fireEvent.click(removeCaesar);
    expect(storeMocks.removeDish).toHaveBeenCalledWith(5, '2026-05-09', caesar.id);

    const oneDishSchedule = makeDays({
      5: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [{ role: 'main', recipe: lasagna }],
        },
        recipe: lasagna,
      },
    });

    view.rerender(
      <PlannerWeekPanel
        isWide={false}
        isLoading={false}
        activeTab="planner"
        setActiveTab={vi.fn()}
        currentWeekOffset={0}
        prevOffset={0}
        schedule={oneDishSchedule}
        groceryItems={[]}
        groceryExtras={[]}
        portionsEditing={false}
        portionsStrip={null}
        portionsRows={null}
        isVotingOpen={false}
        canOpenVoting={false}
        isConvergedWeek={false}
        hasPendingSuggestions={false}
        onAskFamily={vi.fn()}
        onNudgeFamily={vi.fn()}
        onCloseVoting={vi.fn()}
        hasPendingResult={false}
        successDay={null}
        successFading={false}
        reviewDay={null}
        reviewFading={false}
        onOpenPivot={vi.fn()}
        onOpenDetail={vi.fn()}
        dragPreview={null}
        startDrag={vi.fn()}
        authoritativeToday="2026-05-07"
        showSuccess={false}
      />
    );

    expect(within(saturday).queryByTestId('dish-line-toggle')).not.toBeInTheDocument();
    expect(within(saturday).queryByTestId('planner-dish-list')).not.toBeInTheDocument();
    expect(document.activeElement).toBe(within(saturday).getByTestId('edit-recipe-button'));
  });

  it('collapses expanded day when the week changes', () => {
    const schedule = makeDays({
      5: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'side', recipe: caesar },
          ],
        },
        recipe: lasagna,
      },
    });

    const view = renderWeekPanel(schedule, { weekOffset: 0 });
    const saturday = screen.getByTestId('day-card-5');
    fireEvent.click(within(saturday).getByTestId('dish-line-toggle'));
    expect(within(saturday).getByTestId('planner-dish-list')).toBeInTheDocument();

    view.rerender(
      <PlannerWeekPanel
        isWide={false}
        isLoading={false}
        activeTab="planner"
        setActiveTab={vi.fn()}
        currentWeekOffset={1}
        prevOffset={0}
        schedule={schedule}
        groceryItems={[]}
        groceryExtras={[]}
        portionsEditing={false}
        portionsStrip={null}
        portionsRows={null}
        isVotingOpen={false}
        canOpenVoting={false}
        isConvergedWeek={false}
        hasPendingSuggestions={false}
        onAskFamily={vi.fn()}
        onNudgeFamily={vi.fn()}
        onCloseVoting={vi.fn()}
        hasPendingResult={false}
        successDay={null}
        successFading={false}
        reviewDay={null}
        reviewFading={false}
        onOpenPivot={vi.fn()}
        onOpenDetail={vi.fn()}
        dragPreview={null}
        startDrag={vi.fn()}
        authoritativeToday="2026-05-07"
        showSuccess={false}
      />
    );

    expect(within(screen.getByTestId('day-card-5')).queryByTestId('planner-dish-list')).toBeNull();
    expect(
      within(screen.getByTestId('day-card-5')).getByTestId('dish-line-toggle')
    ).toHaveAttribute('aria-expanded', 'false');
  });

  it('renders Open hosting card with vote pill (or Needs 2+ dishes), past unwon no menu set, and Chosen hosting card with Slot 1 protected', () => {
    setLocale('en');
    const schedule = makeDays({
      0: {
        day: 'Mon',
        date: '2026-05-04',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-past',
          title: 'Monday Dinner',
          status: 'open',
          canShare: true,
          votedCount: 1,
          voterCount: 3,
          headcount: 3,
        } as any,
      },
      1: {
        day: 'Tue',
        date: '2026-05-05',
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
        plan: {
          kind: 'hosting',
          occasionId: 'occ-past-chosen',
          title: 'Tuesday Supper Club',
          status: 'chosen',
          canShare: true,
          votedCount: 2,
          voterCount: 2,
          headcount: 4,
          dishes: [{ role: 'main', recipe: curry }],
        } as any,
      },
      2: {
        day: 'Wed',
        date: '2026-05-06',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-open-few',
          title: 'Midweek Host',
          status: 'open',
          canShare: false,
          votedCount: 0,
          voterCount: 2,
          headcount: 2,
        } as any,
      },
      4: {
        day: 'Fri',
        date: '2026-05-08',
        plan: {
          kind: 'hosting',
          occasionId: 'occ-open-ready',
          title: 'Friday Feast',
          status: 'open',
          canShare: true,
          votedCount: 2,
          voterCount: 4,
          headcount: 4,
        } as any,
      },
      5: {
        day: 'Sat',
        date: '2026-05-09',
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE,
        plan: {
          kind: 'hosting',
          occasionId: 'occ-chosen',
          title: "Grandma's Birthday",
          status: 'chosen',
          canShare: true,
          votedCount: 3,
          voterCount: 3,
          headcount: 5,
          dishes: [
            { role: 'main', recipe: lasagna },
            { role: 'side', recipe: caesar },
          ],
        } as any,
      },
    });

    render(
      <PlannerWeekPanel
        isWide={false}
        isLoading={false}
        activeTab="planner"
        setActiveTab={vi.fn()}
        currentWeekOffset={0}
        prevOffset={0}
        schedule={schedule}
        groceryItems={[]}
        groceryExtras={[]}
        portionsEditing={false}
        portionsStrip={null}
        portionsRows={null}
        isVotingOpen={false}
        canOpenVoting={false}
        isConvergedWeek={false}
        hasPendingSuggestions={false}
        onAskFamily={vi.fn()}
        onNudgeFamily={vi.fn()}
        onCloseVoting={vi.fn()}
        hasPendingResult={false}
        successDay={null}
        successFading={false}
        reviewDay={null}
        reviewFading={false}
        onOpenPivot={vi.fn()}
        onAddDish={vi.fn()}
        onOpenDetail={vi.fn()}
        dragPreview={null}
        startDrag={vi.fn()}
        authoritativeToday="2026-05-06"
        showSuccess={false}
      />
    );

    // Past unwon Open card
    expect(within(screen.getByTestId('day-card-0')).getByText('no menu set')).toBeInTheDocument();

    // Past Chosen card hides live edit/drag controls just like past Open card
    expect(within(screen.getByTestId('day-card-1')).getByText('Curry')).toBeInTheDocument();
    expect(
      within(screen.getByTestId('day-card-1')).getByTestId('hosting-chosen-subtitle')
    ).toHaveTextContent('Tuesday Supper Club');
    expect(
      within(screen.getByTestId('day-card-1')).queryByTestId('change-recipe-button')
    ).toBeNull();
    expect(
      within(screen.getByTestId('day-card-1')).queryByTestId('planner-drag-handle')
    ).toBeNull();

    // Open card < 2 dishes
    const wedCard = screen.getByTestId('day-card-2');
    expect(within(wedCard).getByText('Midweek Host')).toBeInTheDocument();
    expect(within(wedCard).getByText('Needs 2+ menu ideas')).toBeInTheDocument();

    // Open card >= 2 dishes
    const friCard = screen.getByTestId('day-card-4');
    expect(within(friCard).getByText('Friday Feast')).toBeInTheDocument();
    expect(within(friCard).getByText('2/4 voted')).toBeInTheDocument();
    expect(within(friCard).getByTestId('planner-drag-handle')).toBeInTheDocument();
    expect(friCard).toHaveAttribute('data-drop-target', 'false');

    // Chosen card: plain title subtitle (no pill / no guest count), multi-dish expand with Slot 1 protected
    const satCard = screen.getByTestId('day-card-5');
    expect(within(satCard).getByText('Homemade Lasagna')).toBeInTheDocument();
    expect(within(satCard).getByTestId('hosting-chosen-subtitle')).toHaveTextContent(
      "Grandma's Birthday"
    );
    expect(within(satCard).queryByText(/5 portions|5 guests/i)).toBeNull();
    expect(within(satCard).getByTestId('planner-drag-handle')).toBeInTheDocument();

    fireEvent.click(within(satCard).getByTestId('dish-line-toggle'));
    // Expanded Chosen hosting card keeps hosting title & day drag handle, and hides dish reorder handles
    expect(within(satCard).getByTestId('hosting-chosen-subtitle')).toHaveTextContent(
      "Grandma's Birthday"
    );
    expect(within(satCard).getByTestId('planner-drag-handle')).toBeInTheDocument();
    const dishList = within(satCard).getByTestId('planner-dish-list');
    // Slot 1 protected: no remove and no Show first
    expect(within(dishList).queryByTestId(`remove-dish-${lasagna.id}`)).toBeNull();
    expect(within(dishList).queryByText('Show first')).toBeNull();
    // Side has remove button, but no no-op dish reorder drag handle
    expect(within(dishList).getByTestId(`remove-dish-${caesar.id}`)).toBeInTheDocument();
    expect(within(dishList).queryByTestId(`dish-drag-handle-${caesar.id}`)).toBeNull();
    // Footer Add a dish
    expect(within(satCard).getByTestId('add-dish-button')).toHaveTextContent('Add a dish');
  });

  it('shows partial dish preparation progress on collapsed card for both meal and chosen hosting', () => {
    const prep = {
      preparedOn: DateOnly.parse('2026-05-06')!,
      preparedAtUtc: new Date('2026-05-06T15:00:00Z'),
    };
    const schedule = makeDays({
      3: {
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        _voteCount: 2,
        plan: {
          kind: 'meal',
          dishes: [
            { role: 'main', recipe: lasagna, preparation: prep },
            { role: 'side', recipe: caesar },
          ],
        },
        recipe: lasagna,
      },
      5: {
        occurrenceId: 'occ-hosting-partial' as any,
        plan: {
          kind: 'hosting',
          occasionId: 'host-partial',
          title: 'Saturday Dinner',
          status: 'chosen',
          canShare: true,
          votedCount: 2,
          voterCount: 2,
          headcount: 4,
          dishes: [
            { role: 'main', recipe: chicken },
            { role: 'dessert', recipe: tiramisu, preparation: prep },
          ],
        },
        recipe: chicken,
      },
    });

    renderWeekPanel(schedule, { today: '2026-05-07' });

    const thuCard = screen.getByTestId('day-card-3');
    expect(within(thuCard).getByTestId('vote-count')).toHaveTextContent('2 voted');
    expect(within(thuCard).getByTestId('dish-line-toggle')).toContainElement(
      within(thuCard).getByTestId('partial-preparation-status')
    );
    expect(within(thuCard).getByTestId('partial-preparation-status')).toHaveTextContent(
      '1 of 2 dishes prepared'
    );

    const satCard = screen.getByTestId('day-card-5');
    expect(within(satCard).getByTestId('dish-line-toggle')).toContainElement(
      within(satCard).getByTestId('partial-preparation-status')
    );
    expect(within(satCard).getByTestId('partial-preparation-status')).toHaveTextContent(
      '1 of 2 dishes prepared'
    );
    expect(within(satCard).getByTestId('hosting-chosen-subtitle')).toHaveTextContent(
      'Saturday Dinner'
    );
  });
});
