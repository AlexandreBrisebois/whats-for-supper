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
    expect(toggle.querySelector('svg')).toBeNull();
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

  it('expands a flat list with Shown first, no role headings/pills, dish-named aria-labels, and one day at a time', () => {
    const onOpenDetail = vi.fn();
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

    renderWeekPanel(schedule, { onOpenDetail });

    const saturday = screen.getByTestId('day-card-5');
    fireEvent.click(within(saturday).getByTestId('dish-line-toggle'));

    expect(within(saturday).getByTestId('dish-line-toggle')).toHaveAttribute(
      'aria-expanded',
      'true'
    );
    const list = within(saturday).getByTestId('planner-dish-list');
    expect(within(list).getByText('Shown first')).toBeInTheDocument();
    expect(within(list).getByText(/Prepared Friday/i)).toBeInTheDocument();

    // No role headings or role pills
    expect(within(list).queryByText(/^(main|side|dessert|appetizer|beverage)$/i)).toBeNull();

    // Dish-named aria-labels and >= 48x48 classes
    const removeLasagna = within(list).getByRole('button', { name: 'Remove Homemade Lasagna' });
    const removeChicken = within(list).getByRole('button', { name: 'Remove Roast Chicken' });
    const showChickenFirst = within(list).getByRole('button', { name: 'Show Roast Chicken first' });
    expect(removeLasagna).toHaveClass('min-h-12', 'min-w-12');
    expect(removeChicken).toHaveClass('min-h-12', 'min-w-12');
    expect(showChickenFirst).toHaveClass('min-h-12', 'min-w-12');
    expect(
      within(list).queryByRole('button', { name: 'Show Homemade Lasagna first' })
    ).not.toBeInTheDocument();

    // Clicking dish title opens detail
    fireEvent.click(within(list).getByRole('button', { name: 'Roast Chicken' }));
    expect(onOpenDetail).toHaveBeenCalledWith(chicken.id, expect.anything());

    // Clicking Show first triggers showDishFirst
    fireEvent.click(showChickenFirst);
    expect(storeMocks.showDishFirst).toHaveBeenCalledWith(5, '2026-05-09', chicken.id);

    // Expanding Thursday collapses Saturday (one day expanded at a time)
    const thursday = screen.getByTestId('day-card-3');
    fireEvent.click(within(thursday).getByTestId('dish-line-toggle'));
    expect(within(saturday).queryByTestId('planner-dish-list')).not.toBeInTheDocument();
    expect(within(thursday).getByTestId('planner-dish-list')).toBeInTheDocument();
  });

  it('expands past and prepared days as read-only without Remove or Show first', () => {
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
      4: {
        // Future prepared day
        occurrenceId: MOCK_IDS.SUPPER_OCCURRENCE as any,
        status: 2,
        preparation: {
          preparedOn: DateOnly.parse('2026-05-08')!,
          preparedAtUtc: new Date('2026-05-08T18:00:00Z'),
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

    renderWeekPanel(schedule, { today: '2026-05-07' });

    // Past day read-only
    const monday = screen.getByTestId('day-card-0');
    fireEvent.click(within(monday).getByTestId('dish-line-toggle'));
    const mondayList = within(monday).getByTestId('planner-dish-list');
    expect(within(mondayList).getByText('Shown first')).toBeInTheDocument();
    expect(within(mondayList).queryByRole('button', { name: /Remove/i })).toBeNull();
    expect(within(mondayList).queryByRole('button', { name: /Show .* first/i })).toBeNull();

    // Prepared day read-only
    const friday = screen.getByTestId('day-card-4');
    fireEvent.click(within(friday).getByTestId('dish-line-toggle'));
    const fridayList = within(friday).getByTestId('planner-dish-list');
    expect(within(fridayList).queryByRole('button', { name: /Remove/i })).toBeNull();
    expect(within(fridayList).queryByRole('button', { name: /Show .* first/i })).toBeNull();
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
});
