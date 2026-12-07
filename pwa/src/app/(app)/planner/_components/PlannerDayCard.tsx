'use client';

import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Plus,
  Trash2,
  Users,
  UtensilsCrossed,
} from 'lucide-react';
import { DragHandle } from '@/components/ui/DragHandle';
import { PlannerDragHandle } from '@/components/planner/PlannerDragHandle';
import { displayHostingTitle } from '@/lib/api/hosting';
import { getImageUrl } from '@/lib/imageUtils';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import { requestHostingFindDate } from '@/lib/planner/plannerOverlay';
import { headlineDish, resolveDayPlan } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { getLocale, t, tWithVars } from '@/locales';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { PlannerDayMealBody } from './PlannerDayMealBody';
import { reorderDishIds, useDishOrderDrag } from './useDishOrderDrag';

interface PlannerDayCardProps {
  day: UILocalScheduleDay;
  index: number;
  successDay: number | null;
  successFading: boolean;
  reviewDay: number | null;
  reviewFading: boolean;
  onPivot: () => void;
  onOpenHostingOverview?: () => void;
  onAddDish?: () => void;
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
  onOpenHostingOverview,
  onAddDish,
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
  const dishRowRefs = useRef<Partial<Record<string, HTMLLIElement | null>>>({});
  const focusFrame = useRef<number | null>(null);
  const [localExpanded, setLocalExpanded] = useState(false);
  const [erroredImages, setErroredImages] = useState<Record<string, boolean>>({});
  const dishListId = useId();
  useEffect(
    () => () => {
      if (focusFrame.current !== null) cancelAnimationFrame(focusFrame.current);
    },
    []
  );

