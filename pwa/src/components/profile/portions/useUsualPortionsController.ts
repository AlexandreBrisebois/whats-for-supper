'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { readSupperServings, saveSupperServings } from '@/lib/api/supper-servings';
import type { SupperServings } from '@/lib/api/generated/models';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';

export type PortionsDraft = { source: 'explicit' | 'family'; text: string };
type Attempt = { source: PortionsDraft['source']; count: number | null | undefined };
export type PortionsMessage = 'changed' | 'save-failed' | 'load-error';

const AUTO_SAVE_DEBOUNCE_MS = 450;

export const validCount = (text: string) =>
  /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= 2147483647;

const positive = (count: unknown): count is number =>
  typeof count === 'number' && Number.isInteger(count) && count >= 1 && count <= 2147483647;

function validSnapshot(saved: SupperServings) {
  return Boolean(
    saved.version &&
    saved.referenceWeekStartDate &&
    saved.weekStartDate &&
    ((saved.defaultServingsSource === 'explicit' && positive(saved.defaultServings)) ||
      (saved.defaultServingsSource === 'family' &&
        // Kiota represents a wire-null number as undefined.
        (saved.defaultServings == null || positive(saved.defaultServings))))
  );
}

function sameChoice(saved: SupperServings, draft: PortionsDraft) {
  return (
    saved.defaultServingsSource === draft.source &&
    (draft.source === 'family' ||
      (validCount(draft.text) && saved.defaultServings === Number(draft.text)))
  );
}

function confirmedIntent(saved: SupperServings, attempt: Attempt) {
  return (
    saved.defaultServingsSource === attempt.source &&
    (attempt.source === 'family' ||
      (attempt.count !== undefined && (saved.defaultServings ?? null) === attempt.count))
  );
}

