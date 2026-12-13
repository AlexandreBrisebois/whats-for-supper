'use client';

import type { PointerEvent as ReactPointerEvent } from 'react';
import {
  useAnimation,
  useDragControls,
  useMotionValue,
  useTransform,
  type MotionStyle,
} from 'framer-motion';

export function isCardSurface(target: EventTarget | null, card: HTMLElement | null) {
  if (!(target instanceof Element) || !card) return false;
  const control = target.closest(
    'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [contenteditable]:not([contenteditable="false"])'
  );
  return !control || control === card;
}

export function useHorizontalCardMotion(isFront: boolean) {
  const x = useMotionValue(0);
  const rotate = useTransform(x, [-200, 200], [-15, 15]);
  const controls = useAnimation();
  const dragControls = useDragControls();

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (
      !isFront ||
      event.isPrimary === false ||
      event.button > 0 ||
      !isCardSurface(event.target, event.currentTarget)
    )
      return false;
    dragControls.start(event);
    return true;
  };

  return {
    x,
    controls,
    motionStyle: {
      x,
      rotate,
      transformOrigin: 'bottom center',
      touchAction: 'pan-y',
      userSelect: 'none',
      WebkitUserSelect: 'none',
      WebkitTouchCallout: 'none',
      willChange: 'transform',
    } satisfies MotionStyle,
    startDrag,
    dragProps: {
      drag: isFront ? ('x' as const) : (false as const),
      dragControls,
      dragListener: false,
      dragConstraints: { left: 0, right: 0 },
      dragElastic: 1,
      dragMomentum: false,
    },
  };
}
