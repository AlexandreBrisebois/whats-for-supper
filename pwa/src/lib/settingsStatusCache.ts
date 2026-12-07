/**
 * Lightweight stale-while-revalidate in-memory cache for Settings section reads.
 * Allows repeat visits to Settings to render immediately with the last known
 * state while refreshing silently in the background.
 */

const DEFAULT_TTL_MS = 60_000;

interface CacheEntry<T> {
  value: T;
  updatedAt: number;
}

const entries = new Map<string, CacheEntry<unknown>>();
let forceEnabledForTests = false;

function isCacheEnabled(): boolean {
  if (forceEnabledForTests) return true;
  return process.env.VITEST !== 'true';
}

export function setSettingsStatusCacheEnabledForTests(enabled: boolean): void {
  forceEnabledForTests = enabled;
}

export function readSettingsStatusCache<T>(key: string, ttlMs: number = DEFAULT_TTL_MS): T | null {
  if (!isCacheEnabled()) return null;
  const entry = entries.get(key);
  if (!entry) return null;
  if (Date.now() - entry.updatedAt > ttlMs) {
    entries.delete(key);
    return null;
  }
  return entry.value as T;
}

export function writeSettingsStatusCache<T>(key: string, value: T): void {
  if (!isCacheEnabled()) return;
  entries.set(key, { value, updatedAt: Date.now() });
}

export function clearSettingsStatusCache(key?: string): void {
  if (key !== undefined) {
    entries.delete(key);
    return;
  }
  entries.clear();
}