export function useUsualPortionsController() {
  const members = useFamilyStore((state) => state.familyMembers);
  const rosterError = useFamilyStore((state) => state.error);
  const loadFamily = useFamilyStore((state) => state.loadFamilyMembers);
  const reference = useWeekStore((state) => state.calendar?.referenceWeekStartDate);
  const projectionSequence = useWeekStore((state) => state.ingredientProjectionUpdate?.sequence);
  // Identity changes matter; roster length and selected identity never supply the count.
  const memberKey = members
    .map((member) => member.id)
    .sort()
    .join('|');
  const [saved, setSaved] = useState<SupperServings | null>(null);
  const [draft, setDraft] = useState<PortionsDraft | null>(null);
  const [reading, setReading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [attempt, setAttempt] = useState<Attempt | null>(null);
  const [reviewedAttempt, setReviewedAttempt] = useState(false);
  const [message, setMessage] = useState<PortionsMessage | null>(null);
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  const savingNow = useRef(false);
  const queuedRead = useRef(false);
  const pendingDraft = useRef<PortionsDraft | null>(null);
  const debounceTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const automaticLabelRef = useRef<HTMLLabelElement | null>(null);
  const current = useRef({ saved, draft, attempt, reviewedAttempt, reading, reviewRequired });

  useLayoutEffect(() => {
    current.current = { saved, draft, attempt, reviewedAttempt, reading, reviewRequired };
  }, [saved, draft, attempt, reviewedAttempt, reading, reviewRequired]);

  const clearDebounce = useCallback(() => {
    if (debounceTimer.current !== null) {
      clearTimeout(debounceTimer.current);
      debounceTimer.current = null;
    }
  }, []);

  const read = useCallback(
    async (review = false) => {
      if (savingNow.current) {
        queuedRead.current = true;
        return;
      }
      const token = ++request.current;
      current.current = { ...current.current, reading: true };
      setReading(true);
      try {
        const before = current.current;
        const result = await readSupperServings(
          review ? (before.saved?.weekOffset ?? 0) : 0,
          review && before.saved
            ? String(before.saved.referenceWeekStartDate)
            : (reference ?? undefined)
        );
        if (token !== request.current) return;
        if (!validSnapshot(result)) throw new Error('Portions unavailable');
        const latest = current.current;
        const dirtyNow = Boolean(
          latest.draft &&
          latest.saved &&
          (!sameChoice(latest.saved, latest.draft) || latest.attempt || latest.reviewedAttempt)
        );
        // A changed baseline under a dirty draft is installed directly: the draft is
        // kept and the next save is guarded by the fresh version.
        const baselineChanged = dirtyNow && result.version !== latest.saved?.version;
        if (review || baselineChanged) {
          if (
            latest.attempt &&
            latest.draft &&
            sameChoice(result, latest.draft) &&
            confirmedIntent(result, latest.attempt)
          ) {
            current.current = {
              ...latest,
              saved: result,
              draft: null,
              attempt: null,
              reviewedAttempt: false,
              reviewRequired: false,
            };
            setSaved(result);
            setDraft(null);
            setAttempt(null);
            setReviewedAttempt(false);
            setReviewRequired(false);
            setMessage(null);
          } else {
            const updatedElsewhere = result.version !== latest.saved?.version;
            current.current = {
              ...latest,
              saved: result,
              reviewedAttempt: Boolean(latest.attempt),
              attempt: null,
              reviewRequired: false,
            };
            setSaved(result);
            setReviewedAttempt(Boolean(latest.attempt));
            setAttempt(null);
            setReviewRequired(false);
            setMessage(updatedElsewhere ? 'changed' : 'save-failed');
          }
        } else if (dirtyNow) {
          // Same baseline: keep the dirty draft exactly as it is.
        } else {
          current.current = {
            ...latest,
            saved: result,
            draft: !latest.attempt ? null : latest.draft,
          };
          setSaved(result);
          if (!latest.attempt) setDraft(null);
          setMessage((previous) => (previous === 'load-error' ? null : previous));
        }
      } catch {
        if (token === request.current) setMessage('load-error');
      } finally {
        if (token === request.current) {
          current.current = { ...current.current, reading: false };
          setReading(false);
        }
      }
    },
    [reference]
  );

  useEffect(() => {
    void read();
  }, [read, memberKey, projectionSequence, refresh]);

  // Only an unmount retires a pending write. A new calendar reference queues a
  // fresh read while the captured write is allowed to settle normally.
  useEffect(
    () => () => {
      clearDebounce();
      request.current++;
    },
    [clearDebounce]
  );

  useEffect(() => {
    const resume = () => {
      if (document.visibilityState !== 'hidden') void read();
    };
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [read]);

  const source = draft?.source ?? saved?.defaultServingsSource;
  const text = draft?.text ?? (saved?.defaultServings == null ? '' : String(saved.defaultServings));
  const automaticCount =
    saved?.defaultServingsSource === 'family' ? (saved.defaultServings ?? null) : null;

  const commit = useCallback(
    async (targetDraft: PortionsDraft) => {
      const state = current.current;
      const activeSaved = state.saved;
      if (
        !activeSaved ||
        state.reading ||
        state.reviewRequired ||
        (targetDraft.source === 'explicit' && !validCount(targetDraft.text))
      ) {
        return;
      }
      if (savingNow.current) {
        pendingDraft.current = targetDraft;
        return;
      }
      const isDirty = !sameChoice(activeSaved, targetDraft) || state.reviewedAttempt;
      if (!isDirty) return;

      const intent: Attempt = {
        source: targetDraft.source,
        count:
          targetDraft.source === 'explicit'
            ? Number(targetDraft.text)
            : activeSaved.defaultServingsSource === 'family'
              ? (activeSaved.defaultServings ?? null)
              : undefined,
      };
      const token = ++request.current;
      savingNow.current = true;
      current.current = { ...current.current, attempt: intent };
      setSaving(true);
      setAttempt(intent);
      setMessage(null);
      let needsAutoReview = false;
      try {
        const result = await saveSupperServings({
          referenceWeekStartDate: activeSaved.referenceWeekStartDate,
          weekOffset: activeSaved.weekOffset ?? 0,
          expectedVersion: activeSaved.version,
          defaultServings: targetDraft.source === 'family' ? null : Number(targetDraft.text),
          days: [],
        });
        if (token !== request.current) return;
        if (
          !validSnapshot(result) ||
          result.defaultServingsSource !== intent.source ||
          (intent.source === 'explicit' && result.defaultServings !== intent.count)
        ) {
          throw new Error('Portions acknowledgement unavailable');
        }
        const queued = pendingDraft.current;
        const clearDraft = !queued || sameChoice(result, queued);
        current.current = {
          ...current.current,
          saved: result,
          draft: clearDraft ? null : current.current.draft,
          attempt: null,
          reviewedAttempt: false,
          reviewRequired: false,
        };
        setSaved(result);
        if (clearDraft) {
          setDraft(null);
        }
        setAttempt(null);
        setReviewedAttempt(false);
        setReviewRequired(false);
        setMessage(null);
        // Preserve ordinary quiet freshness; the existing schedule/SSE owners reconcile it.
        if (useWeekStore.getState().schedule[0]?.date === String(result.weekStartDate)) {
          useWeekStore.setState({ groceryRefresh: result.groceryRefresh });
        }
      } catch {
        if (token === request.current) {
          needsAutoReview = true;
          pendingDraft.current = null;
          current.current = { ...current.current, reviewRequired: true };
          setReviewRequired(true);
          setMessage('save-failed');
        }
      } finally {
        savingNow.current = false;
        if (token === request.current) setSaving(false);
        if (needsAutoReview && token === request.current) {
          // Read current saved portions immediately; no manual Review gate.
          queuedRead.current = false;
          void read(true);
        } else if (pendingDraft.current && token === request.current) {
          const next = pendingDraft.current;
          pendingDraft.current = null;
          void commit(next);
        } else if (queuedRead.current && token === request.current) {
          queuedRead.current = false;
          setRefresh((value) => value + 1);
        }
      }
    },
    [read]
  );

  const scheduleExplicitSave = (nextDraft: PortionsDraft) => {
    clearDebounce();
    if (!validCount(nextDraft.text)) return;
    debounceTimer.current = setTimeout(() => {
      debounceTimer.current = null;
      void commit(nextDraft);
    }, AUTO_SAVE_DEBOUNCE_MS);
  };

  const handleToggleAutomatic = (checked: boolean) => {
    clearDebounce();
    if (checked) {
      const nextDraft: PortionsDraft = { source: 'family', text };
      setDraft(nextDraft);
      setMessage((previous) => (reviewRequired ? previous : null));
      current.current = { ...current.current, draft: nextDraft };
      void commit(nextDraft);
      return;
    }

    const fallbackText = validCount(text)
      ? text
      : saved?.defaultServings != null
        ? String(saved.defaultServings)
        : '';
    const nextDraft: PortionsDraft = { source: 'explicit', text: fallbackText };
    setDraft(nextDraft);
    setMessage((previous) => (reviewRequired ? previous : null));
    current.current = { ...current.current, draft: nextDraft };
    scheduleExplicitSave(nextDraft);
  };

  const handleCountChange = (nextText: string) => {
    const nextDraft: PortionsDraft = { source: 'explicit', text: nextText };
    setDraft(nextDraft);
    setMessage((previous) => (reviewRequired ? previous : null));
    current.current = { ...current.current, draft: nextDraft };
    scheduleExplicitSave(nextDraft);
  };

  const flushExplicitSave = () => {
    clearDebounce();
    const latestDraft = current.current.draft;
    if (latestDraft && latestDraft.source === 'explicit' && validCount(latestDraft.text)) {
      void commit(latestDraft);
    }
  };

  const handleBlur = (relatedTarget: EventTarget | null) => {
    const related = relatedTarget as Node | null;
    if (related && automaticLabelRef.current?.contains(related)) {
      clearDebounce();
      return;
    }
    flushExplicitSave();
  };

  return {
    saved,
    reading,
    saving,
    reviewRequired,
    message,
    source,
    text,
    automaticCount,
    rosterError,
    loadFamily,
    automaticLabelRef,
    handleToggleAutomatic,
    handleCountChange,
    flushExplicitSave,
    handleBlur,
    retryRead: () => void read(reviewRequired),
    retrySave: () => {
      const latestDraft = current.current.draft;
      if (latestDraft) void commit(latestDraft);
    },
  };
}
