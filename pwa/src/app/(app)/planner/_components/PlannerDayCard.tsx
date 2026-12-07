'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { PlannerDragHandle } from '@/components/planner/PlannerDragHandle';
import { resolveDayPlan } from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { t } from '@/locales';
import type { UILocalScheduleDay } from '@/store/weekStore';
import { PlannerDayDateColumn } from './PlannerDayDateColumn';
import { PlannerDayDishDrawer } from './PlannerDayDishDrawer';
import { PlannerDayMealBody } from './PlannerDayMealBody';
import { usePlannerDaySlotMove } from './usePlannerDaySlotMove';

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
  const [localExpanded, setLocalExpanded] = useState(false);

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

  const moveBySlot = usePlannerDaySlotMove(day._uiId);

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
        <PlannerDayDateColumn
          day={day}
          isToday={isToday}
          effectiveDropTarget={effectiveDropTarget}
        />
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
            <PlannerDayDishDrawer
              day={day}
              index={index}
              plan={plan}
              dishes={dishes}
              isHostingChosen={isHostingChosen}
              isPast={isPast}
              isReadOnly={isReadOnly}
              effectiveExpanded={effectiveExpanded}
              onToggleExpand={handleToggleExpand}
              onPivot={onPivot}
              onAddDish={onAddDish}
              onViewRecipe={onViewRecipe}
              startRecipeDrag={startRecipeDrag}
              moveBySlot={moveBySlot}
            />
          )}
        </div>
      </div>
    </div>
  );
});
