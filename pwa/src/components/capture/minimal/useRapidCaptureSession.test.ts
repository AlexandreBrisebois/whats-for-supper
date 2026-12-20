import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useRapidCaptureSession } from './useRapidCaptureSession';

const mockReadCapturePace = vi.fn();

vi.mock('@/lib/api/settings', () => ({
  readCapturePace: () => mockReadCapturePace(),
}));

describe('useRapidCaptureSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockReadCapturePace.mockResolvedValue('economy');
  });

  it('starts with economy pace and Need this tonight? unchecked before readCapturePace settles', () => {
    mockReadCapturePace.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useRapidCaptureSession());

    expect(result.current.processingPace).toBe('economy');
    expect(result.current.isPrepareNow).toBe(false);
  });

  it('checks Need this tonight? when household default resolves to fast', async () => {
    mockReadCapturePace.mockResolvedValue('fast');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(result.current.isPrepareNow).toBe(true));
    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isPrepareNow).toBe(true);
  });

  it('stays unchecked when household default is economy', async () => {
    mockReadCapturePace.mockResolvedValue('economy');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));
    expect(result.current.processingPace).toBe('economy');
    expect(result.current.isPrepareNow).toBe(false);
  });

  it('silently falls back to economy when readCapturePace rejects (e.g. 404)', async () => {
    mockReadCapturePace.mockRejectedValue(new Error('404 Not Found'));
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));
    expect(result.current.processingPace).toBe('economy');
    expect(result.current.isPrepareNow).toBe(false);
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
      result.current.setPrepareNow(true);
    });
    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isPrepareNow).toBe(true);

    await act(async () => {
      resolvePace('economy');
      await Promise.resolve();
    });

    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isPrepareNow).toBe(true);
  });

  it('allows checking Need this tonight? when default is economy to override to fast', async () => {
    mockReadCapturePace.mockResolvedValue('economy');
    const { result } = renderHook(() => useRapidCaptureSession());

    await waitFor(() => expect(mockReadCapturePace).toHaveBeenCalledTimes(1));

    act(() => {
      result.current.setPrepareNow(true);
    });

    expect(result.current.processingPace).toBe('fast');
    expect(result.current.isPrepareNow).toBe(true);
  });
});
