'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_QUICK_VOTES_SETTINGS,
  DEFAULT_QUICK_VOTES_TARGET_LIKES,
  type QuickVotesSettings,
  readQuickVotesSettings,
  saveQuickVotesSettings,
} from '@/lib/api/quick-votes';
import { readSettingsStatusCache, writeSettingsStatusCache } from '@/lib/settingsStatusCache';

const QUICK_VOTES_CACHE_KEY = 'quick-votes-settings';
const AUTO_SAVE_DEBOUNCE_MS = 450;

function parseTargetText(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const parsed = Number(trimmed);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export function useQuickVotesSettings() {
  const [initialCache] = useState(() =>
    readSettingsStatusCache<QuickVotesSettings>(QUICK_VOTES_CACHE_KEY)
  );
  const [saved, setSaved] = useState<QuickVotesSettings>(
    initialCache ?? DEFAULT_QUICK_VOTES_SETTINGS
  );
  const [enabled, setEnabled] = useState(initialCache?.enabled ?? false);
  const [targetText, setTargetText] = useState(
    String(initialCache?.targetLikes ?? DEFAULT_QUICK_VOTES_TARGET_LIKES)
  );
  const [reading, setReading] = useState(!initialCache);
  const [saving, setSaving] = useState(false);
  const [errorMode, setErrorMode] = useState<'load' | 'save' | null>(null);
  const [failedSettings, setFailedSettings] = useState<QuickVotesSettings | null>(null);

  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const latestTargetTextRef = useRef(targetText);
  const savedRef = useRef(saved);
  const inFlightTargetRef = useRef<number | null>(null);

  const switchRef = useRef<HTMLButtonElement | null>(null);
  const decreaseRef = useRef<HTMLButtonElement | null>(null);
  const increaseRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    latestTargetTextRef.current = targetText;
  }, [targetText]);

  useEffect(() => {
    savedRef.current = saved;
  }, [saved]);

  const clearDebounce = useCallback(() => {
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }, []);

  const applyReadResult = useCallback((seq: number, result: QuickVotesSettings) => {
    if (!mountedRef.current || seq !== requestSeqRef.current) return;
    writeSettingsStatusCache(QUICK_VOTES_CACHE_KEY, result);
    savedRef.current = result;
    setSaved(result);
    setEnabled(result.enabled);
    const nextText = String(result.targetLikes);
    latestTargetTextRef.current = nextText;
    setTargetText(nextText);
    setErrorMode(null);
    setFailedSettings(null);
  }, []);

  const reloadSettings = useCallback(() => {
    const seq = ++requestSeqRef.current;
    setReading(true);
    setErrorMode(null);
    setFailedSettings(null);
    readQuickVotesSettings()
      .then((result) => applyReadResult(seq, result))
      .catch(() => {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setErrorMode('load');
      })
      .finally(() => {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setReading(false);
        }
      });
  }, [applyReadResult]);

  useEffect(() => {
    mountedRef.current = true;
    const seq = ++requestSeqRef.current;
    readQuickVotesSettings()
      .then((result) => applyReadResult(seq, result))
      .catch(() => {
        if (!mountedRef.current || seq !== requestSeqRef.current) return;
        setErrorMode('load');
      })
      .finally(() => {
        if (mountedRef.current && seq === requestSeqRef.current) {
          setReading(false);
        }
      });
    return () => {
      mountedRef.current = false;
      clearDebounce();
    };
  }, [applyReadResult, clearDebounce]);

  const parsedTarget = parseTargetText(targetText);
  const isTargetInvalid = enabled && parsedTarget === null;

  const commitSave = useCallback(async (next: QuickVotesSettings) => {
    const seq = ++requestSeqRef.current;
    inFlightTargetRef.current = next.targetLikes;
    setSaving(true);
    setErrorMode(null);
    setFailedSettings(null);
    try {
      const persisted = await saveQuickVotesSettings(next);
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      writeSettingsStatusCache(QUICK_VOTES_CACHE_KEY, persisted);
      savedRef.current = persisted;
      setSaved(persisted);
      setEnabled(persisted.enabled);
      if (latestTargetTextRef.current === String(next.targetLikes)) {
        setTargetText(String(persisted.targetLikes));
      }
    } catch {
      if (!mountedRef.current || seq !== requestSeqRef.current) return;
      setErrorMode('save');
      setFailedSettings(next);
      setEnabled(savedRef.current.enabled);
    } finally {
      if (mountedRef.current && seq === requestSeqRef.current) {
        inFlightTargetRef.current = null;
        setSaving(false);
      }
    }
  }, []);

  const shouldSaveTarget = (valid: number) =>
    valid !== savedRef.current.targetLikes ||
    !savedRef.current.enabled ||
    (inFlightTargetRef.current !== null && valid !== inFlightTargetRef.current);

  const handleToggleSwitch = () => {
    if (reading || saving) return;
    clearDebounce();
    const nextEnabled = !enabled;
    const resolvedTarget =
      parsedTarget ?? savedRef.current.targetLikes ?? DEFAULT_QUICK_VOTES_TARGET_LIKES;
    setEnabled(nextEnabled);
    const nextText = String(resolvedTarget);
    latestTargetTextRef.current = nextText;
    setTargetText(nextText);
    void commitSave({ enabled: nextEnabled, targetLikes: resolvedTarget });
  };

  const handleStep = (delta: number) => {
    if (reading || saving) return;
    clearDebounce();
    const currentValue =
      parsedTarget ?? savedRef.current.targetLikes ?? DEFAULT_QUICK_VOTES_TARGET_LIKES;
    const nextValue = Math.max(1, currentValue + delta);
    if (nextValue === currentValue && delta < 0) return;
    const nextText = String(nextValue);
    latestTargetTextRef.current = nextText;
    setTargetText(nextText);
    void commitSave({ enabled: true, targetLikes: nextValue });
  };

  const scheduleTargetSave = (nextText: string) => {
    clearDebounce();
    const valid = parseTargetText(nextText);
    if (valid === null) return;
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      if (shouldSaveTarget(valid)) {
        void commitSave({ enabled: true, targetLikes: valid });
      }
    }, AUTO_SAVE_DEBOUNCE_MS);
  };

  const flushTargetSave = () => {
    clearDebounce();
    const valid = parseTargetText(targetText);
    if (valid === null) return;
    if (shouldSaveTarget(valid)) {
      void commitSave({ enabled: true, targetLikes: valid });
    }
  };

  const handleTargetChange = (nextText: string) => {
    latestTargetTextRef.current = nextText;
    setTargetText(nextText);
    scheduleTargetSave(nextText);
  };

  const handleTargetBlur = (relatedTarget: EventTarget | null) => {
    const related = relatedTarget as Node | null;
    if (
      related &&
      (switchRef.current?.contains(related) ||
        decreaseRef.current?.contains(related) ||
        increaseRef.current?.contains(related))
    ) {
      clearDebounce();
      return;
    }
    flushTargetSave();
  };

  const handleRetry = () => {
    if (errorMode === 'save' && failedSettings) {
      setEnabled(failedSettings.enabled);
      const nextText = String(failedSettings.targetLikes);
      latestTargetTextRef.current = nextText;
      setTargetText(nextText);
      void commitSave(failedSettings);
      return;
    }
    reloadSettings();
  };

  return {
    enabled,
    targetText,
    reading,
    saving,
    errorMode,
    parsedTarget,
    isTargetInvalid,
    switchRef,
    decreaseRef,
    increaseRef,
    handleToggleSwitch,
    handleStep,
    handleTargetChange,
    handleTargetBlur,
    flushTargetSave,
    handleRetry,
  };
}
