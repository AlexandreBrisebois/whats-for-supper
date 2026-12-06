import { DateOnly } from '@microsoft/kiota-abstractions';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CookedDeferConfirmSheet } from './CookedDeferConfirmSheet';
import { SkipRecoveryDialog } from '@/components/home/SkipRecoveryDialog';
import { PlannerWeekPanel } from '@/app/(app)/planner/_components/PlannerWeekPanel';
import { setLocale } from '@/locales';
import type { PlannerSlot } from '@/lib/planner/slotAssignment';
import type { UILocalScheduleDay } from '@/store/weekStore';

const threeDishPlan = {
  kind: 'meal' as const,
  dishes: [
    { role: 'main' as const, recipe: { id: 'lasagna', name: 'Lasagna', image: '' } },
    { role: 'side' as const, recipe: { id: 'caesar', name: 'Caesar Salad', image: '' } },
    {
      role: 'dessert' as const,
      recipe: { id: 'tiramisu', name: 'Tiramisu', image: '' },
      preparation: {
        preparedOn: DateOnly.parse('2026-05-08')!,
        preparedAtUtc: new Date('2026-05-08T18:00:00Z'),
      },
    },
  ],
};

describe('Multi-dish move confirmations and drag labels', () => {
  afterEach(() => {
    setLocale('en');
  });

  it('CookedDeferConfirmSheet names the whole meal in EN and FR and triggers preserve/reset', () => {
    const onSelect = vi.fn();
    const { rerender } = render(
      <CookedDeferConfirmSheet
        isOpen={true}
        onClose={vi.fn()}
        date="2026-05-09"
        recipeName="Lasagna"
        dishCount={3}
        partlyPrepared={true}
        onSelect={onSelect}
      />
    );

    expect(screen.getByTestId('cooked-defer-meal-context')).toHaveTextContent('Lasagna + 2 dishes');
    expect(screen.getByTestId('cooked-defer-sheet')).toHaveTextContent(/prepared/i);

    fireEvent.click(screen.getByTestId('cooked-defer-preserve'));
    fireEvent.click(screen.getByTestId('cooked-defer-reset'));
    expect(onSelect).toHaveBeenNthCalledWith(1, 'preserve');
    expect(onSelect).toHaveBeenNthCalledWith(2, 'reset');

    setLocale('fr');
    rerender(
      <CookedDeferConfirmSheet
        isOpen={true}
        onClose={vi.fn()}
        date="2026-05-09"
        recipeName="Lasagna"
        dishCount={3}
        partlyPrepared={true}
        onSelect={onSelect}
      />
    );
    expect(screen.getByTestId('cooked-defer-meal-context')).toHaveTextContent('Lasagna + 2 plats');
  });

  it('SkipRecoveryDialog step 2 names the whole meal as Lasagna + 2 dishes (EN) and Lasagna + 2 plats (FR)', () => {
    const source: PlannerSlot = {
      weekOffset: 0,
      referenceWeekStartDate: '2026-05-04',
      dayIndex: 5,
      date: '2026-05-09',
      plan: threeDishPlan,
      recipe: threeDishPlan.dishes[0]!.recipe,
      status: 0,
    };

    const { rerender } = render(
      <SkipRecoveryDialog
        isOpen={true}
        step={2}
        canGoBack={false}
        source={source}
        onClose={vi.fn()}
        onBack={vi.fn()}
        onAction={vi.fn()}
      />
    );

    expect(screen.getByTestId('recovery-meal-context')).toHaveTextContent('Lasagna + 2 dishes');

    setLocale('fr');
    rerender(
      <SkipRecoveryDialog
        isOpen={true}
        step={2}
        canGoBack={false}
        source={source}
        onClose={vi.fn()}
        onBack={vi.fn()}
        onAction={vi.fn()}
      />
    );

    expect(screen.getByTestId('recovery-meal-context')).toHaveTextContent('Lasagna + 2 plats');
  });

  it('PlannerWeekPanel drag preview reads Lasagna + 2 dishes (EN) and Lasagna + 2 plats (FR)', () => {
    const satDay: UILocalScheduleDay = {
      _uiId: 'sat',
      day: 'Sat',
      date: '2026-05-09',
      status: 0,
      occurrenceId: 'occ-sat',
      plan: threeDishPlan,
      recipe: threeDishPlan.dishes[0]!.recipe,
    };
    const sunDay: UILocalScheduleDay = {
      _uiId: 'sun',
      day: 'Sun',
      date: '2026-05-10',
      status: 0,
      plan: { kind: 'empty' },
    };

    const props = {
      isWide: false,
      isLoading: false,
      activeTab: 'planner' as const,
      setActiveTab: vi.fn(),
      currentWeekOffset: 0,
      prevOffset: 0,
      schedule: [satDay, sunDay],
      groceryItems: [],
      groceryExtras: [],
      portionsEditing: false,
      portionsStrip: null,
      portionsRows: null,
      isVotingOpen: false,
      canOpenVoting: false,
      isConvergedWeek: false,
      hasPendingSuggestions: false,
      onAskFamily: vi.fn(),
      onNudgeFamily: vi.fn(),
      onCloseVoting: vi.fn(),
      hasPendingResult: false,
      successDay: null,
      successFading: false,
      reviewDay: null,
      reviewFading: false,
      onOpenPivot: vi.fn(),
      onOpenDetail: vi.fn(),
      dragPreview: {
        from: 0,
        target: 1,
        x: 20,
        y: 40,
        width: 300,
        snapshot: [satDay, sunDay],
      },
      startDrag: vi.fn(),
      authoritativeToday: '2026-05-06',
      showSuccess: false,
    };

    const { rerender } = render(<PlannerWeekPanel {...props} />);
    expect(screen.getByTestId('planner-drag-preview')).toHaveTextContent('Lasagna + 2 dishes');

    setLocale('fr');
    rerender(<PlannerWeekPanel {...props} />);
    expect(screen.getByTestId('planner-drag-preview')).toHaveTextContent('Lasagna + 2 plats');
  });

  it('shows hosting plan dishes in planner-drag-preview as if it were a meal', () => {
    setLocale('en');
    const satHostingDay = {
      _uiId: 'sat-hosting',
      day: 'Saturday',
      date: '2026-05-09',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: 'Dinner Party',
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 2,
        headcount: 4,
        dishes: [
          { role: 'main', recipe: { id: 'r-1', name: 'Lasagna', image: '' }, preparation: null },
          {
            role: 'side',
            recipe: { id: 'r-2', name: 'Caesar Salad', image: '' },
            preparation: null,
          },
          {
            role: 'dessert',
            recipe: { id: 'r-3', name: 'Tiramisu', image: '' },
            preparation: null,
          },
        ],
      },
      recipe: { id: 'r-1', name: 'Lasagna', image: '' },
      status: 0,
      occurrenceId: 'occ-1',
    } as any;
    const sunDay = {
      _uiId: 'sun',
      day: 'Sunday',
      date: '2026-05-10',
      plan: { kind: 'empty' },
      recipe: null,
      status: 0,
    } as any;
    const props: any = {
      isWide: false,
      isLoading: false,
      activeTab: 'planner',
      setActiveTab: vi.fn(),
      currentWeekOffset: 0,
      prevOffset: 0,
      schedule: [satHostingDay, sunDay],
      groceryItems: [],
      groceryExtras: [],
      portionsEditing: false,
      portionsStrip: null,
      portionsRows: null,
      isVotingOpen: false,
      canOpenVoting: false,
      isConvergedWeek: false,
      hasPendingSuggestions: false,
      onAskFamily: vi.fn(),
      onNudgeFamily: vi.fn(),
      onCloseVoting: vi.fn(),
      hasPendingResult: false,
      successDay: null,
      successFading: false,
      reviewDay: null,
      reviewFading: false,
      onOpenPivot: vi.fn(),
      onOpenDetail: vi.fn(),
      dragPreview: {
        from: 0,
        target: 1,
        x: 20,
        y: 40,
        width: 300,
        snapshot: [satHostingDay, sunDay],
      },
      startDrag: vi.fn(),
      authoritativeToday: '2026-05-06',
      showSuccess: false,
    };

    render(<PlannerWeekPanel {...props} />);
    expect(screen.getByTestId('planner-drag-preview')).toHaveTextContent('Lasagna + 2 dishes');
  });

  it('shows Move here instead of Swap meals when dragging a hosting day onto an occupied day', () => {
    setLocale('en');
    const satHostingDay = {
      _uiId: 'sat-hosting',
      day: 'Saturday',
      date: '2026-05-09',
      plan: {
        kind: 'hosting',
        occasionId: 'occ-1',
        title: 'Dinner Party',
        status: 'chosen',
        canShare: true,
        votedCount: 2,
        voterCount: 2,
        headcount: 4,
        dishes: [
          { role: 'main', recipe: { id: 'r-1', name: 'Lasagna', image: '' }, preparation: null },
        ],
      },
      recipe: { id: 'r-1', name: 'Lasagna', image: '' },
      status: 0,
      occurrenceId: 'occ-1',
    } as any;
    const sunMealDay = {
      _uiId: 'sun-meal',
      day: 'Sunday',
      date: '2026-05-10',
      plan: {
        kind: 'meal',
        dishes: [
          {
            role: 'main',
            recipe: { id: 'r-2', name: 'Roast Chicken', image: '' },
            preparation: null,
          },
        ],
      },
      recipe: { id: 'r-2', name: 'Roast Chicken', image: '' },
      status: 0,
    } as any;
    const monMealDay = {
      _uiId: 'mon-meal',
      day: 'Monday',
      date: '2026-05-11',
      plan: {
        kind: 'meal',
        dishes: [
          { role: 'main', recipe: { id: 'r-3', name: 'Tacos', image: '' }, preparation: null },
        ],
      },
      recipe: { id: 'r-3', name: 'Tacos', image: '' },
      status: 0,
    } as any;
    const baseProps: any = {
      isWide: false,
      isLoading: false,
      activeTab: 'planner',
      setActiveTab: vi.fn(),
      currentWeekOffset: 0,
      prevOffset: 0,
      schedule: [satHostingDay, sunMealDay, monMealDay],
      groceryItems: [],
      groceryExtras: [],
      portionsEditing: false,
      portionsStrip: null,
      portionsRows: null,
      isVotingOpen: false,
      canOpenVoting: false,
      isConvergedWeek: false,
      hasPendingSuggestions: false,
      onAskFamily: vi.fn(),
      onNudgeFamily: vi.fn(),
      onCloseVoting: vi.fn(),
      hasPendingResult: false,
      successDay: null,
      successFading: false,
      reviewDay: null,
      reviewFading: false,
      onOpenPivot: vi.fn(),
      onOpenDetail: vi.fn(),
      startDrag: vi.fn(),
      authoritativeToday: '2026-05-06',
      showSuccess: false,
    };

    const { rerender } = render(
      <PlannerWeekPanel
        {...baseProps}
        dragPreview={{
          from: 0,
          target: 1,
          x: 20,
          y: 40,
          width: 300,
          snapshot: [satHostingDay, sunMealDay, monMealDay],
        }}
      />
    );
    expect(screen.getByTestId('planner-drop-feedback')).toHaveTextContent('Move here');

    rerender(
      <PlannerWeekPanel
        {...baseProps}
        dragPreview={{
          from: 1,
          target: 2,
          x: 20,
          y: 40,
          width: 300,
          snapshot: [satHostingDay, sunMealDay, monMealDay],
        }}
      />
    );
    expect(screen.getByTestId('planner-drop-feedback')).toHaveTextContent('Swap meals');
  });
});
