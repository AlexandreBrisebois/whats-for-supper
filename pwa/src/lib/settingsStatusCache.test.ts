import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearSettingsStatusCache,
  readSettingsStatusCache,
  setSettingsStatusCacheEnabledForTests,
  writeSettingsStatusCache,
} from './settingsStatusCache';

describe('settingsStatusCache', () => {
  beforeEach(() => {
    setSettingsStatusCacheEnabledForTests(true);
    clearSettingsStatusCache();
  });

  afterEach(() => {
    clearSettingsStatusCache();
    setSettingsStatusCacheEnabledForTests(false);
    vi.useRealTimers();
  });

  it('returns cached values within TTL and expires after TTL', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-07T12:00:00.000Z'));

    writeSettingsStatusCache('discovery-status', { inDiscoveryCount: 12, inCooldownCount: 3 });
    expect(readSettingsStatusCache('discovery-status')).toEqual({
      inDiscoveryCount: 12,
      inCooldownCount: 3,
    });

    vi.advanceTimersByTime(60_001);
    expect(readSettingsStatusCache('discovery-status')).toBeNull();
  });

  it('clears individual keys or all keys', () => {
    writeSettingsStatusCache('a', 1);
    writeSettingsStatusCache('b', 2);
    clearSettingsStatusCache('a');
    expect(readSettingsStatusCache('a')).toBeNull();
    expect(readSettingsStatusCache('b')).toBe(2);

    clearSettingsStatusCache();
    expect(readSettingsStatusCache('b')).toBeNull();
  });
});
