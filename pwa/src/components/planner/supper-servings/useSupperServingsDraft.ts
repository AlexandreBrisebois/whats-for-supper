'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { readSupperServings, saveSupperServings } from '@/lib/api/supper-servings';
import type { SupperServings } from '@/lib/api/generated/models';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { registerPortionsDeparture } from '@/lib/planner/portionsNavigation';
import { absoluteMonday, civilDate, weekOffsetFor } from '@/lib/deployment-calendar';

export const cardButton = 'max-w-full px-4 text-sm text-center leading-snug';
export const focusClearance =
  '[&_button]:scroll-my-[calc(12rem+env(safe-area-inset-bottom))] [&_input]:scroll-my-[calc(12rem+env(safe-area-inset-bottom))]';

export const toDateString = (value: unknown) => String(value ?? '');

export const validPortionCount = (value: string) =>
  /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 2147483647;

export function useSupperServingsDraft(
  weekOffset: number,
  reference: string | undefined,
  schedule: UILocalScheduleDay[],
  onFinish?: () => void,
  todayDate?: string | null
) {
  const [state, setState] = useState<SupperServings | null>(null);
  const calendarReference = useWeekStore((s) => s.calendar?.referenceWeekStartDate);
  const calendarToday = useWeekStore((s) => s.calendar?.today ?? null);
  const resolvedToday = todayDate !== undefined ? todayDate : calendarToday;
  const [initialWeek] = useState(() => ({
    monday: absoluteMonday(schedule[0]?.date),
    offset: weekOffset,
  }));
  const inferred =
    initialWeek.monday && Number.isInteger(initialWeek.offset)
      ? new Date(Date.parse(`${initialWeek.monday}T00:00:00Z`) - initialWeek.offset * 7 * 86400000)
      : null;
  const anchor = absoluteMonday(
    reference ??
      calendarReference ??
      (inferred && Number.isFinite(inferred.getTime()) ? inferred.toISOString().slice(0, 10) : null)
  );
  const target =
    anchor && Number.isInteger(weekOffset)
      ? new Date(Date.parse(`${anchor}T00:00:00Z`) + weekOffset * 7 * 86400000)
      : null;
  const key =
    target && Number.isFinite(target.getTime())
      ? (absoluteMonday(target.toISOString().slice(0, 10)) ?? '')
      : (absoluteMonday(schedule[0]?.date) ?? '');

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const editing = editingKey === key;
  const lifetime = useRef({ key });
  useEffect(() => {
    const token = { key };
    lifetime.current = token;
    return () => {
      if (lifetime.current === token) lifetime.current = { key: 'retired' };
    };
  }, [key]);

  const [draft, setDraft] = useState<Record<string, string | null>>({});
  const [legacyUsualReview, setLegacyUsualReview] = useState<string | undefined>();
  const [restored, setRestored] = useState(false);
  const [reviewRequired, setReviewRequired] = useState(false);
  const [reviewLoaded, setReviewLoaded] = useState(false);
  const [reviewReadError, setReviewReadError] = useState(false);
  const [uncertainSave, setUncertainSave] = useState(false);
  const [departure, setDeparture] = useState<(() => void) | null>(null);
  const historyOwner = useRef(false);
  const restoreOwner = useRef(0);
  const editingKeyRef = useRef<string | null>(null);
  const pendingRef = useRef(false);
  const reviewingRef = useRef(false);
  const stateRef = useRef<SupperServings | null>(null);
  const draftRef = useRef<Record<string, string | null>>({});
  const legacyUsualReviewRef = useRef<string | undefined>(undefined);
  const uncertainSaveRef = useRef(false);
  const departureRef = useRef<(() => void) | null>(null);
  const reviewRef = useRef<(pendingNext?: () => void) => Promise<void>>(async () => {});
  const attemptLeaveRef = useRef<(next: () => void) => void>(() => {});
  const storageKey = `wfs-portions-draft:${key}`;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(false);

  const open = async () => {
    restoreOwner.current++;
    const token = lifetime.current;
    editingKeyRef.current = key;
    setEditingKey(key);
    setState(null);
    stateRef.current = null;
    setError(false);
    setRestored(false);
    setReviewRequired(false);
    setReviewLoaded(false);
    setReviewReadError(false);
    setUncertainSave(false);
    uncertainSaveRef.current = false;
    setDeparture(null);
    departureRef.current = null;
    pendingRef.current = true;
    setPending(true);
    try {
      const saved = await readSupperServings(weekOffset, anchor ?? undefined);
      if (lifetime.current === token) {
        setState(saved);
        stateRef.current = saved;
        setDraft({});
        draftRef.current = {};
        setLegacyUsualReview(undefined);
        legacyUsualReviewRef.current = undefined;
      }
    } catch {
      if (lifetime.current === token) setError(true);
    } finally {
      if (lifetime.current === token) {
        pendingRef.current = false;
        setPending(false);
      }
    }
  };

  const usual = state?.defaultServings ?? null;
  const dirty = editing && (Object.keys(draft).length > 0 || legacyUsualReview !== undefined);
  const valid = Object.values(draft).every((value) => value === null || validPortionCount(value));

  const close = () => {
    restoreOwner.current++;
    setDraft({});
    draftRef.current = {};
    setLegacyUsualReview(undefined);
    legacyUsualReviewRef.current = undefined;
    editingKeyRef.current = null;
    setEditingKey(null);
    setError(false);
    setRestored(false);
    setReviewRequired(false);
    setReviewLoaded(false);
    setReviewReadError(false);
    setUncertainSave(false);
    uncertainSaveRef.current = false;
    setDeparture(null);
    departureRef.current = null;
    try {
      sessionStorage.removeItem(storageKey);
    } catch {
      /* Storage can be unavailable. */
    }
  };

  const leave = (next?: () => void) => {
    if (!historyOwner.current) {
      next?.();
      return;
    }
    historyOwner.current = false;
    window.addEventListener('popstate', () => next?.(), { once: true });
    window.history.back();
  };

  const requestDeparture = (next: () => void) => {
    attemptLeaveRef.current(next);
  };

  const discardChanges = (explicitNext?: (() => void) | null) => {
    const exitNext = explicitNext !== undefined ? explicitNext : departureRef.current;
    close();
    leave(exitNext ?? onFinish);
  };

  useEffect(() => {
    let active = true;
    const owner = ++restoreOwner.current;
    try {
      const raw = sessionStorage.getItem(storageKey);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (
        !key ||
        (saved.formatVersion !== undefined && saved.formatVersion !== 2) ||
        (saved.formatVersion === 2 && saved.usualDraft !== undefined) ||
        (saved.legacyUsualReview !== undefined &&
          (saved.formatVersion !== 2 || typeof saved.legacyUsualReview?.value !== 'string')) ||
        saved.key !== key ||
        !saved.state?.version ||
        saved.state.days?.length !== 7 ||
        absoluteMonday(saved.state.weekStartDate) !== key ||
        weekOffsetFor(key, saved.state.referenceWeekStartDate) !== saved.state.weekOffset ||
        !saved.state.days.every(
          (day: any, index: number) =>
            civilDate(day.date) ===
            new Date(Date.parse(`${key}T00:00:00Z`) + index * 86400000).toISOString().slice(0, 10)
        ) ||
        !saved.draft ||
        typeof saved.draft !== 'object' ||
        Array.isArray(saved.draft) ||
        !Object.entries(saved.draft).every(
          ([day, value]) =>
            saved.state.days.some((current: any) => current.date === day) &&
            (value === null || typeof value === 'string')
        ) ||
        (saved.usualDraft !== undefined && typeof saved.usualDraft !== 'string')
      )
        return;
      const legacyUsual =
        saved.formatVersion === 2 ? saved.legacyUsualReview?.value : saved.usualDraft;
      const restoredState = {
        ...saved.state,
        referenceWeekStartDate: DateOnly.parse(saved.state.referenceWeekStartDate),
        weekStartDate: DateOnly.parse(saved.state.weekStartDate),
        days: saved.state.days.map((day: any) => ({ ...day, date: DateOnly.parse(day.date) })),
      };
      void Promise.resolve().then(() => {
        if (!active || restoreOwner.current !== owner) return;
        stateRef.current = restoredState;
        draftRef.current = saved.draft;
        legacyUsualReviewRef.current = legacyUsual;
        uncertainSaveRef.current = saved.uncertainSave === true;
        const needsReview = saved.uncertainSave === true || legacyUsual !== undefined;
        setState(restoredState);
        setDraft(saved.draft);
        setLegacyUsualReview(legacyUsual);
        editingKeyRef.current = key;
        setEditingKey(key);
        setRestored(true);
        setUncertainSave(saved.uncertainSave === true);
        setReviewRequired(needsReview);
        setReviewLoaded(false);
        setReviewReadError(false);
        setError(saved.uncertainSave === true);
        if (needsReview) void reviewRef.current();
      });
    } catch {
      /* Storage can be unavailable; the mounted editor still works. */
    }
    return () => {
      active = false;
    };
  }, [key, storageKey]);

  const persistDraft = useCallback(
    (unknown = uncertainSave) => {
      if (!state) return;
      try {
        sessionStorage.setItem(
          storageKey,
          JSON.stringify({
            formatVersion: 2,
            key,
            state: {
              ...state,
              referenceWeekStartDate: String(state.referenceWeekStartDate),
              weekStartDate: String(state.weekStartDate ?? key),
              weekOffset: state.weekOffset ?? weekOffsetFor(key, state.referenceWeekStartDate),
              days: state.days?.map((day) => ({ ...day, date: String(day.date) })),
            },
            draft,
            ...(legacyUsualReview === undefined
              ? {}
              : { legacyUsualReview: { value: legacyUsualReview } }),
            uncertainSave: unknown,
          })
        );
      } catch {
        /* Private mode can disable storage; the mounted draft remains intact. */
      }
    },
    [state, storageKey, key, draft, legacyUsualReview, uncertainSave]
  );

  useEffect(() => {
    if (!dirty) {
      if (!editing) return;
      try {
        sessionStorage.removeItem(storageKey);
      } catch {
        /* Storage can be unavailable. */
      }
      return;
    }
    if (editingKeyRef.current !== key) return;
    persistDraft();
  }, [dirty, editing, key, persistDraft, storageKey]);

  useEffect(() => {
    if (!editing) return;
    return registerPortionsDeparture((next) => {
      attemptLeaveRef.current(next);
    });
  }, [editing]);

  useEffect(() => {
    if (!editing) return;
    const onBack = () => {
      if (!historyOwner.current) return;
      window.history.pushState(
        { ...window.history.state, portionsDraft: key },
        '',
        window.location.href
      );
      attemptLeaveRef.current(() => window.history.back());
    };
    const onUnload = (event: BeforeUnloadEvent) => {
      if (historyOwner.current) {
        event.preventDefault();
        event.returnValue = '';
      }
    };
    window.addEventListener('popstate', onBack);
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('popstate', onBack);
      window.removeEventListener('beforeunload', onUnload);
      historyOwner.current = false;
    };
  }, [editing, key]);

  useEffect(() => {
    if (!dirty && historyOwner.current) leave();
    if (dirty && !historyOwner.current) {
      if (window.history.state?.portionsDraft !== key)
        window.history.pushState(
          { ...window.history.state, portionsDraft: key },
          '',
          window.location.href
        );
      historyOwner.current = true;
    }
  }, [dirty, key]);

  const review = async (pendingNext?: () => void) => {
    if (reviewingRef.current) return;
    const token = lifetime.current;
    reviewingRef.current = true;
    pendingRef.current = true;
    setPending(true);
    setReviewReadError(false);
    const currentState = stateRef.current;
    const currentDraft = draftRef.current;
    const currentLegacy = legacyUsualReviewRef.current;
    const isUncertain = uncertainSaveRef.current;
    try {
      const saved = await readSupperServings(
        currentState?.weekOffset ?? weekOffset,
        currentState ? String(currentState.referenceWeekStartDate) : reference
      );
      if (lifetime.current !== token) return;
      const matchesIntent =
        currentState &&
        String(saved.weekStartDate) === String(currentState.weekStartDate) &&
        Object.entries(currentDraft).every(([day, count]) => {
          const current = saved.days?.find((item) => toDateString(item.date) === day);
          return (
            current &&
            (current.overrideServings ?? null) === (count === null ? null : Number(count))
          );
        });
      if (isUncertain && currentLegacy === undefined && matchesIntent) {
        const exitCallback = pendingNext ?? departureRef.current ?? onFinish;
        close();
        if (useWeekStore.getState().schedule[0]?.date === String(saved.weekStartDate))
          useWeekStore.setState({ groceryRefresh: saved.groceryRefresh });
        leave(exitCallback);
        return;
      }
      setState(saved);
      stateRef.current = saved;
      setReviewLoaded(true);
      setReviewReadError(false);
      setUncertainSave(false);
      uncertainSaveRef.current = false;
      setRestored(false);
    } catch {
      if (lifetime.current === token) {
        setError(true);
        setReviewReadError(true);
        setReviewLoaded(false);
      }
    } finally {
      if (lifetime.current === token) {
        reviewingRef.current = false;
        pendingRef.current = false;
        setPending(false);
      }
    }
  };

  const save = async (next?: () => void, options?: { bypassReviewLock?: boolean }) => {
    const currentState = stateRef.current;
    if (!currentState || pendingRef.current || !valid) return;
    if (reviewRequired && !options?.bypassReviewLock) return;
    if (legacyUsualReviewRef.current !== undefined) return;
    if (Object.keys(draftRef.current).length === 0) {
      close();
      leave(next ?? departureRef.current ?? onFinish);
      return;
    }
    const token = lifetime.current;
    let shouldAutoReview = false;
    pendingRef.current = true;
    setPending(true);
    setError(false);
    setReviewReadError(false);
    setUncertainSave(true);
    uncertainSaveRef.current = true;
    persistDraft(true);
    const days = Object.entries(draftRef.current).map(([day, count]) => ({
      date: DateOnly.parse(day)!,
      servings: count === null ? null : Number(count),
    }));
    try {
      const saved = await saveSupperServings({
        referenceWeekStartDate: currentState.referenceWeekStartDate,
        weekOffset:
          currentState.weekOffset ??
          weekOffsetFor(key, currentState.referenceWeekStartDate) ??
          weekOffset,
        expectedVersion: currentState.version,
        days,
      });
      if (lifetime.current !== token) return;
      const exitCallback = next ?? departureRef.current ?? onFinish;
      setState(saved);
      stateRef.current = saved;
      close();
      useWeekStore.setState({ groceryRefresh: saved.groceryRefresh });
      leave(exitCallback);
    } catch {
      if (lifetime.current === token) {
        if (next) {
          setDeparture(() => next);
          departureRef.current = next;
        }
        setError(true);
        setReviewRequired(true);
        setReviewLoaded(false);
        setReviewReadError(false);
        shouldAutoReview = true;
      }
    } finally {
      if (lifetime.current === token && !shouldAutoReview) {
        pendingRef.current = false;
        setPending(false);
      }
    }
    if (shouldAutoReview && lifetime.current === token) {
      reviewingRef.current = false;
      await review(next ?? departureRef.current ?? undefined);
    }
  };

  const attemptLeave = (next: () => void) => {
    if (pendingRef.current) return;
    if (!dirty && !reviewRequired && !uncertainSave && legacyUsualReview === undefined) {
      close();
      leave(next);
      return;
    }
    if (
      dirty &&
      valid &&
      !reviewRequired &&
      !error &&
      !uncertainSave &&
      legacyUsualReview === undefined
    ) {
      departureRef.current = next;
      void save(next);
      return;
    }
    setDeparture(() => next);
    departureRef.current = next;
    if (!valid) {
      const invalidInput = document.querySelector<HTMLInputElement>(
        '[data-testid="portions-editor"] [aria-invalid="true"]'
      );
      invalidInput?.focus();
    }
    if (
      (reviewRequired || uncertainSave || legacyUsualReview !== undefined) &&
      !reviewLoaded &&
      !reviewReadError &&
      !reviewingRef.current
    ) {
      void review(next);
    }
  };

  useLayoutEffect(() => {
    stateRef.current = state;
    draftRef.current = draft;
    legacyUsualReviewRef.current = legacyUsualReview;
    uncertainSaveRef.current = uncertainSave;
    departureRef.current = departure;
    reviewRef.current = review;
    attemptLeaveRef.current = attemptLeave;
  });

  const saveRecoveredDraft = () => {
    const hadLegacyOnly =
      legacyUsualReviewRef.current !== undefined && Object.keys(draftRef.current).length === 0;
    const exitNext = departureRef.current;
    setLegacyUsualReview(undefined);
    legacyUsualReviewRef.current = undefined;
    if (hadLegacyOnly) {
      close();
      leave(exitNext ?? onFinish);
      return;
    }
    if (!valid) return;
    setReviewRequired(false);
    setReviewLoaded(false);
    setReviewReadError(false);
    setUncertainSave(false);
    uncertainSaveRef.current = false;
    setError(false);
    void save(exitNext ?? undefined, { bypassReviewLock: true });
  };

  const freshness = useWeekStore((s) => s.groceryRefresh);
  useEffect(() => {
    if (freshness?.status !== 'updating') return;
    const timer = window.setInterval(() => {
      void useWeekStore.getState().refreshGroceries();
    }, 1500);
    return () => window.clearInterval(timer);
  }, [freshness?.status, weekOffset, reference]);

  const changeDayServings = (
    dayKey: string,
    baselineServings: number | null | undefined,
    value: string
  ) => {
    setDraft((previous) => {
      const next = { ...previous };
      if (value === String(baselineServings ?? '')) delete next[dayKey];
      else next[dayKey] = value;
      return next;
    });
  };

  return {
    editing,
    state,
    resolvedToday,
    draft,
    legacyUsualReview,
    restored,
    reviewRequired,
    reviewLoaded,
    reviewReadError,
    departure,
    pending,
    error,
    usual,
    valid,
    open,
    save,
    review,
    saveRecoveredDraft,
    discardChanges,
    changeDayServings,
    requestDeparture,
  };
}
