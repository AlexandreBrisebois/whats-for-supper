import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSharedPhotoClaim } from './useSharedPhotoClaim';

const mockClaimSharedPhotos = vi.fn();
const mockDiscardSharedPhotos = vi.fn();

vi.mock('@/lib/pdfShare', () => ({
  claimSharedPhotos: (token: string) => mockClaimSharedPhotos(token),
  discardSharedPhotos: (token: string) => mockDiscardSharedPhotos(token),
}));

describe('useSharedPhotoClaim', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('claims shared photos once, adds each image, and cleans the URL', async () => {
    const photo1 = new File(['a'], 'page1.jpg', { type: 'image/jpeg' });
    const photo2 = new File(['b'], 'page2.jpg', { type: 'image/jpeg' });
    mockClaimSharedPhotos.mockResolvedValue({ token: 'tok-1', files: [photo1, photo2] });
    const addImage = vi.fn();
    const onCleanUrl = vi.fn();

    const { result, rerender } = renderHook(
      ({ token }) =>
        useSharedPhotoClaim({
          photoShareToken: token,
          photoShareErrorParam: null,
          preparedOnly: false,
          locale: 'en',
          addImage,
          onCleanUrl,
        }),
      { initialProps: { token: 'tok-1' as string | null } }
    );

    await waitFor(() => expect(addImage).toHaveBeenCalledTimes(2));
    expect(addImage).toHaveBeenNthCalledWith(1, photo1);
    expect(addImage).toHaveBeenNthCalledWith(2, photo2);
    expect(onCleanUrl).toHaveBeenCalledTimes(1);
    expect(result.current.photoShareError).toBeNull();

    rerender({ token: 'tok-1' });
    expect(mockClaimSharedPhotos).toHaveBeenCalledTimes(1);
  });

  it('discards shared photos without adding images in preparedOnly (Demo) mode', async () => {
    const addImage = vi.fn();
    const onCleanUrl = vi.fn();

    renderHook(() =>
      useSharedPhotoClaim({
        photoShareToken: 'tok-demo',
        photoShareErrorParam: null,
        preparedOnly: true,
        locale: 'en',
        addImage,
        onCleanUrl,
      })
    );

    expect(mockDiscardSharedPhotos).toHaveBeenCalledWith('tok-demo');
    expect(mockClaimSharedPhotos).not.toHaveBeenCalled();
    expect(addImage).not.toHaveBeenCalled();
    expect(onCleanUrl).toHaveBeenCalledTimes(1);
  });

  it('surfaces a recovery message when claiming fails or photoShareError is present', async () => {
    mockClaimSharedPhotos.mockResolvedValue(null);
    const addImage = vi.fn();
    const onCleanUrl = vi.fn();

    const { result } = renderHook(() =>
      useSharedPhotoClaim({
        photoShareToken: 'expired',
        photoShareErrorParam: null,
        preparedOnly: false,
        locale: 'en',
        addImage,
        onCleanUrl,
      })
    );

    await waitFor(() =>
      expect(result.current.photoShareError).toBe(
        'Couldn’t load the shared photo. Choose or share it again.'
      )
    );
    expect(onCleanUrl).toHaveBeenCalledTimes(1);
  });
});
