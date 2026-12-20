export interface SharedPdf {
  token: string;
  file: File;
}
export interface SharedPhotos {
  token: string;
  files: File[];
}
export interface PdfShareBridge {
  cleanup?: () => Promise<void>;
  claim: (token: string) => Promise<SharedPdf | null>;
  discard: (token: string) => Promise<void>;
  claimPhotos?: (token: string) => Promise<SharedPhotos | null>;
  discardPhotos?: (token: string) => Promise<void>;
}
declare global {
  interface Window {
    WfsPdfShare?: PdfShareBridge;
  }
}

export async function claimSharedPdf(token: string): Promise<SharedPdf | null> {
  if (!window.WfsPdfShare) throw new Error('PDF sharing is unavailable.');
  return window.WfsPdfShare.claim(token);
}
export async function discardSharedPdf(token: string): Promise<void> {
  try {
    await window.WfsPdfShare?.discard(token);
  } catch {}
}
export async function claimSharedPhotos(token: string): Promise<SharedPhotos | null> {
  if (!window.WfsPdfShare?.claimPhotos) throw new Error('Photo sharing is unavailable.');
  return window.WfsPdfShare.claimPhotos(token);
}
export async function discardSharedPhotos(token: string): Promise<void> {
  try {
    await window.WfsPdfShare?.discardPhotos?.(token);
  } catch {}
}
