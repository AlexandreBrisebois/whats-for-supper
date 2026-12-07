import { useCallback, useLayoutEffect, useRef } from 'react';

interface CheckFocusIntent {
  control: HTMLButtonElement;
  adjacent: HTMLElement[];
  keyboard: boolean;
  week: string | null;
  scrollTop: number;
}

export function useGroceryCheckFocus(weekStartDate: string | null) {
  const checklistRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const checkFocus = useRef<CheckFocusIntent | null>(null);

  const setHeadingNode = useCallback((node: HTMLHeadingElement | null) => {
    headingRef.current = node;
  }, []);

  const preserveCheckFocus = (control: HTMLButtonElement, keyboard: boolean) => {
    if (document.activeElement !== control) return;
    const controls = Array.from(
      checklistRef.current?.querySelectorAll<HTMLButtonElement>('[role="checkbox"]') ?? []
    ).filter((button) => !button.closest('[hidden]'));
    const index = controls.indexOf(control);
    checkFocus.current = {
      control,
      adjacent: [...controls.slice(index + 1), ...controls.slice(0, index).reverse()],
      keyboard,
      week: weekStartDate,
      scrollTop: scrollRef.current?.scrollTop ?? 0,
    };
  };

  useLayoutEffect(() => {
    const intent = checkFocus.current;
    checkFocus.current = null;
    if (!intent || intent.week !== weekStartDate) return;
    // Never steal focus from a later user action. DOM reordering/removal can
    // return focus to body even though the initiating control was focused.
    if (document.activeElement !== document.body && document.activeElement !== intent.control)
      return;
    const isReachable = (element: HTMLElement) =>
      element.isConnected && !element.closest('[hidden]');
    const target = isReachable(intent.control)
      ? intent.control
      : intent.keyboard
        ? (intent.adjacent.find(isReachable) ?? headingRef.current)
        : null;
    if (target && document.activeElement !== target) target.focus({ preventScroll: true });
    if (scrollRef.current) scrollRef.current.scrollTop = intent.scrollTop;
  });

  const focusAisleOrderTrigger = useCallback(() => {
    requestAnimationFrame(() => {
      checklistRef.current
        ?.querySelector<HTMLButtonElement>('[data-testid="grocery-aisle-order-trigger"]')
        ?.focus();
    });
  }, []);

  return {
    checklistRef,
    scrollRef,
    setHeadingNode,
    preserveCheckFocus,
    focusAisleOrderTrigger,
  };
}
