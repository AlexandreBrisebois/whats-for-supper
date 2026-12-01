'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { GrocerySection } from '@/lib/grocery/aisleMapper';

export interface AisleOrderDragState {
  draggingSection: GrocerySection;
  fromIndex: number;
  targetIndex: number;
  previewOrder: GrocerySection[];
}

interface SlotBound {
  top: number;
  bottom: number;
  mid: number;
}

/**
 * Moves an aisle from `fromIndex` to `toIndex`, sliding intermediate items up or down
 * rather than swapping the two endpoints.
 */
export function reorderAisleList(
  list: readonly GrocerySection[],
  fromIndex: number,
  toIndex: number
): GrocerySection[] {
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

interface UseAisleOrderDragOptions {
  aisleOrder: readonly GrocerySection[];
  rowRefs: React.MutableRefObject<Partial<Record<GrocerySection, HTMLLIElement | null>>>;
  scrollContainerRef: React.MutableRefObject<HTMLDivElement | null>;
  onCommit: (nextOrder: GrocerySection[]) => void;
}

export function useAisleOrderDrag({
  aisleOrder,
  rowRefs,
  scrollContainerRef,
  onCommit,
}: UseAisleOrderDragOptions) {
  const [dragState, setDragState] = useState<AisleOrderDragState | null>(null);
  const retireRef = useRef<(() => void) | null>(null);
  const isDraggingRef = useRef(false);

  useEffect(() => () => retireRef.current?.(), []);

  const startDrag = useCallback(
    (section: GrocerySection, event: PointerEvent) => {
      retireRef.current?.();
      const snapshot = [...aisleOrder];
      const fromIndex = snapshot.indexOf(section);
      if (fromIndex < 0) return;

      const slotBounds: SlotBound[] = snapshot.map((item) => {
        const rect = rowRefs.current[item]?.getBoundingClientRect();
        if (!rect) return { top: 0, bottom: 0, mid: 0 };
        return {
          top: rect.top,
          bottom: rect.bottom,
          mid: rect.top + rect.height / 2,
        };
      });

      const initialScrollTop = scrollContainerRef.current?.scrollTop ?? 0;
      let latestY = event.clientY;
      let targetIndex = fromIndex;
      let ended = false;
      isDraggingRef.current = true;

      const updateTarget = () => {
        const currentScrollTop = scrollContainerRef.current?.scrollTop ?? 0;
        const adjustedY = latestY + (currentScrollTop - initialScrollTop);
        const nextIndex = findTargetSlotIndex(adjustedY, slotBounds);
        if (nextIndex !== targetIndex) {
          targetIndex = nextIndex;
          setDragState({
            draggingSection: section,
            fromIndex,
            targetIndex,
            previewOrder: reorderAisleList(snapshot, fromIndex, targetIndex),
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
        isDraggingRef.current = false;
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerCancel);
        window.removeEventListener('touchmove', preventScroll);
        window.removeEventListener('keydown', onKeyDown, true);
        window.removeEventListener('blur', onCancel);
        retireRef.current = null;
        setDragState(null);

        if (commit && targetIndex !== fromIndex) {
          onCommit(reorderAisleList(snapshot, fromIndex, targetIndex));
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
        draggingSection: section,
        fromIndex,
        targetIndex: fromIndex,
        previewOrder: snapshot,
      });
    },
    [aisleOrder, onCommit, rowRefs, scrollContainerRef]
  );

  return {
    dragState,
    startDrag,
    isDraggingRef,
  };
}
