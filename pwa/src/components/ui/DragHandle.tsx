'use client';

import { useEffect, useRef, useState } from 'react';
import { GripVertical } from 'lucide-react';
import { cn } from '@/lib/utils';

// A deliberate hold with a small allowance for finger jitter.
const HOLD_MS = 250;
const SLOP_PX = 8;

interface DragHandleProps {
  start: (event: PointerEvent) => void;
  moveBySlot?: (direction: -1 | 1) => void;
  label: string;
  instructions: string;
  testId?: string;
  className?: string;
}

export function DragHandle({
  start,
  moveBySlot,
  label,
  instructions,
  testId = 'drag-handle',
  className,
}: DragHandleProps) {
  const ref = useRef<HTMLDivElement>(null);
  const startRef = useRef(start);
  const [grabbed, setGrabbed] = useState(false);

  useEffect(() => {
    startRef.current = start;
  }, [start]);

  useEffect(() => {
    const handle = ref.current;
    if (!handle) return;
    let pending: PointerEvent | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = false;
    const reset = () => {
      clearTimeout(timer);
      pending = null;
      active = false;
      setGrabbed(false);
    };
    const down = (event: PointerEvent) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      reset();
      pending = event;
      timer = setTimeout(() => {
        if (!pending) return;
        active = true;
        setGrabbed(true);
        startRef.current(pending);
        navigator.vibrate?.(15);
      }, HOLD_MS);
    };
    const move = (event: PointerEvent) => {
      if (!pending || active || event.pointerId !== pending.pointerId) return;
      if (Math.hypot(event.clientX - pending.clientX, event.clientY - pending.clientY) > SLOP_PX) {
        reset();
      }
    };
    const touchMove = (event: TouchEvent) => {
      // Keep native scrolling until activation. Once the browser starts scrolling,
      // pointercancel retires the hold; never change touch-action mid-gesture.
      if (active && event.cancelable) event.preventDefault();
      else if (!active) reset();
    };
    const additionalPointer = (event: PointerEvent) => {
      if (pending && event.pointerId !== pending.pointerId) reset();
    };
    const end = (event: PointerEvent) => {
      if (pending && event.pointerId === pending.pointerId) reset();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape') reset();
    };
    const contextMenu = (event: Event) => event.preventDefault();

    handle.addEventListener('pointerdown', down);
    handle.addEventListener('touchmove', touchMove, { passive: false });
    handle.addEventListener('contextmenu', contextMenu);
    window.addEventListener('pointerdown', additionalPointer);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    window.addEventListener('blur', reset);
    window.addEventListener('keydown', key);
    return () => {
      reset();
      handle.removeEventListener('pointerdown', down);
      handle.removeEventListener('touchmove', touchMove);
      handle.removeEventListener('contextmenu', contextMenu);
      window.removeEventListener('pointerdown', additionalPointer);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      window.removeEventListener('blur', reset);
      window.removeEventListener('keydown', key);
    };
  }, []);

  return (
    <div
      ref={ref}
      data-testid={testId}
      data-grabbed={grabbed}
      className={cn(
        'flex min-h-12 min-w-12 cursor-grab items-center justify-center rounded-2xl px-1 select-none group/handle active:cursor-grabbing',
        'touch-auto focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body',
        className
      )}
      style={{ WebkitTouchCallout: 'none' }}
      role="button"
      tabIndex={0}
      aria-label={instructions}
      aria-keyshortcuts="ArrowUp ArrowDown"
      title={label}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
        event.preventDefault();
        moveBySlot?.(event.key === 'ArrowUp' ? -1 : 1);
      }}
    >
      <span
        className={cn(
          'pointer-events-none flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors',
          grabbed && 'border border-garden-line bg-sage-50'
        )}
        aria-hidden="true"
      >
        <GripVertical
          className={cn(
            'transition-colors group-hover/handle:text-garden-ink',
            grabbed ? 'text-garden-ink' : 'text-icon-affordance'
          )}
          size={20}
        />
      </span>
    </div>
  );
}
