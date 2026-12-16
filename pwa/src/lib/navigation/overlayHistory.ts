const OVERLAY_STATE_KEY = '__wfsOverlay';
const CLEAN_FALLBACK_TIMEOUT_MS = 500;

export interface OverlayRegistration {
  token: string;
  onDismiss: () => void;
  canDismiss?: () => boolean;
}

interface OverlayEntry {
  token: string;
  onDismiss: () => void;
  canDismiss?: () => boolean;
}

const stack: OverlayEntry[] = [];
const pendingUnregister = new Set<string>();
const afterCleanCallbacks: Array<() => void> = [];

let flushScheduled = false;
let programmaticPopsPending = 0;
let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
let deferredFlushTimer: ReturnType<typeof setTimeout> | null = null;
let listenerAttached = false;
let nextTokenId = 0;

function readOverlayToken(): unknown {
  if (typeof window === 'undefined') return undefined;
  const state = window.history.state;
  if (!state || typeof state !== 'object') return undefined;
  return (state as Record<string, unknown>)[OVERLAY_STATE_KEY];
}

function baseHistoryState(): Record<string, unknown> {
  if (typeof window === 'undefined') return {};
  const state = window.history.state;
  if (!state || typeof state !== 'object' || Array.isArray(state)) return {};
  return { ...(state as Record<string, unknown>) };
}

function flushAfterCleanCallbacks() {
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  if (deferredFlushTimer !== null) {
    clearTimeout(deferredFlushTimer);
    deferredFlushTimer = null;
  }
  while (afterCleanCallbacks.length > 0) {
    const callback = afterCleanCallbacks.shift();
    callback?.();
  }
}

function scheduleDeferredFlush() {
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  if (deferredFlushTimer === null) {
    deferredFlushTimer = setTimeout(() => {
      deferredFlushTimer = null;
      flushAfterCleanCallbacks();
    }, 0);
  }
}

function armFallbackTimer() {
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
  }
  fallbackTimer = setTimeout(() => {
    fallbackTimer = null;
    if (programmaticPopsPending > 0) {
      programmaticPopsPending -= 1;
    }
    flushAfterCleanCallbacks();
  }, CLEAN_FALLBACK_TIMEOUT_MS);
}

function handlePopState() {
  if (programmaticPopsPending > 0) {
    programmaticPopsPending -= 1;
    if (programmaticPopsPending === 0) {
      detachPopStateListenerIfIdle();
      if (afterCleanCallbacks.length > 0) {
        scheduleDeferredFlush();
      }
    }
    return;
  }

  if (stack.length === 0) return;

  const top = stack[stack.length - 1];
  if (!top) return;

  if (top.canDismiss && !top.canDismiss()) {
    window.history.pushState(
      { ...baseHistoryState(), [OVERLAY_STATE_KEY]: top.token },
      '',
      window.location.href
    );
    return;
  }

  stack.pop();
  pendingUnregister.delete(top.token);
  detachPopStateListenerIfIdle();
  top.onDismiss();
}

function attachPopStateListener() {
  if (typeof window === 'undefined' || listenerAttached) return;
  window.addEventListener('popstate', handlePopState);
  listenerAttached = true;
}

function detachPopStateListenerIfIdle() {
  if (
    typeof window === 'undefined' ||
    !listenerAttached ||
    stack.length > 0 ||
    programmaticPopsPending > 0
  ) {
    return;
  }
  window.removeEventListener('popstate', handlePopState);
  listenerAttached = false;
}

function scheduleUnregisterFlush() {
  if (flushScheduled) return;
  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    if (typeof window === 'undefined') {
      pendingUnregister.clear();
      return;
    }

    const originalTop = stack[stack.length - 1];
    let topRemovedCount = 0;
    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const entry = stack[i];
      if (!entry || !pendingUnregister.has(entry.token)) break;
      topRemovedCount += 1;
    }

    for (let i = stack.length - 1; i >= 0; i -= 1) {
      const entry = stack[i];
      if (entry && pendingUnregister.has(entry.token)) {
        stack.splice(i, 1);
      }
    }
    pendingUnregister.clear();

    if (topRemovedCount > 0 && originalTop && readOverlayToken() === originalTop.token) {
      programmaticPopsPending += 1;
      if (topRemovedCount === 1) {
        window.history.back();
      } else {
        window.history.go(-topRemovedCount);
      }
    } else {
      detachPopStateListenerIfIdle();
    }
  });
}

export function createOverlayToken(): string {
  nextTokenId += 1;
  return `wfs-overlay-${nextTokenId}`;
}

export function registerOverlay({ token, onDismiss, canDismiss }: OverlayRegistration) {
  if (typeof window === 'undefined') return;
  attachPopStateListener();

  const existingIndex = stack.findIndex((entry) => entry.token === token);
  if (existingIndex !== -1) {
    pendingUnregister.delete(token);
    const existing = stack[existingIndex];
    if (existing) {
      existing.onDismiss = onDismiss;
      existing.canDismiss = canDismiss;
    }
    return;
  }

  const top = stack[stack.length - 1];
  if (top && pendingUnregister.has(top.token) && readOverlayToken() === top.token) {
    pendingUnregister.delete(top.token);
    stack[stack.length - 1] = { token, onDismiss, canDismiss };
    window.history.replaceState(
      { ...baseHistoryState(), [OVERLAY_STATE_KEY]: token },
      '',
      window.location.href
    );
    return;
  }

  stack.push({ token, onDismiss, canDismiss });
  window.history.pushState(
    { ...baseHistoryState(), [OVERLAY_STATE_KEY]: token },
    '',
    window.location.href
  );
}

export function updateOverlayHandlers(
  token: string,
  onDismiss: () => void,
  canDismiss?: () => boolean
) {
  const entry = stack.find((item) => item.token === token);
  if (!entry) return;
  entry.onDismiss = onDismiss;
  entry.canDismiss = canDismiss;
}

export function unregisterOverlay(token: string) {
  if (!stack.some((entry) => entry.token === token)) {
    pendingUnregister.delete(token);
    return;
  }
  pendingUnregister.add(token);
  scheduleUnregisterFlush();
}

export function runAfterOverlayHistoryClean(callback: () => void) {
  if (typeof window === 'undefined') {
    callback();
    return;
  }

  if (programmaticPopsPending > 0) {
    afterCleanCallbacks.push(callback);
    armFallbackTimer();
    return;
  }

  if (deferredFlushTimer !== null) {
    afterCleanCallbacks.push(callback);
    return;
  }

  const top = stack[stack.length - 1];
  if (top && readOverlayToken() === top.token) {
    const popCount = stack.length;
    stack.length = 0;
    pendingUnregister.clear();

    programmaticPopsPending += 1;
    afterCleanCallbacks.push(callback);
    armFallbackTimer();
    if (popCount === 1) {
      window.history.back();
    } else {
      window.history.go(-popCount);
    }
    return;
  }

  callback();
}

export function resetOverlayHistoryForTests() {
  if (typeof window !== 'undefined' && listenerAttached) {
    window.removeEventListener('popstate', handlePopState);
  }
  if (fallbackTimer !== null) {
    clearTimeout(fallbackTimer);
    fallbackTimer = null;
  }
  if (deferredFlushTimer !== null) {
    clearTimeout(deferredFlushTimer);
    deferredFlushTimer = null;
  }
  stack.length = 0;
  pendingUnregister.clear();
  afterCleanCallbacks.length = 0;
  flushScheduled = false;
  programmaticPopsPending = 0;
  listenerAttached = false;
  nextTokenId = 0;
}
