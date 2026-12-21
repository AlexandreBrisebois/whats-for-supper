'use client';

import { createPortal } from 'react-dom';
import { useLocale } from '@/components/common/LocaleProvider';
import type { usePlannerDrag } from '@/components/planner/usePlannerDrag';
import { displayHostingTitle } from '@/lib/api/hosting';
import { headlineDish, planDishes, emptyPlan } from '@/lib/planner/supperPlan';
import { t, tWithVars, type Locale } from '@/locales';

type DragPreview = NonNullable<ReturnType<typeof usePlannerDrag>['preview']>;

function getDragPreviewLabel(dragPreview: DragPreview, locale: Locale): string | null {
  const fromDay = dragPreview.snapshot[dragPreview.from];
  const fromPlan = fromDay ? (fromDay.plan ?? emptyPlan()) : null;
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
      { name: headlineName, count: extraCount },
      locale
    );
  }
  return headlineName;
}

function getDropFeedbackLabel(
  dragPreview: DragPreview,
  targetIndex: number,
  locale: Locale
): string {
  const fromDay = dragPreview.snapshot[dragPreview.from];
  const fromPlan = fromDay ? (fromDay.plan ?? emptyPlan()) : null;
  const targetDay = dragPreview.snapshot[targetIndex];
  const targetPlan = targetDay ? (targetDay.plan ?? emptyPlan()) : null;
  const canSwap =
    fromPlan?.kind !== 'hosting' &&
    ((targetPlan?.kind === 'meal' && Boolean(headlineDish(targetPlan)?.recipe?.id)) ||
      targetPlan?.kind === 'notCooking' ||
      targetPlan?.kind === 'mystery');
  return canSwap
    ? t('planner.swapMeals', 'Swap meals', locale)
    : t('planner.moveHere', 'Move here', locale);
}

export function PlannerDragPreviewPortal({
  dragPreview,
}: {
  dragPreview: ReturnType<typeof usePlannerDrag>['preview'];
}) {
  const { locale } = useLocale();
  if (!dragPreview) return null;

  return createPortal(
    <div
      data-testid="planner-drag-preview"
      aria-hidden="true"
      className="fixed z-[999] pointer-events-none rounded-2xl border-2 border-sage-700 bg-white p-4 shadow-xl text-ink-body font-bold"
      style={{ left: dragPreview.x, top: dragPreview.y, width: dragPreview.width }}
    >
      {getDragPreviewLabel(dragPreview, locale)}
      {dragPreview.target !== null && dragPreview.target !== dragPreview.from && (
        <span
          data-testid="planner-drop-feedback"
          className="block mt-2 text-xs font-bold text-garden-ink"
        >
          {getDropFeedbackLabel(dragPreview, dragPreview.target, locale)}
        </span>
      )}
    </div>,
    document.body
  );
}
