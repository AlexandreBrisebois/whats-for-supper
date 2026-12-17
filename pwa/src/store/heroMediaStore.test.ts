import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { demoSession } from '@/lib/api/demo-session';
import { getImageUrl } from '@/lib/imageUtils';
import { getVersionedHeroUrl, useHeroMediaStore } from './heroMediaStore';

describe('heroMediaStore and getVersionedHeroUrl', () => {
  let originalApiBaseUrl: string | undefined;
  let originalGeneration: string | null;

  beforeEach(() => {
    originalApiBaseUrl = process.env.NEXT_PUBLIC_API_BASE_URL;
    originalGeneration = demoSession.generation;
    delete process.env.NEXT_PUBLIC_API_BASE_URL;
    demoSession.generation = null;
    useHeroMediaStore.getState().reset();
  });

  afterEach(() => {
    if (originalApiBaseUrl !== undefined) {
      process.env.NEXT_PUBLIC_API_BASE_URL = originalApiBaseUrl;
    } else {
      delete process.env.NEXT_PUBLIC_API_BASE_URL;
    }
    demoSession.generation = originalGeneration;
    useHeroMediaStore.getState().reset();
  });

  it('tracks queued refreshes and updates revision for the matching recipe only', () => {
    const store = useHeroMediaStore.getState();
    store.markRefreshQueued('Recipe-A');
    store.markRefreshQueued('Recipe-B');

    expect(useHeroMediaStore.getState().queuedRefreshes['recipe-a']).toBe(true);
    expect(useHeroMediaStore.getState().queuedRefreshes['recipe-b']).toBe(true);

    store.applyHeroUpdated({
      recipeId: 'recipe-a',
      etag: '"0a1b"',
      updatedAt: '2026-12-16T12:00:00Z',
    });

    const after = useHeroMediaStore.getState();
    expect(after.queuedRefreshes['recipe-a']).toBeUndefined();
    expect(after.revisions['recipe-a']).toBe('0a1b');
    expect(after.queuedRefreshes['recipe-b']).toBe(true);
    expect(after.revisions['recipe-b']).toBeUndefined();
  });

  it('falls back to updatedAt when etag is null and advances when repeated', () => {
    const store = useHeroMediaStore.getState();
    store.applyHeroUpdated({
      recipeId: 'recipe-a',
      etag: null,
      updatedAt: '2026-12-16T12:00:00Z',
    });
    const firstRev = useHeroMediaStore.getState().revisions['recipe-a'];
    expect(firstRev).toBe('2026-12-16T12:00:00Z');

    store.applyHeroUpdated({
      recipeId: 'recipe-a',
      etag: null,
      updatedAt: '2026-12-16T12:00:00Z',
    });
    const secondRev = useHeroMediaStore.getState().revisions['recipe-a'];
    expect(secondRev).toBeDefined();
    expect(secondRev).not.toBe(firstRev);
  });

  it('returns getImageUrl(path) unchanged when revision is absent', () => {
    expect(getVersionedHeroUrl('/api/recipes/123/hero', undefined)).toBe('/api/recipes/123/hero');
    demoSession.generation = 'gen-42';
    expect(getVersionedHeroUrl('/api/recipes/123/hero', undefined)).toBe(
      '/api/recipes/123/hero?demoGeneration=gen-42'
    );
  });

  it('appends revision without Demo Mode and combines with demoGeneration in Demo Mode', () => {
    expect(getVersionedHeroUrl('/api/recipes/123/hero', '0a1b')).toBe(
      '/api/recipes/123/hero?v=0a1b'
    );

    demoSession.generation = 'gen-42';
    const withDemo = getVersionedHeroUrl('/api/recipes/123/hero', '0a1b');
    const parsed = new URL(withDemo, 'http://localhost');
    expect(parsed.pathname).toBe('/api/recipes/123/hero');
    expect(parsed.searchParams.get('demoGeneration')).toBe('gen-42');
    expect(parsed.searchParams.get('v')).toBe('0a1b');
  });

  it('preserves NEXT_PUBLIC_API_BASE_URL origin, demoGeneration, and v', () => {
    process.env.NEXT_PUBLIC_API_BASE_URL = 'http://127.0.0.1:5001';
    demoSession.generation = 'gen-42';
    const url = getVersionedHeroUrl('/api/recipes/123/hero', '0a1b');
    const parsed = new URL(url);
    expect(parsed.origin).toBe('http://127.0.0.1:5001');
    expect(parsed.pathname).toBe('/api/recipes/123/hero');
    expect(parsed.searchParams.get('demoGeneration')).toBe('gen-42');
    expect(parsed.searchParams.get('v')).toBe('0a1b');
  });

  it('leaves external URLs untouched and is idempotent when passed to getImageUrl', () => {
    demoSession.generation = 'gen-42';
    expect(getVersionedHeroUrl('https://example.com/photo.jpg', '0a1b')).toBe(
      'https://example.com/photo.jpg'
    );
    expect(getVersionedHeroUrl('https://cdn.example.com/api/recipes/123/hero', '0a1b')).toBe(
      'https://cdn.example.com/api/recipes/123/hero'
    );

    const versioned = getVersionedHeroUrl('/api/recipes/123/hero', '0a1b');
    expect(getImageUrl(versioned)).toBe(versioned);
  });
});