  const plan = day.plan ?? resolveDayPlan(day);
  const effectiveDropTarget = isDropTarget && plan.kind !== 'hosting';
  const isHostingOpen = plan.kind === 'hosting' && plan.status === 'open';
  const isHostingChosen = plan.kind === 'hosting' && plan.status === 'chosen';
  const dishes = useMemo(
    () => (plan.kind === 'meal' || isHostingChosen ? (plan.dishes ?? []) : []),
    [plan, isHostingChosen]
  );
  const hasMultipleDishes = dishes.length > 1 && !day._isPending;
  const effectiveExpanded = hasMultipleDishes && (isExpanded ?? localExpanded);
  const isReadOnly = isPast || Boolean(day._isPending);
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
      .filter((dish): dish is (typeof dishes)[number] => Boolean(dish));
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
        cardRef.current
          ?.querySelector<HTMLElement>(`[data-testid="dish-drag-handle-${dishId}"]`)
          ?.focus();
      });
    },
    [commitDishOrder, dishIds, isHostingChosen, isReadOnly]
  );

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
      const weekState = useWeekStore.getState();
      const snapshot = weekState.schedule;
      const from = snapshot.findIndex((item) => item._uiId === day._uiId);
      const to = from + direction;
      const fromDay = snapshot[from];
      const toDay = snapshot[to];
      const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
      const toPlan = toDay ? (toDay.plan ?? resolveDayPlan(toDay)) : null;
      const today = weekState.calendar?.today ?? null;
      if (from < 0 || to < 0 || to >= snapshot.length || !toDay) return;
      // Hosting days are never drop targets for meals or other hosting occasions.
      if (toPlan?.kind === 'hosting') return;
      if (fromPlan?.kind === 'hosting') {
        if (
          !fromDay?.date ||
          !toDay.date ||
          (today && ((fromDay.date && fromDay.date < today) || toDay.date < today))
        ) {
          return;
        }
        requestHostingFindDate({
          occasionId: fromPlan.occasionId,
          occasionTitle: displayHostingTitle(fromPlan.title),
          currentDate: fromDay.date,
          targetDate: toDay.date,
        });
        return;
      }
      if (fromPlan?.kind !== 'meal' || !headlineDish(fromPlan)?.recipe?.id) return;
      const focusOwner = document.activeElement;
      weekState.reorderLocally(from, to, snapshot);
      weekState.commitMove(from, to, snapshot);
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
      data-drop-target={effectiveDropTarget}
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
          data-drop-target={effectiveDropTarget}
          className={cn(
            'relative flex flex-col items-center justify-center w-10 shrink-0 rounded-xl',
            effectiveDropTarget && 'bg-sage/20 outline outline-2 outline-sage-700'
          )}
        >
          {effectiveDropTarget && (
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
            isPast ? 'bg-cream shadow-none' : 'bg-white shadow-sm',
            isDragSource
              ? 'outline outline-1 outline-dashed outline-ink-body/70 border-chrome-line'
              : 'border-chrome-line',
            effectiveDropTarget && 'outline outline-2 outline-sage-700',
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
          {!effectiveExpanded && (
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
                onOpenHostingOverview={onOpenHostingOverview}
                onViewRecipe={onViewRecipe}
                startRecipeDrag={startRecipeDrag}
                moveBySlot={moveBySlot}
              />
              {isHostingOpen && !isPast && (
                <div className="-mr-2.5 flex items-center self-stretch">
                  <PlannerDragHandle start={startRecipeDrag} moveBySlot={moveBySlot} />
                </div>
              )}
            </motion.div>
          )}
          {hasMultipleDishes && (
            <>
              {effectiveExpanded ? (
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
                    onClick={handleToggleExpand}
                    className="flex min-h-12 min-w-0 flex-1 basis-[8rem] items-center gap-2 px-4 py-2 max-[360px]:px-2 text-left text-xs font-bold text-ink-body transition-colors hover:bg-charcoal-100/60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block min-w-0 break-words">
                        {tWithVars('planner.dishesHide', '{{count}} dishes · Hide', {
                          count: dishes.length,
                        })}
                      </span>
                      {plan?.kind === 'hosting' && isHostingChosen && (
                        <span
                          data-testid="hosting-chosen-subtitle"
                          className="mt-0.5 flex items-center gap-1 text-xs font-medium text-ink-muted"
                        >
                          <Users size={12} aria-hidden="true" className="shrink-0" />
                          <span className="truncate">{displayHostingTitle(plan.title)}</span>
                        </span>
                      )}
                    </span>
                    <ChevronUp
                      size={18}
                      aria-hidden="true"
                      className="shrink-0 text-icon-affordance"
                    />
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
                        title={t('planner.choosePathTitle', 'Change this recipe')}
                        aria-label={t('planner.choosePathTitle', 'Change this recipe')}
                      >
                        <span
                          aria-hidden="true"
                          className="flex h-8 w-8 items-center justify-center rounded-xl bg-ochre-50 text-sunlight-ink"
                        >
                          <ArrowRightLeft size={16} />
                        </span>
                      </button>
                      {!isReadOnly && (
                        <PlannerDragHandle start={startRecipeDrag} moveBySlot={moveBySlot} />
                      )}
                    </div>
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  data-testid="dish-line-toggle"
                  aria-expanded={false}
                  aria-controls={dishListId}
                  onClick={handleToggleExpand}
                  className="flex min-h-12 w-full items-center justify-between gap-2 border-t border-chrome-line px-4 py-2 text-left text-xs font-medium text-ink-muted transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body rounded-b-2xl"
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
                  <ChevronDown
                    size={18}
                    aria-hidden="true"
                    className="shrink-0 text-icon-affordance"
                  />
                </button>
              )}
              {effectiveExpanded && (
                <>
                  <ul
                    id={dishListId}
                    data-testid="planner-dish-list"
                    aria-label={tWithVars('planner.dishesForDay', 'Dishes for {{day}}', {
                      day: day.date ? formatSupperPlanDate(day.date) : (day.day ?? ''),
                    })}
                    className={cn(
                      'divide-y divide-chrome-line border-t border-chrome-line',
                      (isReadOnly || !onAddDish) && 'rounded-b-2xl overflow-hidden'
                    )}
                  >
                    {displayDishes.map((dish, dishIndex) => {
                      const dishId = dish.recipe.id;
                      const dishKey = dishId ?? `__idx_${dishIndex}`;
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
                            dishDragState?.draggingId === dishId &&
                              'bg-white shadow-sm ring-1 ring-chrome-line'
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
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img
                                  src={getImageUrl(dish.recipe.image)}
                                  alt=""
                                  aria-hidden="true"
                                  className="h-full w-full object-cover"
                                  onError={() =>
                                    setErroredImages((prev) => ({ ...prev, [dishKey]: true }))
                                  }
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
                                aria-label={tWithVars('planner.removeDishAria', 'Remove {{name}}', {
                                  name: dishName,
                                })}
                                onClick={() => {
                                  if (day.date) {
                                    void useWeekStore
                                      .getState()
                                      .removeDish(index, day.date, dishId);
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
                                    { name: dishName }
                                  )}
                                  instructions={t(
                                    'planner.reorderDishInstructions',
                                    'Hold to reorder. Use the Up and Down arrow keys to move this dish.'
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
                          {t('planner.addDish', 'Add a dish')}
                        </span>
                      </button>
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
});
