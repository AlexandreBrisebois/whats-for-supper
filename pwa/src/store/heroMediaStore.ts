import { create } from 'zustand';
import { getImageUrl } from '@/lib/imageUtils';

export interface HeroUpdatedPayload {
  recipeId?: string | null;
  etag?: string | null;
  updatedAt?: string | null;
}

interface HeroMediaState {
  revisions: Record<string, string>;
  queuedRefreshes: Record<string, true>;
  markRefreshQueued: (recipeId: string) => void;
  applyHeroUpdated: (payload: HeroUpdatedPayload) => void;
  reset: () => void;
}

let fallbackRevisionSeq = 0;

function normalizeRecipeKey(recipeId: string | null | undefined): string | null {
  const trimmed = recipeId?.trim();
  return trimmed ? trimmed.toLowerCase() : null;
}

function normalizeEtag(etag: string | null | undefined): string | null {
  const trimmed = etag?.trim();
  if (!trimmed) return null;
  const unquoted = trimmed.replace(/^W\//i, '').replace(/^"+|"+$/g, '');
  return unquoted || null;
}

function nextRevisionToken(
  previous: string | undefined,
  etag: string | null | undefined,
  updatedAt: string | null | undefined
): string {
  const candidate = normalizeEtag(etag) ?? (updatedAt?.trim() || null);
  if (candidate && candidate !== previous) {
    return candidate;
  }
  fallbackRevisionSeq += 1;
  return candidate ? `${candidate}-${fallbackRevisionSeq}` : String(fallbackRevisionSeq);
}

export const useHeroMediaStore = create<HeroMediaState>((set) => ({
  revisions: {},
  queuedRefreshes: {},
  markRefreshQueued: (recipeId) => {
    const key = normalizeRecipeKey(recipeId);
    if (!key) return;
    set((state) => {
      if (state.queuedRefreshes[key]) return state;
      return {
        queuedRefreshes: {
          ...state.queuedRefreshes,
          [key]: true,
        },
      };
    });
  },
  applyHeroUpdated: (payload) => {
    const key = normalizeRecipeKey(payload.recipeId);
    if (!key) return;
    set((state) => {
      const nextRev = nextRevisionToken(state.revisions[key], payload.etag, payload.updatedAt);
      const { [key]: _removed, ...restQueued } = state.queuedRefreshes;
      return {
        revisions: {
          ...state.revisions,
          [key]: nextRev,
        },
        queuedRefreshes: restQueued,
      };
    });
  },
  reset: () => set({ revisions: {}, queuedRefreshes: {} }),
}));

export function getVersionedHeroUrl(
  path: string | null | undefined,
  revision: string | undefined
): string {
  const resolved = getImageUrl(path);
  if (!resolved || !revision) return resolved;

  const baseOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://local';
  const url = new URL(resolved, baseOrigin);
  const apiOrigin = process.env.NEXT_PUBLIC_API_BASE_URL
    ? new URL(process.env.NEXT_PUBLIC_API_BASE_URL, baseOrigin).origin
    : baseOrigin;

  if (url.origin !== apiOrigin || !/^\/api\/recipes\/[^/]+\/hero$/.test(url.pathname)) {
    return resolved;
  }

  url.searchParams.set('v', revision);
  return resolved.startsWith('http') ? url.href : url.pathname + url.search;
}
