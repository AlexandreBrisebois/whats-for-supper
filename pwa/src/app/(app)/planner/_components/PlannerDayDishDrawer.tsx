'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Plus,
  Trash2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { DragHandle } from '@/components/ui/DragHandle';
import { PlannerDragHandle } from '@/components/planner/PlannerDragHandle';
import { displayHostingTitle } from '@/lib/api/hosting';
import { getImageUrl } from '@/lib/imageUtils';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { headlineDish, type SupperDish, type SupperPlan } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { reorderDishIds, useDishOrderDrag } from './useDishOrderDrag';

interface PlannerDayDishDrawerProps {
  day: UILocalScheduleDay;
  index: number;
  plan: SupperPlan;
  dishes: SupperDish[];
  isHostingChosen: boolean;
  isPast: boolean;
  isReadOnly: boolean;
  effectiveExpanded: boolean;
  onToggleExpand: () => void;
  onPivot: () => void;
  onAddDish?: () => void;
  onViewRecipe: (recipeId: string) => void;
  startRecipeDrag: (event: PointerEvent) => void;
  moveBySlot: (direction: -1 | 1) => void;
}

export function PlannerDayDishDrawer({
  day,
  index,
  plan,
  dishes,
  isHostingChosen,
  isPast,
  isReadOnly,
  effectiveExpanded,
  onToggleExpand,
  onPivot,
  onAddDish,
  onViewRecipe,
  startRecipeDrag,
  moveBySlot,
}: PlannerDayDishDrawerProps) {
  const { locale } = useLocale();
  const listRef = useRef<HTMLUListElement>(null);
  const dishRowRefs = useRef<Partial<Record<string, HTMLLIElement | null>>>({});
  const focusFrame = useRef<number | null>(null);
  const [erroredImages, setErroredImages] = useState<Record<string, boolean>>({});
  const dishListId = useId();

  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    []
  );

  const dishIds = useMemo(
    () => dishes.map((dish, dishIndex) => dish.recipe.id ?? `__idx_${dishIndex}`),
    [dishes]
  );

  const commitDishOrder = useCallback(
    (nextIds: string[]) => {
      if (isHostingChosen) return;
      const nextFirstId = nextIds[0];
      const currentFirstId = dishes[0]?.recipe.id;
      if (
        !isReadOnly &&
        day.date &&
        nextFirstId &&
        !nextFirstId.startsWith('__idx_') &&
        nextFirstId !== currentFirstId
      ) {
        void useWeekStore.getState().showDishFirst(index, day.date, nextFirstId);
      }
    },
    [day.date, dishes, index, isHostingChosen, isReadOnly]
  );

  const { dragState: dishDragState, startDrag: startDishDrag } = useDishOrderDrag({
    dishIds,
    rowRefs: dishRowRefs,
    onCommit: commitDishOrder,
  });

  const displayDishes = useMemo(() => {
    if (!dishDragState) return dishes;
    const byId = new Map(
      dishes.map((dish, dishIndex) => [dish.recipe.id ?? `__idx_${dishIndex}`, dish] as const)
    );
    return dishDragState.previewOrder
      .map((id) => byId.get(id))
      .filter((dish): dish is SupperDish => Boolean(dish));
  }, [dishDragState, dishes]);

  const moveDishBySlot = useCallback(
    (dishId: string, direction: -1 | 1) => {
      if (isReadOnly || isHostingChosen) return;
      const fromIndex = dishIds.indexOf(dishId);
      const toIndex = fromIndex + direction;
      if (fromIndex < 0 || toIndex < 0 || toIndex >= dishIds.length) return;
      const nextIds = reorderDishIds(dishIds, fromIndex, toIndex);
      commitDishOrder(nextIds);
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
      focusFrame.current = requestAnimationFrame(() => {
        focusFrame.current = null;
        listRef.current
          ?.querySelector<HTMLElement>(`[data-testid="dish-drag-handle-${dishId}"]`)
          ?.focus();
      });
    },
    [commitDishOrder, dishIds, isHostingChosen, isReadOnly]
  );

  if (!effectiveExpanded) {
    const preparedCount = dishes.filter((dish) => Boolean(dish.preparation)).length;
    const showPartialPrep =
      !isPast && !day.preparation && preparedCount > 0 && preparedCount < dishes.length;

    return (
      <button
        type="button"
        data-testid="dish-line-toggle"
        aria-expanded={false}
        aria-controls={dishListId}
        onClick={onToggleExpand}
        className="flex min-h-12 w-full items-center justify-between gap-2 border-t border-chrome-line px-4 py-2 text-left text-xs font-medium text-ink-muted transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body rounded-b-2xl"
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="line-clamp-1 min-w-0 break-words">
            {tWithVars(
              'planner.withDishes',
              'with {{dishes}}',
              {
                dishes: dishes
                  .slice(1)
                  .map(
                    (dish) =>
                      dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe', locale)
                  )
                  .join(', '),
              },
              locale
            )}
          </span>
          {showPartialPrep && (
            <span
              data-testid="partial-preparation-status"
              className="inline-flex w-fit items-center whitespace-nowrap rounded-full border border-garden-line bg-sage-50 px-2 py-0.5 text-xs font-semibold text-garden-ink"
            >
              {tWithVars(
                'planner.dishesPreparedProgress',
                '{{prepared}} of {{total}} dishes prepared',
                {
                  prepared: preparedCount,
                  total: dishes.length,
                },
                locale
              )}
            </span>
          )}
        </span>
        <ChevronDown size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
      </button>
    );
  }

  return (
    <>
      <div
        className={cn(
          'flex min-h-12 flex-wrap items-stretch rounded-t-2xl overflow-hidden',
          isPast ? 'bg-cream' : 'bg-charcoal-50'
        )}
      >
        <button
          type="button"
          data-testid="dish-line-toggle"
          aria-expanded={true}
          aria-controls={dishListId}
          onClick={onToggleExpand}
          className="flex min-h-12 min-w-0 flex-1 basis-[8rem] items-center gap-2 px-4 py-2 max-[360px]:px-2 text-left text-xs font-bold text-ink-body transition-colors hover:bg-charcoal-100/60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        >
          <span className="min-w-0 flex-1">
            <span className="block min-w-0 break-words">
              {tWithVars(
                'planner.dishesHide',
                '{{count}} dishes · Hide',
                {
                  count: dishes.length,
                },
                locale
              )}
            </span>
            {plan.kind === 'hosting' && isHostingChosen && (
              <span
                data-testid="hosting-chosen-subtitle"
                className="mt-0.5 flex items-center gap-1 text-xs font-medium text-ink-muted"
              >
                <Users size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{displayHostingTitle(plan.title)}</span>
              </span>
            )}
          </span>
          <ChevronUp size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
        </button>
        {!isReadOnly && headlineDish(plan)?.recipe?.id && (
          <div className="ml-auto flex items-center border-l border-chrome-line pl-1.5 pr-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPivot();
              }}
              className="flex min-h-12 min-w-12 items-center justify-center rounded-xl transition-transform active:scale-90 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              data-testid="change-recipe-button"
              title={t('planner.choosePathTitle', 'Change this recipe', locale)}
              aria-label={t('planner.choosePathTitle', 'Change this recipe', locale)}
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-ochre-50 text-sunlight-ink"
              >
                <ArrowRightLeft size={16} />
              </span>
            </button>
            <PlannerDragHandle start={startRecipeDrag} moveBySlot={moveBySlot} />
          </div>
        )}
      </div>
      <ul
        ref={listRef}
        id={dishListId}
        data-testid="planner-dish-list"
        aria-label={tWithVars(
          'planner.dishesForDay',
          'Dishes for {{day}}',
          {
            day: day.date ? formatSupperPlanDate(day.date, locale) : (day.day ?? ''),
          },
          locale
        )}
        className={cn(
          'divide-y divide-chrome-line border-t border-chrome-line',
          (isReadOnly || !onAddDish) && 'rounded-b-2xl overflow-hidden'
        )}
      >
        {displayDishes.map((dish, dishIndex) => {
          const dishId = dish.recipe.id;
          const dishKey = dishId ?? `__idx_${dishIndex}`;
          const dishName = dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe', locale);
          const dishPrep = dish.preparation ?? (day.status === 2 ? day.preparation : null);
          const prepDate = dishPrep?.preparedOn?.toString() ?? '';
          const prepLabel = prepDate
            ? tWithVars(
                'cook.preparedOn',
                'Prepared {{date}}',
                {
                  date: formatSupperPlanDate(prepDate, locale),
                },
                locale
              )
            : null;
          const showImage = Boolean(dish.recipe.image) && !erroredImages[dishKey];

          return (
            <li
              key={dishKey}
              ref={(node) => {
                dishRowRefs.current[dishKey] = node;
              }}
              data-testid={dishId ? `dish-row-${dishId}` : undefined}
              className={cn(
                'flex flex-wrap items-center gap-x-1.5 gap-y-1 px-3 py-2 max-[360px]:px-2',
                dishIndex === 0 && 'border-l-[3px] border-l-garden-fill bg-sage-50/50',
                dishDragState?.draggingId === dishId && 'bg-white shadow-sm ring-1 ring-chrome-line'
              )}
            >
              <button
                type="button"
                onClick={() => {
                  if (dishId) onViewRecipe(dishId);
                }}
                className="flex min-h-12 flex-1 basis-[10rem] min-w-0 items-center gap-2.5 rounded-xl px-1 py-1 text-left transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              >
                {showImage ? (
                  <div className="relative h-[40px] w-[40px] shrink-0 overflow-hidden rounded-xl bg-charcoal-50">
                    <img
                      src={getImageUrl(dish.recipe.image)}
                      alt=""
                      aria-hidden="true"
                      className="h-full w-full object-cover"
                      onError={() => setErroredImages((prev) => ({ ...prev, [dishKey]: true }))}
                    />
                  </div>
                ) : (
                  <span
                    aria-hidden="true"
                    className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-chrome-line bg-cream text-garden-ink"
                  >
                    <UtensilsCrossed size={16} />
                  </span>
                )}
                <span className="min-w-0 flex-1">
                  <span className="block break-words text-sm font-bold leading-snug text-ink-body">
                    {dishName}
                  </span>
                  {prepLabel && (
                    <span
                      data-testid="dish-prepared-status"
                      className="mt-0.5 block break-words text-xs font-semibold text-garden-ink"
                    >
                      {prepLabel}
                    </span>
                  )}
                </span>
              </button>
              {!isReadOnly && dishId && !(isHostingChosen && dishIndex === 0) && (
                <div className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-0.5">
                  <button
                    type="button"
                    data-testid={`remove-dish-${dishId}`}
                    aria-label={tWithVars(
                      'planner.removeDishAria',
                      'Remove {{name}}',
                      {
                        name: dishName,
                      },
                      locale
                    )}
                    onClick={() => {
                      if (day.date) {
                        void useWeekStore.getState().removeDish(index, day.date, dishId);
                      }
                    }}
                    className="flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition-colors hover:bg-terracotta-50 hover:text-hearth-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                  >
                    <Trash2 size={18} aria-hidden="true" />
                  </button>
                  {!isHostingChosen && (
                    <DragHandle
                      testId={`dish-drag-handle-${dishId}`}
                      start={(event) => startDishDrag(dishId, event)}
                      moveBySlot={(direction) => moveDishBySlot(dishId, direction)}
                      label={tWithVars(
                        'planner.holdToReorderDish',
                        'Hold to reorder {{name}}',
                        {
                          name: dishName,
                        },
                        locale
                      )}
                      instructions={t(
                        'planner.reorderDishInstructions',
                        'Hold to reorder. Use the Up and Down arrow keys to move this dish.',
                        locale
                      )}
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {!isReadOnly && onAddDish && (
        <div className="border-t border-chrome-line">
          <button
            type="button"
            data-testid="add-dish-button"
            onClick={onAddDish}
            className="flex min-h-12 w-full items-center gap-3 rounded-b-2xl px-3 py-2 text-left transition-colors hover:bg-terracotta-50/60 active:bg-terracotta/10 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <span
              aria-hidden="true"
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-dashed border-hearth-line text-hearth-ink"
            >
              <Plus size={18} />
            </span>
            <span className="text-sm font-bold text-hearth-ink">
              {t('planner.addDish', 'Add a dish', locale)}
            </span>
          </button>
        </div>
      )}
    </>
  );
}
