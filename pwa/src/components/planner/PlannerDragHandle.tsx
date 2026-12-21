'use client';

import { useLocale } from '@/components/common/LocaleProvider';
import { DragHandle } from '@/components/ui/DragHandle';
import { t } from '@/locales';

export function PlannerDragHandle({
  start,
  moveBySlot,
}: {
  start: (event: PointerEvent) => void;
  moveBySlot?: (direction: -1 | 1) => void;
}) {
  const { locale } = useLocale();
  return (
    <DragHandle
      start={start}
      moveBySlot={moveBySlot}
      testId="planner-drag-handle"
      className="h-full"
      label={t('planner.holdToMove', 'Hold to move', locale)}
      instructions={t(
        'planner.moveInstructions',
        'Hold to move. Use the Up and Down arrow keys to move one day.',
        locale
      )}
    />
  );
}
