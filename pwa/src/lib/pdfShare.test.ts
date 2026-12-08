import { afterEach, describe, it, expect, vi } from 'vitest';
import { claimSharedPdf, discardSharedPdf } from './pdfShare';

describe('PDF share ownership', () => {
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
  });

  it('swallows discard errors and handles missing WfsPdfShare', async () => {
    delete window.WfsPdfShare;
    await expect(discardSharedPdf('older')).resolves.toBeUndefined();

    const discard = vi.fn().mockRejectedValue(new Error('storage failed'));
    window.WfsPdfShare = { claim: vi.fn(), discard };
    await expect(discardSharedPdf('older')).resolves.toBeUndefined();
    expect(discard).toHaveBeenCalledWith('older');
  });
});
