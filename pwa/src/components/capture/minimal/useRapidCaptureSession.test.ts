import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRapidCaptureSession } from './useRapidCaptureSession';

const mockReadCapturePace = vi.fn();
const mockFlushCaptureBatch = vi.fn();

vi.mock('@/lib/api/settings', () => ({
  readCapturePace: () => mockReadCapturePace(),
}));

vi.mock('@/lib/api/captures', () => ({
  flushCaptureBatch: () => mockFlushCaptureBatch(),
}));

describe('useRapidCaptureSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadCapturePace.mockResolvedValue('economy');
    mockFlushCaptureBatch.mockResolvedValue({ flushedBuckets: 1, flushedItems: 1 });
  });

  it('starts with economy pace, checked No rush, and 0 saved before readCapturePace settles', () => {
    mockReadCapturePace.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRapidCaptureSession());

    expect(result.current.processingPace).toBe('economy');
    expect(result.current.isNoRush).toBe(true);
    expect(result.current.showPrepareNowHint).toBe(true);
    expect(result.current.savedCount).toBe(0);
  });

  it('stays unchecked when household default resolves to fast', async () => {
    mockReadCapturePace.mockResolvedValue('fast');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(result.current.isNoRush).toBe(false));
    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isNoRush).toBe(false);
    expect(result.current.showPrepareNowHint).toBe(false);
  });

  it('preselects No rush and shows prepare-now hint when household default is economy', async () => {
    mockReadCapturePace.mockResolvedValue('economy');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(result.current.isNoRush).toBe(true));
    expect(result.current.processingPace).toBe('economy');
    expect(result.current.showPrepareNowHint).toBe(true);
  });

  it('silently falls back to economy when readCapturePace rejects (e.g. 404)', async () => {
    mockReadCapturePace.mockRejectedValue(new Error('404 Not Found'));
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));
    expect(result.current.processingPace).toBe('economy');
    expect(result.current.isNoRush).toBe(true);
    expect(result.current.showPrepareNowHint).toBe(true);
  });

  it('preserves user toggle made before readCapturePace settles', async () => {
    let resolvePace!: (pace: 'fast' | 'economy') => void;
    mockReadCapturePace.mockReturnValue(
      new Promise<'fast' | 'economy'>((resolve) => {
        resolvePace = resolve;
      })
    );
    const { result } = renderHook(() => useRapidCaptureSession());

    act(() => {
      result.current.setNoRush(false);
    });
    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isNoRush).toBe(false);

    await act(async () => {
      resolvePace('economy');
      await Promise.resolve();
    });

    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isNoRush).toBe(false);
  });

  it('allows unchecking No rush when default is economy and hides the prepare-now hint', async () => {
    mockReadCapturePace.mockResolvedValue('economy');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(result.current.isNoRush).toBe(true));

    act(() => {
      result.current.setNoRush(false);
    });

    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isNoRush).toBe(false);
    expect(result.current.showPrepareNowHint).toBe(false);
  });

  it('increments savedCount only when incrementCounter is true and flushes once on exit after economy saves', async () => {
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.recordSaved('fast', true);
    });
    expect(result.current.savedCount).toBe(1);

    act(() => {
      result.current.flushIfNeeded();
    });
    expect(mockFlushCaptureBatch).not.toHaveBeenCalled();

    act(() => {
      result.current.recordSaved('economy', true);
      result.current.recordSaved('economy', false);
    });
    expect(result.current.savedCount).toBe(2);

    act(() => {
      result.current.flushIfNeeded();
      result.current.flushIfNeeded();
    });
    expect(mockFlushCaptureBatch).toHaveBeenCalledTimes(1);
  });

  it('swallows flushCaptureBatch errors silently', async () => {
    mockFlushCaptureBatch.mockRejectedValue(new Error('Network offline'));
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.recordSaved('economy', true);
    });

    expect(() => {
      act(() => {
        result.current.flushIfNeeded();
      });
    }).not.toThrow();
    expect(mockFlushCaptureBatch).toHaveBeenCalledTimes(1);
  });
});
