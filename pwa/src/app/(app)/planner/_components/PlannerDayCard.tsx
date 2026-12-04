'use client';

import { memo, useCallback, useEffect, useId, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { headlineDish, resolveDayPlan } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { getLocale, t, tWithVars } from '@/locales';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { PlannerDayMealBody } from './PlannerDayMealBody';

interface PlannerDayCardProps {
  day: UILocalScheduleDay;
  index: number;
  successDay: number | null;
  successFading: boolean;
  reviewDay: number | null;
  reviewFading: boolean;
  onPivot: () => void;
  onViewRecipe: (recipeId: string) => void;
  startDrag: (from: number, event: PointerEvent) => void;
  isDragSource: boolean;
  isDropTarget: boolean;
  isWide: boolean;
  isToday: boolean;
  isPast: boolean;
  isExpanded?: boolean;
  onToggleExpand?: () => void;
  onCollapse?: () => void;
}

export const PlannerDayCard = memo(function PlannerDayCard({
  day,
  index,
  successDay,
  successFading,
  reviewDay,
  reviewFading,
  onPivot,
  onViewRecipe,
  startDrag,
  isDragSource,
  isDropTarget,
  isWide,
  isToday,
  isPast,
  isExpanded,
  onToggleExpand,
  onCollapse,
}: PlannerDayCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const focusFrame = useRef<number | null>(null);
  const [localExpanded, setLocalExpanded] = useState(false);
  const dishListId = useId();
  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    []
  );

  const plan = day.plan ?? resolveDayPlan(day);
  const dishes = plan.kind === 'meal' ? plan.dishes : [];
  const hasMultipleDishes = dishes.length > 1 && !day._isPending;
  const effectiveExpanded = hasMultipleDishes && (isExpanded ?? localExpanded);
  const isReadOnly =
    isPast ||
    day.status === 2 ||
    day.status === 4 ||
    Boolean(day.preparation) ||
    Boolean(day._isPending) ||
    (dishes.length > 0 && dishes.every((dish) => Boolean(dish.preparation)));

  const prevDishStateRef = useRef<{ date?: string | null; expanded: boolean; count: number }>({
    date: day.date,
    expanded: effectiveExpanded,
    count: dishes.length,
  });

  useEffect(() => {
    const prev = prevDishStateRef.current;
    if (prev.date === day.date && prev.expanded && prev.count > 1 && dishes.length === 1) {
      cardRef.current?.querySelector<HTMLElement>('[data-testid="edit-recipe-button"]')?.focus();
      onCollapse?.();
      setLocalExpanded(false);
    }
    prevDishStateRef.current = {
      date: day.date,
      expanded: effectiveExpanded,
      count: dishes.length,
    };
  }, [day.date, dishes.length, effectiveExpanded, onCollapse]);

  const handleToggleExpand = useCallback(() => {
    if (onToggleExpand) {
      onToggleExpand();
    } else {
      setLocalExpanded((prev) => !prev);
    }
  }, [onToggleExpand]);
  const startRecipeDrag = useCallback(
    (event: PointerEvent) => startDrag(index, event),
    [startDrag, index]
  );
  const moveBySlot = useCallback(
    (direction: -1 | 1) => {
      if (usePlannerStore.getState().isDragActive) return;
      const snapshot = useWeekStore.getState().schedule;
      const from = snapshot.findIndex((item) => item._uiId === day._uiId);
      const to = from + direction;
      const fromDay = snapshot[from];
      const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
      if (
        from < 0 ||
        to < 0 ||
        to >= snapshot.length ||
        fromPlan?.kind !== 'meal' ||
        !headlineDish(fromPlan)?.recipe?.id
      )
        return;
      const focusOwner = document.activeElement;
      useWeekStore.getState().reorderLocally(from, to, snapshot);
      useWeekStore.getState().commitMove(from, to, snapshot);
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
      focusFrame.current = requestAnimationFrame(() => {
        focusFrame.current = null;
        // A removed source handle leaves focus on body. Otherwise a newer focus
        // choice belongs to the user and must not be overridden by this move.
        if (
          document.activeElement !== focusOwner &&
          (focusOwner?.isConnected || document.activeElement !== document.body)
        )
          return;
        document
          .querySelector<HTMLElement>(
            `[data-testid="day-card-${to}"] [data-testid="planner-drag-handle"]`
          )
          ?.focus();
      });
    },
    [day._uiId]
  );

  return (
    <div
      ref={cardRef}
      className="w-full"
      data-temporal={isToday ? 'today' : isPast ? 'past' : 'neutral'}
      data-testid={`day-card-${index}`}
      data-date={day.date}
      data-drag-source={isDragSource}
      data-drop-target={isDropTarget}
      data-review-highlight={reviewDay === index && successDay !== index ? 'true' : undefined}
      id={`day-card-${index}`}
      tabIndex={-1}
    >
      {isToday && (
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <p
            data-testid="planner-today-label"
            className="min-w-0 max-w-full text-sm leading-5 font-semibold text-hearth-ink break-words"
          >
            {t('planner.today', 'Today')}
          </p>
          <span
            data-testid="planner-today-separator"
            aria-hidden="true"
            className="h-px min-w-4 flex-1 bg-terracotta/15"
          />
        </div>
      )}
      <div className="flex items-stretch gap-2 w-full">
        <div
          data-testid="planner-date"
          aria-current={isToday ? 'date' : undefined}
          data-drop-target={isDropTarget}
          className={cn(
            'relative flex flex-col items-center justify-center w-10 shrink-0 rounded-xl',
            isDropTarget && 'bg-sage/20 outline outline-2 outline-sage-700'
          )}
        >
          {isDropTarget && (
            <ChevronRight
              data-testid="planner-drop-arrow"
              aria-hidden="true"
              size={8}
              strokeWidth={3}
              className="absolute -right-2 top-1/2 -translate-y-1/2 text-garden-ink"
            />
          )}
          <div
            data-testid="planner-date-marker"
            className="w-full flex flex-col items-center justify-center rounded-xl py-2"
          >
            <span className="max-w-full break-all text-center text-xs font-semibold tracking-normal text-ink-muted leading-none mb-1">
              {day.date
                ? new Intl.DateTimeFormat(getLocale() === 'fr' ? 'fr-CA' : 'en-CA', {
                    weekday: 'short',
                    timeZone: 'UTC',
                  }).format(new Date(day.date))
                : day.day}
            </span>
            <span className="max-w-full break-all text-center text-lg font-heading font-extrabold text-ink-body leading-none">
              {(() => {
                if (!day.date) return '';
                const d = new Date(day.date);
                return d.getUTCDate();
              })()}
            </span>
            <span className="max-w-full break-all text-center text-xs font-semibold tracking-normal text-ink-muted leading-none mt-1">
              {(() => {
                if (!day.date) return '';
                const d = new Date(day.date);
                return d.toLocaleDateString(getLocale() === 'fr' ? 'fr-CA' : 'en-CA', {
                  month: 'short',
                  timeZone: 'UTC',
                });
              })()}
            </span>
          </div>
        </div>
        <div
          className={cn(
            'flex-1 min-w-0 rounded-2xl relative group border',
            isPast ? 'bg-cream shadow-none' : 'glass shadow-sm',
            isDragSource
              ? 'outline outline-1 outline-dashed outline-ink-body/70'
              : 'border-white/20',
            isDropTarget && 'outline outline-2 outline-sage-700',
            successDay === index &&
              cn(
                'ring-4 ring-offset-4 transition-shadow duration-500 motion-reduce:transition-none',
                successFading ? 'ring-transparent ring-offset-transparent' : 'ring-sage'
              ),
            reviewDay === index &&
              successDay !== index &&
              cn(
                'ring-4 ring-offset-4 transition-shadow duration-500 motion-reduce:transition-none',
                reviewFading ? 'ring-transparent ring-offset-transparent' : 'ring-hearth-line'
              )
          )}
          data-testid="planner-meal"
        >
          {isDragSource && (
            <span className="absolute -top-2.5 left-2 z-20 rounded-full bg-cream px-2 text-xs font-bold text-ink-body">
              {t('planner.moveSource', 'Moving from this day')}
            </span>
          )}
          <motion.div
            whileTap={{ scale: 0.98 }}
            className={cn(
              'flex items-stretch px-4 relative z-10 max-[360px]:flex-col max-[360px]:gap-2',
              isWide ? 'py-2 min-h-[64px]' : 'py-2.5 min-h-[72px]'
            )}
          >
            <PlannerDayMealBody
              day={day}
              isWide={isWide}
              isPast={isPast}
              isDragSource={isDragSource}
              onPivot={onPivot}
              onViewRecipe={onViewRecipe}
              startRecipeDrag={startRecipeDrag}
              moveBySlot={moveBySlot}
            />
          </motion.div>
          {hasMultipleDishes && (
            <>
              <button
                type="button"
                data-testid="dish-line-toggle"
                aria-expanded={effectiveExpanded}
                aria-controls={dishListId}
                onClick={handleToggleExpand}
                className={cn(
                  'flex min-h-12 w-full items-center border-t border-chrome-line px-4 py-2 text-left text-xs font-medium text-ink-muted transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body',
                  effectiveExpanded ? 'rounded-none' : 'rounded-b-2xl'
                )}
              >
                <span className="line-clamp-1 min-w-0 flex-1 break-words">
                  {tWithVars('planner.withDishes', 'with {{dishes}}', {
                    dishes: dishes
                      .slice(1)
                      .map(
                        (dish) => dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe')
                      )
                      .join(', '),
                  })}
                </span>
              </button>
              {effectiveExpanded && (
                <ul
                  id={dishListId}
                  data-testid="planner-dish-list"
                  aria-label={tWithVars('planner.dishesForDay', 'Dishes for {{day}}', {
                    day: day.date ? formatSupperPlanDate(day.date) : (day.day ?? ''),
                  })}
                  className="divide-y divide-chrome-line border-t border-chrome-line rounded-b-2xl"
                >
                  {dishes.map((dish, dishIndex) => {
                    const dishId = dish.recipe.id;
                    const dishName =
                      dish.recipe.name || t('recipes.unknownRecipe', 'Unknown Recipe');
                    const dishPrep =
                      dish.preparation ?? (day.status === 2 ? day.preparation : null);
                    const prepDate = dishPrep?.preparedOn?.toString() ?? '';
                    const prepLabel = prepDate
                      ? tWithVars('cook.preparedOn', 'Prepared {{date}}', {
                          date: formatSupperPlanDate(prepDate),
                        })
                      : null;

                    return (
                      <li
                        key={dishId ?? dishIndex}
                        data-testid={dishId ? `dish-row-${dishId}` : undefined}
                        className="flex flex-col gap-2 px-3 py-2.5 max-[360px]:px-2"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            if (dishId) onViewRecipe(dishId);
                          }}
                          className="flex min-h-12 w-full max-w-full flex-wrap items-center justify-between gap-2 rounded-xl px-1 py-1 text-left transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                        >
                          <span className="min-w-0 flex-1 break-words text-sm font-bold text-ink-body">
                            {dishName}
                          </span>
                          {dishIndex === 0 && (
                            <span
                              data-testid="dish-shown-first"
                              className="max-w-full whitespace-normal break-words rounded-full border border-garden-line bg-sage-50 px-2.5 py-0.5 text-center text-xs font-semibold text-garden-ink"
                            >
                              {t('planner.shownFirst', 'Shown first')}
                            </span>
                          )}
                          {prepLabel && (
                            <span
                              data-testid="dish-prepared-status"
                              className="max-w-full whitespace-normal break-words text-xs font-semibold text-garden-ink"
                            >
                              {prepLabel}
                            </span>
                          )}
                        </button>
                        {!isReadOnly && dishId && (
                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {dishIndex > 0 && (
                              <button
                                type="button"
                                data-testid={`show-first-dish-${dishId}`}
                                aria-label={tWithVars(
                                  'planner.showFirstDishAria',
                                  'Show {{name}} first',
                                  { name: dishName }
                                )}
                                onClick={() => {
                                  if (day.date) {
                                    void useWeekStore
                                      .getState()
                                      .showDishFirst(index, day.date, dishId);
                                  }
                                }}
                                className="flex min-h-12 min-w-12 max-w-full items-center justify-center whitespace-normal break-words rounded-xl border border-chrome-line bg-white px-2.5 py-2 text-center text-xs font-semibold text-ink-body transition-colors hover:bg-charcoal-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                              >
                                {t('planner.showFirst', 'Show first')}
                              </button>
                            )}
                            <button
                              type="button"
                              data-testid={`remove-dish-${dishId}`}
                              aria-label={tWithVars('planner.removeDishAria', 'Remove {{name}}', {
                                name: dishName,
                              })}
                              onClick={() => {
                                if (day.date) {
                                  void useWeekStore.getState().removeDish(index, day.date, dishId);
                                }
                              }}
                              className="flex min-h-12 min-w-12 max-w-full items-center justify-center whitespace-normal break-words rounded-xl border border-hearth-line bg-terracotta-50 px-2.5 py-2 text-center text-xs font-semibold text-hearth-ink transition-colors hover:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                            >
                              {t('planner.removeDish', 'Remove')}
                            </button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
