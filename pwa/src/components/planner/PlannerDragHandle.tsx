'use client';

import { DragHandle } from '@/components/ui/DragHandle';
import { t } from '@/locales';

export function PlannerDragHandle({
  start,
  moveBySlot,
}: {
  start: (event: PointerEvent) => void;
  moveBySlot?: (direction: -1 | 1) => void;
}) {
  return (
    <DragHandle
      start={start}
      moveBySlot={moveBySlot}
      testId="planner-drag-handle"
      className="h-full"
      label={t('planner.holdToMove', 'Hold to move')}
      instructions={t(
        'planner.moveInstructions',
        'Hold to move. Use the Up and Down arrow keys to move one day.'
      )}
    />
  );
}
