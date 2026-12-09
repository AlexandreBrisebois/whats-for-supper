'use client';

import { createPortal } from 'react-dom';
import type { usePlannerDrag } from '@/components/planner/usePlannerDrag';
import { displayHostingTitle } from '@/lib/api/hosting';
import { headlineDish, planDishes, resolveDayPlan } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';

type DragPreview = NonNullable<ReturnType<typeof usePlannerDrag>['preview']>;

function getDragPreviewLabel(dragPreview: DragPreview): string | null {
  const fromDay = dragPreview.snapshot[dragPreview.from];
  const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
  const dishes = planDishes(fromPlan);
  const headlineName = headlineDish(fromPlan)?.recipe?.name ?? null;
  if (!headlineName) {
    return fromPlan?.kind === 'hosting' ? displayHostingTitle(fromPlan.title) : null;
  }
  if (dishes && dishes.length > 1) {
    const extraCount = dishes.length - 1;
    return tWithVars(
      extraCount === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
      extraCount === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
      { name: headlineName, count: extraCount }
    );
  }
  return headlineName;
}

function getDropFeedbackLabel(dragPreview: DragPreview, targetIndex: number): string {
  const fromDay = dragPreview.snapshot[dragPreview.from];
  const fromPlan = fromDay ? (fromDay.plan ?? resolveDayPlan(fromDay)) : null;
  const targetDay = dragPreview.snapshot[targetIndex];
  const targetPlan = targetDay ? (targetDay.plan ?? resolveDayPlan(targetDay)) : null;
  const canSwap =
    fromPlan?.kind !== 'hosting' &&
    ((targetPlan?.kind === 'meal' && Boolean(headlineDish(targetPlan)?.recipe?.id)) ||
      targetPlan?.kind === 'notCooking' ||
      targetPlan?.kind === 'mystery');
  return canSwap ? t('planner.swapMeals', 'Swap meals') : t('planner.moveHere', 'Move here');
}

export function PlannerDragPreviewPortal({
  dragPreview,
}: {
  dragPreview: ReturnType<typeof usePlannerDrag>['preview'];
}) {
  if (!dragPreview) return null;

  return createPortal(
    <div
      data-testid="planner-drag-preview"
      aria-hidden="true"
      className="fixed z-[999] pointer-events-none rounded-2xl border-2 border-sage-700 bg-white p-4 shadow-xl text-ink-body font-bold"
      style={{ left: dragPreview.x, top: dragPreview.y, width: dragPreview.width }}
    >
      {getDragPreviewLabel(dragPreview)}
      {dragPreview.target !== null && dragPreview.target !== dragPreview.from && (
        <span
          data-testid="planner-drop-feedback"
          className="block mt-2 text-xs font-bold text-garden-ink"
        >
          {getDropFeedbackLabel(dragPreview, dragPreview.target)}
        </span>
      )}
    </div>,
    document.body
  );
}
