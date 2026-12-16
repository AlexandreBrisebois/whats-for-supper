import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createOverlayToken,
  registerOverlay,
  resetOverlayHistoryForTests,
  runAfterOverlayHistoryClean,
  unregisterOverlay,
} from './overlayHistory';

const dispatchPopState = () => {
  window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
};

const flushMicrotasks = async () => {
  await Promise.resolve();
  await Promise.resolve();
};

describe('overlayHistory', () => {
  beforeEach(() => {
    resetOverlayHistoryForTests();
    window.history.replaceState({ existing: 'root' }, '', '/recipes');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    resetOverlayHistoryForTests();
  });

  it('registers LIFO sentinels and dismisses only the topmost overlay per popstate', () => {
    const firstDismiss = vi.fn();
    const secondDismiss = vi.fn();
    const firstToken = createOverlayToken();
    const secondToken = createOverlayToken();

    registerOverlay({ token: firstToken, onDismiss: firstDismiss });
    expect(window.history.state?.__wfsOverlay).toBe(firstToken);
    expect(window.history.state?.existing).toBe('root');

    registerOverlay({ token: secondToken, onDismiss: secondDismiss });
    expect(window.history.state?.__wfsOverlay).toBe(secondToken);

    window.history.replaceState({ existing: 'root', __wfsOverlay: firstToken }, '', '/recipes');
    dispatchPopState();

    expect(secondDismiss).toHaveBeenCalledTimes(1);
    expect(firstDismiss).not.toHaveBeenCalled();

    window.history.replaceState({ existing: 'root' }, '', '/recipes');
    dispatchPopState();

    expect(firstDismiss).toHaveBeenCalledTimes(1);
  });

  it('preserves existing window.history.state keys including portionsDraft', () => {
    window.history.replaceState(
      { __NA: true, portionsDraft: '2026-04-06', custom: 42 },
      '',
      '/planner'
    );
    const token = createOverlayToken();
    registerOverlay({ token, onDismiss: vi.fn() });

    expect(window.history.state).toEqual({
      __NA: true,
      portionsDraft: '2026-04-06',
      custom: 42,
      __wfsOverlay: token,
    });
  });

  it('handles React StrictMode double-mount in the same tick without duplicate push or history.back', async () => {
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const backSpy = vi.spyOn(window.history, 'back');
    const token = createOverlayToken();
    const firstDismiss = vi.fn();
    const remountDismiss = vi.fn();

    registerOverlay({ token, onDismiss: firstDismiss });
    unregisterOverlay(token);
    registerOverlay({ token, onDismiss: remountDismiss });

    await flushMicrotasks();

    expect(pushSpy).toHaveBeenCalledTimes(1);
    expect(backSpy).not.toHaveBeenCalled();

    window.history.replaceState({ existing: 'root' }, '', '/recipes');
    dispatchPopState();

    expect(firstDismiss).not.toHaveBeenCalled();
    expect(remountDismiss).toHaveBeenCalledTimes(1);
  });

  it('re-pushes sentinel and blocks dismissal when canDismiss returns false', () => {
    let allowDismiss = false;
    const onDismiss = vi.fn();
    const token = createOverlayToken();
    registerOverlay({
      token,
      onDismiss,
      canDismiss: () => allowDismiss,
    });

    const pushSpy = vi.spyOn(window.history, 'pushState');
    window.history.replaceState({ existing: 'root' }, '', '/recipes');
    dispatchPopState();

    expect(onDismiss).not.toHaveBeenCalled();
    expect(pushSpy).toHaveBeenCalledWith(
      expect.objectContaining({ __wfsOverlay: token }),
      '',
      window.location.href
    );

    allowDismiss = true;
    window.history.replaceState({ existing: 'root' }, '', '/recipes');
    dispatchPopState();
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('pops sentinel cleanly on unmount without dismissing lower overlays', async () => {
    const firstDismiss = vi.fn();
    const secondDismiss = vi.fn();
    const firstToken = createOverlayToken();
    const secondToken = createOverlayToken();

    registerOverlay({ token: firstToken, onDismiss: firstDismiss });
    registerOverlay({ token: secondToken, onDismiss: secondDismiss });

    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({ existing: 'root', __wfsOverlay: firstToken }, '', '/recipes');
      dispatchPopState();
    });

    unregisterOverlay(secondToken);
    await flushMicrotasks();

    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(firstDismiss).not.toHaveBeenCalled();
    expect(secondDismiss).not.toHaveBeenCalled();
  });

  it('pops multiple simultaneously unmounted overlays via history.go', async () => {
    const firstToken = createOverlayToken();
    const secondToken = createOverlayToken();
    registerOverlay({ token: firstToken, onDismiss: vi.fn() });
    registerOverlay({ token: secondToken, onDismiss: vi.fn() });

    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {
      window.history.replaceState({ existing: 'root' }, '', '/recipes');
      dispatchPopState();
    });

    unregisterOverlay(secondToken);
    unregisterOverlay(firstToken);
    await flushMicrotasks();

    expect(goSpy).toHaveBeenCalledWith(-2);
  });

  it('replaces top sentinel on sheet-to-sheet swap in the same commit', async () => {
    const firstToken = createOverlayToken();
    const secondToken = createOverlayToken();
    registerOverlay({ token: firstToken, onDismiss: vi.fn() });

    const replaceSpy = vi.spyOn(window.history, 'replaceState');
    const pushSpy = vi.spyOn(window.history, 'pushState');
    const backSpy = vi.spyOn(window.history, 'back');

    unregisterOverlay(firstToken);
    registerOverlay({ token: secondToken, onDismiss: vi.fn() });

    await flushMicrotasks();

    expect(replaceSpy).toHaveBeenCalledWith(
      expect.objectContaining({ __wfsOverlay: secondToken }),
      '',
      window.location.href
    );
    expect(pushSpy).not.toHaveBeenCalled();
    expect(backSpy).not.toHaveBeenCalled();
  });

  it('does not call history.back on unmount when forward navigation already changed history state', async () => {
    const token = createOverlayToken();
    registerOverlay({ token, onDismiss: vi.fn() });

    window.history.pushState({ nextRoute: true }, '', '/planner');
    const backSpy = vi.spyOn(window.history, 'back');

    unregisterOverlay(token);
    await flushMicrotasks();

    expect(backSpy).not.toHaveBeenCalled();
  });

  it('coordinates runAfterOverlayHistoryClean for both popstate and explicit X close', async () => {
    const callbackSync = vi.fn();
    runAfterOverlayHistoryClean(callbackSync);
    expect(callbackSync).toHaveBeenCalledTimes(1);

    const token = createOverlayToken();
    registerOverlay({ token, onDismiss: vi.fn() });

    const callbackAfterBack = vi.fn();
    const backSpy = vi.spyOn(window.history, 'back').mockImplementation(() => {
      window.history.replaceState({ existing: 'root' }, '', '/recipes');
    });

    runAfterOverlayHistoryClean(callbackAfterBack);
    expect(backSpy).toHaveBeenCalledTimes(1);
    expect(callbackAfterBack).not.toHaveBeenCalled();

    dispatchPopState();
    expect(callbackAfterBack).not.toHaveBeenCalled();

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(callbackAfterBack).toHaveBeenCalledTimes(1);
  });

  it('flushes runAfterOverlayHistoryClean via fallback timer if popstate does not fire', () => {
    vi.useFakeTimers();
    const token = createOverlayToken();
    registerOverlay({ token, onDismiss: vi.fn() });

    const callback = vi.fn();
    vi.spyOn(window.history, 'back').mockImplementation(() => {});

    runAfterOverlayHistoryClean(callback);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(200);
    expect(callback).not.toHaveBeenCalled();

    vi.advanceTimersByTime(350);
    expect(callback).toHaveBeenCalledTimes(1);
  });

  it('pops all stacked sentinels before running runAfterOverlayHistoryClean', async () => {
    const firstToken = createOverlayToken();
    const secondToken = createOverlayToken();
    registerOverlay({ token: firstToken, onDismiss: vi.fn() });
    registerOverlay({ token: secondToken, onDismiss: vi.fn() });

    const callback = vi.fn();
    const goSpy = vi.spyOn(window.history, 'go').mockImplementation(() => {
      window.history.replaceState({ existing: 'root' }, '', '/recipes');
    });

    runAfterOverlayHistoryClean(callback);
    expect(goSpy).toHaveBeenCalledWith(-2);
    expect(callback).not.toHaveBeenCalled();

    unregisterOverlay(secondToken);
    unregisterOverlay(firstToken);
    await flushMicrotasks();

    dispatchPopState();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(callback).toHaveBeenCalledTimes(1);
  });
});
