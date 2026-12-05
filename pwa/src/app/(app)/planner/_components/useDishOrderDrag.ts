'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

export interface DishOrderDragState {
  draggingId: string;
  fromIndex: number;
  targetIndex: number;
  previewOrder: string[];
}

interface SlotBound {
  top: number;
  bottom: number;
  mid: number;
}

/**
 * Moves a dish ID from `fromIndex` to `toIndex`, sliding intermediate dishes
 * up or down rather than swapping endpoints.
 */
export function reorderDishIds(
  list: readonly string[],
  fromIndex: number,
  toIndex: number
): string[] {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= list.length ||
    toIndex >= list.length
  ) {
    return [...list];
  }
  const next = [...list];
  const [moved] = next.splice(fromIndex, 1);
  if (moved === undefined) return [...list];
  next.splice(toIndex, 0, moved);
  return next;
}

function findTargetSlotIndex(adjustedY: number, slotBounds: readonly SlotBound[]): number {
  const firstSlot = slotBounds[0];
  const lastIndex = slotBounds.length - 1;
  const lastSlot = slotBounds[lastIndex];
  if (!firstSlot || !lastSlot) return 0;
  if (adjustedY <= firstSlot.bottom) return 0;
  if (adjustedY >= lastSlot.top) return lastIndex;

  let closestIndex = 0;
  let closestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < slotBounds.length; index += 1) {
    const slot = slotBounds[index];
    if (!slot) continue;
    if (adjustedY >= slot.top && adjustedY <= slot.bottom) {
      return index;
    }
    const distance = Math.abs(adjustedY - slot.mid);
    if (distance < closestDistance) {
      closestDistance = distance;
      closestIndex = index;
    }
  }
  return closestIndex;
}

interface UseDishOrderDragOptions {
  dishIds: readonly string[];
  rowRefs: React.MutableRefObject<Partial<Record<string, HTMLLIElement | null>>>;
  onCommit: (nextOrder: string[]) => void;
}

export function useDishOrderDrag({ dishIds, rowRefs, onCommit }: UseDishOrderDragOptions) {
  const [dragState, setDragState] = useState<DishOrderDragState | null>(null);
  const retireRef = useRef<(() => void) | null>(null);

  useEffect(() => () => retireRef.current?.(), []);

  const startDrag = useCallback(
    (dishId: string, event: PointerEvent) => {
      retireRef.current?.();
      const snapshot = [...dishIds];
      const fromIndex = snapshot.indexOf(dishId);
      if (fromIndex < 0) return;

      const slotBounds: SlotBound[] = snapshot.map((id) => {
        const rect = rowRefs.current[id]?.getBoundingClientRect();
        if (!rect) return { top: 0, bottom: 0, mid: 0 };
        return {
          top: rect.top,
          bottom: rect.bottom,
          mid: rect.top + rect.height / 2,
        };
      });

      const initialScrollY = window.scrollY;
      let latestY = event.clientY;
      let targetIndex = fromIndex;
      let ended = false;

      const updateTarget = () => {
        const adjustedY = latestY + (window.scrollY - initialScrollY);
        const nextIndex = findTargetSlotIndex(adjustedY, slotBounds);
        if (nextIndex !== targetIndex) {
          targetIndex = nextIndex;
          setDragState({
            draggingId: dishId,
            fromIndex,
            targetIndex,
            previewOrder: reorderDishIds(snapshot, fromIndex, targetIndex),
          });
        }
      };

      const onPointerMove = (nextEvent: PointerEvent) => {
        if (nextEvent.pointerId !== event.pointerId) return;
        latestY = nextEvent.clientY;
        updateTarget();
      };

      const preventScroll = (touchEvent: TouchEvent) => {
        if (touchEvent.cancelable) touchEvent.preventDefault();
      };

      const finish = (commit: boolean) => {
        if (ended) return;
        ended = true;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('touchmove', preventScroll);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onCancel);
        retireRef.current = null;
        setDragState(null);

        if (commit && targetIndex !== fromIndex) {
          onCommit(reorderDishIds(snapshot, fromIndex, targetIndex));
        }
      };

      const onPointerUp = (nextEvent: PointerEvent) => {
        if (nextEvent.pointerId !== event.pointerId) return;
        latestY = nextEvent.clientY;
        updateTarget();
        finish(true);
      };

      const onCancel = () => finish(false);

      const onPointerCancel = (nextEvent: PointerEvent) => {
        if (nextEvent.pointerId === event.pointerId) onCancel();
      };

      const onKeyDown = (nextEvent: KeyboardEvent) => {
        if (nextEvent.key === 'Escape') {
          nextEvent.preventDefault();
          nextEvent.stopImmediatePropagation();
          onCancel();
        }
      };

      retireRef.current = onCancel;
      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      window.addEventListener('pointercancel', onPointerCancel);
      window.addEventListener('touchmove', preventScroll, { passive: false });
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('blur', onCancel);

      setDragState({
        draggingId: dishId,
        fromIndex,
        targetIndex: fromIndex,
        previewOrder: snapshot,
      });
    },
    [dishIds, onCommit, rowRefs]
  );

  return {
    dragState,
    startDrag,
  };
}
