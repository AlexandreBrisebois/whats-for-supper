import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { setLocale } from '@/locales';
import type { UILocalScheduleDay } from '@/store/weekStore';

import { PlannerDayMealBody } from './PlannerDayMealBody';

vi.mock('framer-motion', () => ({
  motion: {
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
}));

function makeDay(overrides: Partial<UILocalScheduleDay> = {}): UILocalScheduleDay {
  return {
    _uiId: 'day-0',
    date: '2026-12-16',
    day: 'Wednesday',
    status: 0,
    plan: { kind: 'empty' },
    ...overrides,
  };
}

function renderMealBody(
  day: UILocalScheduleDay,
  props: Partial<React.ComponentProps<typeof PlannerDayMealBody>> = {}
) {
  const onPivot = vi.fn();
  const onViewRecipe = vi.fn();
  const startRecipeDrag = vi.fn();
  const moveBySlot = vi.fn();

  const rendered = render(
    <PlannerDayMealBody
      day={day}
      isWide={false}
      isPast={false}
      isDragSource={false}
      onPivot={onPivot}
      onViewRecipe={onViewRecipe}
      startRecipeDrag={startRecipeDrag}
      moveBySlot={moveBySlot}
      {...props}
    />
  );

  return { ...rendered, onPivot, onViewRecipe, startRecipeDrag, moveBySlot };
}

describe('PlannerDayMealBody', () => {
  beforeEach(() => {
    setLocale('en');
    vi.clearAllMocks();
  });

  describe('hosting open', () => {
    it('renders past open hosting card without button or right rail', () => {
      renderMealBody(
        makeDay({
          plan: {
            kind: 'hosting',
            occasionId: 'occ-1',
            title: 'Sunday Roast',
            status: 'open',
            headcount: 4,
            canShare: true,
            votedCount: 1,
            voterCount: 3,
          },
        }),
        { isPast: true }
      );

      expect(screen.getByTestId('hosting-past-open-card')).toHaveTextContent('Sunday Roast');
      expect(screen.getByTestId('hosting-past-open-card')).toHaveTextContent('no menu set');
      expect(screen.queryByTestId('hosting-open-card-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('planner-drag-handle')).not.toBeInTheDocument();
    });

    it('renders upcoming open hosting card with needs-ideas pill and delegates click', () => {
      const onOpenHostingOverview = vi.fn();
      const { onPivot, rerender } = renderMealBody(
        makeDay({
          plan: {
            kind: 'hosting',
            occasionId: 'occ-2',
            title: 'Taco Night',
            status: 'open',
            headcount: 5,
            canShare: false,
            votedCount: 0,
            voterCount: 2,
          },
        }),
        { onOpenHostingOverview }
      );

      expect(screen.getByTestId('hosting-open-pill')).toHaveTextContent('Needs 2+ menu ideas');
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('planner-drag-handle')).toBeInTheDocument();

      fireEvent.click(screen.getByTestId('hosting-open-card-button'));
      expect(onOpenHostingOverview).toHaveBeenCalledWith('occ-2');
      expect(onPivot).not.toHaveBeenCalled();

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            plan: {
              kind: 'hosting',
              occasionId: 'occ-2',
              title: 'Taco Night',
              status: 'open',
              headcount: 5,
              canShare: false,
              votedCount: 0,
              voterCount: 2,
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={onPivot}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      fireEvent.click(screen.getByTestId('hosting-open-card-button'));
      expect(onPivot).toHaveBeenCalledTimes(1);
    });

    it('renders voted pill when canShare is true', () => {
      renderMealBody(
        makeDay({
          plan: {
            kind: 'hosting',
            occasionId: 'occ-3',
            title: 'Pasta Party',
            status: 'open',
            headcount: 6,
            canShare: true,
            votedCount: 2,
            voterCount: 4,
          },
        })
      );

      expect(screen.getByTestId('hosting-open-pill')).toHaveTextContent('2/4 voted');
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('planner-drag-handle')).toBeInTheDocument();
    });
  });

  describe('hosting chosen', () => {
    const chosenHostingDay = makeDay({
      plan: {
        kind: 'hosting',
        occasionId: 'occ-4',
        title: 'Holiday Dinner',
        status: 'chosen',
        headcount: 6,
        canShare: true,
        votedCount: 3,
        voterCount: 3,
        dishes: [
          {
            role: 'main' as const,
            recipe: { id: 'r-1', name: 'Braised Short Ribs', image: null },
            preparation: {
              preparedOn: new DateOnly({ year: 2026, month: 12, day: 15 }),
              preparedAtUtc: new Date('2026-12-15T18:00:00Z'),
            },
          },
        ],
      },
    });

    it('renders chosen recipe, hosting subtitle, prep badge, and right rail when upcoming', () => {
      renderMealBody(chosenHostingDay);

      expect(screen.getByTestId('recipe-name')).toHaveTextContent('Braised Short Ribs');
      expect(screen.getByTestId('hosting-chosen-subtitle')).toHaveTextContent('Holiday Dinner');
      expect(screen.getByTestId('preparation-status')).toBeInTheDocument();
      const pivotButton = screen.getByTestId('change-recipe-button');
      expect(pivotButton).toBeInTheDocument();
      expect(pivotButton).toHaveAttribute('title', 'Hosting options');
      expect(pivotButton).toHaveAttribute('aria-label', 'Hosting options');
      expect(screen.getByTestId('planner-drag-handle')).toBeInTheDocument();
    });

    it('hides preparation badge and right rail when past', () => {
      renderMealBody(chosenHostingDay, { isPast: true });

      expect(screen.getByTestId('recipe-name')).toHaveTextContent('Braised Short Ribs');
      expect(screen.getByTestId('hosting-chosen-subtitle')).toHaveTextContent('Holiday Dinner');
      expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('planner-drag-handle')).not.toBeInTheDocument();
    });
  });

  describe('non-cooking', () => {
    it('renders notCooking label and note and triggers onPivot', () => {
      const { onPivot } = renderMealBody(
        makeDay({
          plan: {
            kind: 'notCooking',
            notCooking: { kind: 'order_in', customLabel: 'Thai takeout' },
          },
        })
      );

      expect(screen.getByTestId('non-cooking-indicator')).toHaveTextContent('Take Out');
      expect(screen.getByTestId('non-cooking-note')).toHaveTextContent('Thai takeout');
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('planner-drag-handle')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('ordered-in-indicator'));
      expect(onPivot).toHaveBeenCalledTimes(1);
    });

    it('renders mystery night hint', () => {
      renderMealBody(
        makeDay({
          plan: { kind: 'mystery' },
        })
      );

      expect(screen.getByTestId('non-cooking-indicator')).toBeInTheDocument();
      expect(screen.getByText('We’ll figure out supper that day.')).toBeInTheDocument();
    });
  });

  describe('meal with recipe', () => {
    it('renders recipe image, handles view click, and handles image error', () => {
      const { onViewRecipe } = renderMealBody(
        makeDay({
          plan: {
            kind: 'meal',
            dishes: [
              {
                role: 'main' as const,
                recipe: { id: 'r-lasagna', name: 'Lasagna', image: '/lasagna.jpg' },
              },
            ],
          },
        })
      );

      const img = screen.getByAltText('Lasagna');
      expect(img).toBeInTheDocument();
      fireEvent.error(img);
      expect(screen.queryByAltText('Lasagna')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('edit-recipe-button'));
      expect(onViewRecipe).toHaveBeenCalledWith('r-lasagna');
    });

    it('renders vote badges for unanimous, non-unanimous, and chosen states', () => {
      const { rerender } = renderMealBody(
        makeDay({
          _voteCount: 1,
          _unanimousVote: true,
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main' as const, recipe: { id: 'r-1', name: 'Tacos', image: null } }],
          },
        })
      );
      expect(screen.getByTestId('vote-count')).toHaveTextContent('1 voted');
      expect(screen.getByTestId('vote-count')).toHaveClass('bg-sage-50');
      expect(screen.getByTestId('change-recipe-button')).toHaveAttribute(
        'title',
        'Change this recipe'
      );
      expect(screen.getByTestId('change-recipe-button')).toHaveAttribute(
        'aria-label',
        'Change this recipe'
      );

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            _voteCount: 3,
            _unanimousVote: false,
            plan: {
              kind: 'meal',
              dishes: [
                { role: 'main' as const, recipe: { id: 'r-1', name: 'Tacos', image: null } },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.getByTestId('vote-count')).toHaveTextContent('3 voted');
      expect(screen.getByTestId('vote-count')).toHaveClass('bg-ochre-50');

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            plan: {
              kind: 'meal',
              dishes: [
                { role: 'main' as const, recipe: { id: 'r-1', name: 'Tacos', image: null } },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.getByTestId('vote-count')).toHaveTextContent('Chosen');
      expect(screen.getByTestId('vote-count')).toHaveClass('bg-charcoal-100');
    });

    it('prioritizes CollapsedPreparationBadge: past -> day.preparation -> partial -> headline', () => {
      const prep = {
        preparedOn: new DateOnly({ year: 2026, month: 12, day: 15 }),
        preparedAtUtc: new Date('2026-12-15T18:00:00Z'),
      };

      const { rerender } = renderMealBody(
        makeDay({
          preparation: prep,
          plan: {
            kind: 'meal',
            dishes: [
              {
                role: 'main' as const,
                recipe: { id: 'r-1', name: 'Soup', image: null },
                preparation: prep,
              },
            ],
          },
        }),
        { isPast: true }
      );
      expect(screen.queryByTestId('preparation-status')).not.toBeInTheDocument();
      expect(screen.getByTestId('vote-count')).toHaveTextContent('Chosen');

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            preparation: prep,
            plan: {
              kind: 'meal',
              dishes: [
                {
                  role: 'main' as const,
                  recipe: { id: 'r-1', name: 'Soup', image: null },
                  preparation: prep,
                },
                { role: 'side' as const, recipe: { id: 'r-2', name: 'Bread', image: null } },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.getByTestId('preparation-status')).toBeInTheDocument();
      expect(screen.queryByTestId('partial-preparation-status')).not.toBeInTheDocument();

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            _voteCount: 3,
            plan: {
              kind: 'meal',
              dishes: [
                {
                  role: 'main' as const,
                  recipe: { id: 'r-1', name: 'Soup', image: null },
                  preparation: prep,
                },
                { role: 'side' as const, recipe: { id: 'r-2', name: 'Bread', image: null } },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.queryByTestId('partial-preparation-status')).not.toBeInTheDocument();
      expect(screen.getByTestId('vote-count')).toHaveTextContent('3 voted');

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            plan: {
              kind: 'meal',
              dishes: [
                {
                  role: 'main' as const,
                  recipe: { id: 'r-1', name: 'Soup', image: null },
                  preparation: prep,
                },
                {
                  role: 'side' as const,
                  recipe: { id: 'r-2', name: 'Bread', image: null },
                  preparation: prep,
                },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.getByTestId('preparation-status')).toBeInTheDocument();
      expect(screen.queryByTestId('partial-preparation-status')).not.toBeInTheDocument();
    });
  });

  describe('empty slot and right-rail visibility', () => {
    it('renders empty slot button and calls onPivot', () => {
      const { onPivot } = renderMealBody(makeDay());

      expect(screen.getByTestId('plan-meal-button')).toHaveTextContent('Plan supper');
      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.queryByTestId('planner-drag-handle')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTestId('plan-meal-button'));
      expect(onPivot).toHaveBeenCalledTimes(1);
    });

    it('hides change-recipe-button when day is pending, and shows drag handle when isDragSource', () => {
      const { rerender } = renderMealBody(
        makeDay({
          _isPending: true,
          plan: {
            kind: 'meal',
            dishes: [{ role: 'main' as const, recipe: { id: 'r-1', name: 'Pasta', image: null } }],
          },
        })
      );

      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('planner-drag-handle')).toBeInTheDocument();
      expect(screen.getByTestId('vote-count')).toHaveAttribute('data-pending', 'true');
      expect(screen.getByTestId('vote-count')).toHaveTextContent('Not saved yet');
      expect(screen.getByTestId('vote-count')).not.toHaveTextContent('Chosen');

      rerender(
        <PlannerDayMealBody
          day={makeDay({
            _isPending: true,
            _voteCount: 2,
            plan: {
              kind: 'meal',
              dishes: [
                { role: 'main' as const, recipe: { id: 'r-1', name: 'Pasta', image: null } },
              ],
            },
          })}
          isWide={false}
          isPast={false}
          isDragSource={false}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          onOpenHostingOverview={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );
      expect(screen.getByTestId('vote-count')).toHaveAttribute('data-pending', 'true');
      expect(screen.getByTestId('vote-count')).toHaveTextContent('2 voted · Not saved yet');

      rerender(
        <PlannerDayMealBody
          day={makeDay()}
          isWide={false}
          isPast={false}
          isDragSource={true}
          onPivot={vi.fn()}
          onViewRecipe={vi.fn()}
          startRecipeDrag={vi.fn()}
          moveBySlot={vi.fn()}
        />
      );

      expect(screen.queryByTestId('change-recipe-button')).not.toBeInTheDocument();
      expect(screen.getByTestId('planner-drag-handle')).toBeInTheDocument();
    });
  });
});
