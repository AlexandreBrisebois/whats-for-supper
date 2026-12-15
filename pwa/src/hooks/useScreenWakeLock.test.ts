import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useScreenWakeLock } from './useScreenWakeLock';

interface MockSentinel {
  released: boolean;
  release: ReturnType<typeof vi.fn<() => Promise<void>>>;
}

function createSentinel(released = false): MockSentinel {
  return {
    released,
    release: vi.fn<() => Promise<void>>().mockResolvedValue(undefined),
  };
}

function setVisibilityState(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    value: state,
  });
}

describe('useScreenWakeLock', () => {
  const originalWakeLockDescriptor = Object.getOwnPropertyDescriptor(navigator, 'wakeLock');
  const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState');

  beforeEach(() => {
    setVisibilityState('visible');
  });

  afterEach(() => {
    if (originalWakeLockDescriptor) {
      Object.defineProperty(navigator, 'wakeLock', originalWakeLockDescriptor);
    } else {
      Reflect.deleteProperty(navigator, 'wakeLock');
    }

    if (originalVisibilityDescriptor) {
      Object.defineProperty(document, 'visibilityState', originalVisibilityDescriptor);
    } else {
      Reflect.deleteProperty(document, 'visibilityState');
    }

    vi.restoreAllMocks();
  });

  it('acquires a screen wake lock on mount when enabled by default', async () => {
    const sentinel = createSentinel();
    const request = vi.fn().mockResolvedValue(sentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    renderHook(() => useScreenWakeLock());

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith('screen');
  });

  it('does not acquire a wake lock when enabled is false', async () => {
    const request = vi.fn().mockResolvedValue(createSentinel());
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    renderHook(() => useScreenWakeLock(false));

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).not.toHaveBeenCalled();
  });

  it('releases when enabled changes from true to false and acquires when false to true', async () => {
    const firstSentinel = createSentinel();
    const secondSentinel = createSentinel();
    const request = vi
      .fn()
      .mockResolvedValueOnce(firstSentinel)
      .mockResolvedValueOnce(secondSentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const { rerender } = renderHook(({ enabled }) => useScreenWakeLock(enabled), {
      initialProps: { enabled: true },
    });

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(firstSentinel.release).not.toHaveBeenCalled();

    rerender({ enabled: false });

    expect(firstSentinel.release).toHaveBeenCalledTimes(1);

    rerender({ enabled: true });

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).toHaveBeenCalledTimes(2);
  });

  it('re-acquires on visibilitychange to visible only when sentinel is released and document is visible', async () => {
    const firstSentinel = createSentinel(false);
    const secondSentinel = createSentinel(false);
    const request = vi
      .fn()
      .mockResolvedValueOnce(firstSentinel)
      .mockResolvedValueOnce(secondSentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    renderHook(() => useScreenWakeLock(true));

    await act(async () => {
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);

    firstSentinel.released = true;
    setVisibilityState('hidden');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(1);

    setVisibilityState('visible');
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
    });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('skips initial acquire when document is hidden', async () => {
    setVisibilityState('hidden');
    const request = vi.fn().mockResolvedValue(createSentinel());
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    renderHook(() => useScreenWakeLock(true));

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).not.toHaveBeenCalled();
  });

  it('releases the sentinel on unmount', async () => {
    const sentinel = createSentinel();
    const request = vi.fn().mockResolvedValue(sentinel);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const { unmount } = renderHook(() => useScreenWakeLock(true));

    await act(async () => {
      await Promise.resolve();
    });

    unmount();

    expect(sentinel.release).toHaveBeenCalledTimes(1);
  });

  it('releases the sentinel if unmounted before request resolves', async () => {
    let resolveRequest!: (sentinel: MockSentinel) => void;
    const pending = new Promise<MockSentinel>((resolve) => {
      resolveRequest = resolve;
    });
    const request = vi.fn().mockReturnValue(pending);
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const { unmount } = renderHook(() => useScreenWakeLock(true));
    unmount();

    const lateSentinel = createSentinel();
    await act(async () => {
      resolveRequest(lateSentinel);
      await Promise.resolve();
    });

    expect(lateSentinel.release).toHaveBeenCalledTimes(1);
  });

  it('degrades silently when navigator.wakeLock is absent or request rejects', async () => {
    Reflect.deleteProperty(navigator, 'wakeLock');
    expect(() => renderHook(() => useScreenWakeLock(true))).not.toThrow();

    const request = vi.fn().mockRejectedValue(new Error('NotAllowedError'));
    Object.defineProperty(navigator, 'wakeLock', {
      configurable: true,
      value: { request },
    });

    const { unmount } = renderHook(() => useScreenWakeLock(true));

    await act(async () => {
      await Promise.resolve();
    });

    expect(request).toHaveBeenCalledTimes(1);
    expect(() => unmount()).not.toThrow();
  });
});
