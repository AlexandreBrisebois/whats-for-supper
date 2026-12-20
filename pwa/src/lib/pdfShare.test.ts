import { afterEach, describe, it, expect, vi } from 'vitest';
import {
  claimSharedPdf,
  claimSharedPhotos,
  discardSharedPdf,
  discardSharedPhotos,
} from './pdfShare';

describe('PDF and photo share ownership', () => {
  const originalShare = window.WfsPdfShare;

  afterEach(() => {
    if (originalShare === undefined) {
      delete window.WfsPdfShare;
    } else {
      window.WfsPdfShare = originalShare;
    }
  });

  it('returns the claimed SharedPdf from window.WfsPdfShare', async () => {
    const shared = { token: 'current', file: new File(['x'], 'supper.pdf') };
    const claim = vi.fn().mockResolvedValue(shared);
    window.WfsPdfShare = { claim, discard: vi.fn().mockResolvedValue(undefined) };

    await expect(claimSharedPdf('current')).resolves.toBe(shared);
    expect(claim).toHaveBeenCalledWith('current');
  });

  it('throws when window.WfsPdfShare is unavailable', async () => {
    delete window.WfsPdfShare;

    await expect(claimSharedPdf('current')).rejects.toThrow('PDF sharing is unavailable.');
    await expect(claimSharedPhotos('current')).rejects.toThrow('Photo sharing is unavailable.');
  });

  it('claims and discards shared photos safely', async () => {
    const shared = {
      token: 'photo-1',
      files: [new File(['img'], 'page1.jpg', { type: 'image/jpeg' })],
    };
    const claimPhotos = vi.fn().mockResolvedValue(shared);
    const discardPhotos = vi.fn().mockRejectedValue(new Error('storage failed'));
    window.WfsPdfShare = {
      claim: vi.fn(),
      discard: vi.fn(),
      claimPhotos,
      discardPhotos,
    };

    await expect(claimSharedPhotos('photo-1')).resolves.toBe(shared);
    expect(claimPhotos).toHaveBeenCalledWith('photo-1');
    await expect(discardSharedPhotos('photo-1')).resolves.toBeUndefined();
    expect(discardPhotos).toHaveBeenCalledWith('photo-1');
  });

  it('swallows discard errors and handles missing WfsPdfShare', async () => {
    delete window.WfsPdfShare;
    await expect(discardSharedPdf('older')).resolves.toBeUndefined();
    await expect(discardSharedPhotos('older')).resolves.toBeUndefined();

    const discard = vi.fn().mockRejectedValue(new Error('storage failed'));
    window.WfsPdfShare = { claim: vi.fn(), discard };
    await expect(discardSharedPdf('older')).resolves.toBeUndefined();
    expect(discard).toHaveBeenCalledWith('older');
  });
});
