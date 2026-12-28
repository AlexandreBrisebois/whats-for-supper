import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { GroceryExtraDto } from '@/lib/api/generated/models';
import {
  createGroceryExtra,
  deleteGroceryExtra,
  updateGroceryExtra,
} from '@/lib/api/grocery-extras';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { classifyExtraCheckConflict } from '@/lib/grocery/conflictReconciliation';
import { t, tWithVars } from '@/locales';
import { useUiStore } from '@/store/uiStore';
import { useWeekStore } from '@/store/weekStore';
import {
  matchesOccurrenceIdentity,
  type CheckControlInfo,
  type ExtraMutationChange,
  type PreserveCheckFocusFn,
} from './helpers';
import { useExtraSuggestions } from './useExtraSuggestions';

export type ExtraErrorKind = 'check' | 'mutation';

interface ExtraErrorEntry {
  kind: ExtraErrorKind;
  version: number | null;
  checked: boolean | undefined;
}

interface UseGroceryExtrasOptions {
  weekStartDate: string | null;
  currentWeekStartDate: string | undefined;
  dismissPortionsSummary: () => void;
  preserveCheckFocus: PreserveCheckFocusFn;
  setReclassifyOpen: React.Dispatch<React.SetStateAction<string | null>>;
}

interface ExtraConflictError {
  current?: GroceryExtraDto | null;
  absent?: boolean;
}

export function useGroceryExtras({
  weekStartDate,
  currentWeekStartDate,
  dismissPortionsSummary,
  preserveCheckFocus,
  setReclassifyOpen,
}: UseGroceryExtrasOptions) {
  const { locale } = useLocale();
  const upsertExtra = useWeekStore((state) => state.upsertGroceryExtra);
  const removeExtra = useWeekStore((state) => state.removeGroceryExtra);
  const setGroceryExtraPending = useWeekStore((state) => state.setGroceryExtraPending);
  const storePendingExtras = useWeekStore((state) => state.pendingGroceryExtraIds);
  const groceryExtras = useWeekStore((state) => state.groceryExtras) ?? [];
  const addToast = useUiStore((state) => state.addToast);

  const [extraName, setExtraName] = useState('');
  const [addState, setAddState] = useState<'idle' | 'pending' | 'error'>('idle');
  const [editingExtra, setEditingExtra] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [pendingExtras, setPendingExtras] = useState<Set<string>>(new Set());
  const [errorState, setErrorState] = useState<{
    week: string | null;
    entries: Map<string, ExtraErrorEntry>;
  }>({
    week: weekStartDate,
    entries: new Map(),
  });

  const extraErrors = useMemo(() => {
    if (errorState.week !== weekStartDate) return new Map<string, ExtraErrorKind>();
    const next = new Map<string, ExtraErrorKind>();
    for (const [id, entry] of errorState.entries) {
      const matchingExtra = groceryExtras.find((candidate) => candidate.id === id);
      if (
        matchingExtra !== undefined &&
        ((matchingExtra.version ?? null) !== entry.version ||
          matchingExtra.checked !== entry.checked)
      ) {
        continue;
      }
      if (groceryExtras.length > 0 && matchingExtra === undefined) continue;
      next.set(id, entry.kind);
    }
    return next;
  }, [errorState, weekStartDate, groceryExtras]);

  const mountedRef = useRef(true);
  const pendingIdsRef = useRef<Set<string>>(new Set());
  const extraIntentTokens = useRef(new Map<string, number>());
  const extraIntentSeq = useRef(0);
  const createAttempt = useRef<{ name: string; week: string; clientId: string } | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  const composerIsEligible =
    absoluteMonday(weekStartDate) !== null &&
    absoluteMonday(weekStartDate) === absoluteMonday(currentWeekStartDate);

  const {
    suggestionsEnabled,
    suggestions,
    suggestionsOpen,
    setSuggestionsOpen,
    setComposerFocused,
    suggestionError,
    activeSuggestion,
    setComposerContainerNode,
    setComposerInputNode,
    focusInput,
    resetSuggestions,
    handleComposerBlurCapture,
    handleSelectSuggestion,
    handleComposerKeyDown,
  } = useExtraSuggestions({
    extraName,
    setExtraName,
    composerIsEligible,
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setAddState('idle');
  }, [extraName, weekStartDate]);

  const registerEditButton = useCallback((id: string, node: HTMLButtonElement | null) => {
    if (node) editButtons.current.set(id, node);
    else editButtons.current.delete(id);
  }, []);

  const markExtraPending = (id: string, pending: boolean) => {
    if (pending) pendingIdsRef.current.add(id);
    else pendingIdsRef.current.delete(id);
    setGroceryExtraPending(id, pending);
    if (!mountedRef.current) return;
    setPendingExtras((current) => {
      const next = new Set(current);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const beginExtraIntent = (id: string) => {
    const token = ++extraIntentSeq.current;
    extraIntentTokens.current.set(id, token);
    return token;
  };

  const isLatestExtraIntent = (id: string, token: number) =>
    extraIntentTokens.current.get(id) === token;

  const clearExtraError = (id: string) => {
    if (!mountedRef.current) return;
    setErrorState((previous) => {
      if (previous.week === weekStartDate && !previous.entries.has(id)) return previous;
      const next = previous.week === weekStartDate ? new Map(previous.entries) : new Map();
      next.delete(id);
      return { week: weekStartDate, entries: next };
    });
  };

  const markExtraError = (
    id: string,
    kind: ExtraErrorKind,
    authoritativeExtra?: GroceryExtraDto | null
  ) => {
    if (!mountedRef.current) return;
    setErrorState((previous) => {
      const next = previous.week === weekStartDate ? new Map(previous.entries) : new Map();
      next.set(id, {
        kind,
        version: authoritativeExtra?.version ?? null,
        checked: authoritativeExtra?.checked ?? undefined,
      });
      return { week: weekStartDate, entries: next };
    });
  };

  const applyAuthoritativeExtra = (authoritative: GroceryExtraDto, id: string) => {
    const selectedWeek = useWeekStore.getState().weekStartDate;
    const isProjected =
      absoluteMonday(selectedWeek) !==
      absoluteMonday(String(authoritative.occurrenceWeekStartDate ?? ''));
    if (isProjected && authoritative.checked) removeExtra(id);
    else upsertExtra(authoritative);
  };

  const mutateExtra = async (
    extra: GroceryExtraDto,
    change: ExtraMutationChange,
    checkControl?: CheckControlInfo
  ) => {
    const id = extra.id;
    if (!id || pendingIdsRef.current.has(id)) return;
    dismissPortionsSummary();
    const token = beginExtraIntent(id);
    const selectedWeekAtStart = useWeekStore.getState().weekStartDate;
    markExtraPending(id, true);
    clearExtraError(id);
    const isCheckChange = 'checked' in change;
    const intendedChecked = isCheckChange ? change.checked === true : undefined;
    const isProjectedAtStart =
      absoluteMonday(selectedWeekAtStart) !==
      absoluteMonday(String(extra.occurrenceWeekStartDate ?? ''));
    if (isCheckChange && change.checked && isProjectedAtStart) removeExtra(id);
    else if (isCheckChange) upsertExtra({ ...extra, ...change } as GroceryExtraDto);
    let needsSync = false;
    try {
      const authoritative = await updateGroceryExtra(extra, change);
      if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
      if (!matchesOccurrenceIdentity(authoritative, extra)) {
        markExtraError(id, isCheckChange ? 'check' : 'mutation', extra);
        needsSync = true;
      } else {
        applyAuthoritativeExtra(authoritative, id);
        if ('name' in change) {
          setEditingExtra((curr) => (curr === id ? null : curr));
          requestAnimationFrame(() => editButtons.current.get(id)?.focus({ preventScroll: true }));
        }
        if ('grocerySection' in change) setReclassifyOpen(null);
      }
    } catch (error) {
      if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
      const conflict = error as ExtraConflictError;
      if (isCheckChange) {
        const resolution = classifyExtraCheckConflict(
          extra,
          conflict.current,
          conflict.absent,
          intendedChecked!
        );
        if (resolution === 'convergent' && conflict.current) {
          applyAuthoritativeExtra(conflict.current, id);
        } else if (resolution === 'absent') {
          removeExtra(id);
        } else if (
          resolution === 'retry_drift' &&
          mountedRef.current &&
          isLatestExtraIntent(id, token) &&
          useWeekStore.getState().weekStartDate === selectedWeekAtStart &&
          conflict.current
        ) {
          try {
            const retried = await updateGroceryExtra(conflict.current, change);
            if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
            if (!matchesOccurrenceIdentity(retried, extra)) {
              markExtraError(id, 'check', extra);
              needsSync = true;
            } else {
              applyAuthoritativeExtra(retried, id);
            }
          } catch (retryError) {
            if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
            const retryConflict = retryError as ExtraConflictError;
            const retryResolution = classifyExtraCheckConflict(
              extra,
              retryConflict.current,
              retryConflict.absent,
              intendedChecked!
            );
            if (retryResolution === 'convergent' && retryConflict.current) {
              applyAuthoritativeExtra(retryConflict.current, id);
            } else if (retryResolution === 'absent') {
              removeExtra(id);
            } else {
              const fallback =
                conflict.current && matchesOccurrenceIdentity(conflict.current, extra)
                  ? conflict.current
                  : extra;
              const authoritative =
                retryConflict.current && matchesOccurrenceIdentity(retryConflict.current, extra)
                  ? retryConflict.current
                  : fallback;
              upsertExtra(authoritative);
              if (isLatestExtraIntent(id, token)) {
                markExtraError(id, 'check', authoritative);
              }
              if (retryResolution === 'changed' || !retryConflict.current) {
                needsSync = true;
              }
            }
          }
        } else {
          const authoritative =
            conflict.current && matchesOccurrenceIdentity(conflict.current, extra)
              ? conflict.current
              : extra;
          upsertExtra(authoritative);
          if (isLatestExtraIntent(id, token)) {
            markExtraError(id, 'check', authoritative);
          }
          needsSync = true;
        }
      } else if (conflict.current && matchesOccurrenceIdentity(conflict.current, extra)) {
        upsertExtra(conflict.current);
        markExtraError(id, 'mutation', conflict.current);
        needsSync = true;
      } else if (conflict.absent) {
        removeExtra(id);
        markExtraError(id, 'mutation', extra);
        needsSync = true;
      } else {
        upsertExtra(extra);
        markExtraError(id, 'mutation', extra);
        needsSync = true;
      }
    } finally {
      markExtraPending(id, false);
    }
    if (needsSync) await useWeekStore.getState().sync();
  };

  const handleDeleteExtra = async (extra: GroceryExtraDto) => {
    dismissPortionsSummary();
    if (!extra.id || pendingIdsRef.current.has(extra.id)) return;
    const id = extra.id;
    removeExtra(id);
    markExtraPending(id, true);
    let needsSync = false;
    try {
      await deleteGroceryExtra(extra);
      setEditingExtra((curr) => (curr === id ? null : curr));
    } catch (error) {
      const conflict = error as ExtraConflictError;
      if (conflict.absent) {
        setEditingExtra((curr) => (curr === id ? null : curr));
      } else if (conflict.current && matchesOccurrenceIdentity(conflict.current, extra)) {
        upsertExtra(conflict.current);
        markExtraError(id, 'mutation', conflict.current);
        needsSync = true;
      } else {
        upsertExtra(extra);
        markExtraError(id, 'mutation', extra);
        needsSync = true;
      }
    } finally {
      markExtraPending(id, false);
    }
    if (needsSync) await useWeekStore.getState().sync();
  };

  const handleAddExtra = async () => {
    dismissPortionsSummary();
    const name = extraName.trim();
    if (!name || !weekStartDate || !composerIsEligible || addState === 'pending') return;
    const attempt =
      createAttempt.current?.name === name && createAttempt.current.week === weekStartDate
        ? createAttempt.current
        : { name, week: weekStartDate, clientId: crypto.randomUUID() };
    createAttempt.current = attempt;
    setAddState('pending');
    setSuggestionsOpen(false);
    try {
      const extra = await createGroceryExtra(attempt.name, attempt.week, attempt.clientId);
      if (
        extra.id !== attempt.clientId ||
        String(extra.occurrenceWeekStartDate ?? '') !== attempt.week
      ) {
        await useWeekStore.getState().sync();
        setAddState('error');
        focusInput();
        return;
      }
      upsertExtra(extra);
      const rawSection = extra.grocerySection ?? 'Grocery';
      addToast({
        type: 'success',
        message: tWithVars(
          'grocery.extraSavedToSection',
          'Saved to {{section}}',
          {
            section: t(`grocery.aisles.${rawSection}`, rawSection, locale),
          },
          locale
        ),
      });
      createAttempt.current = null;
      setExtraName('');
      resetSuggestions();
      setAddState('idle');
      focusInput();
    } catch (error) {
      await useWeekStore.getState().sync();
      if ((error as ExtraConflictError).absent) createAttempt.current = null;
      setAddState('error');
      focusInput();
    }
  };

  const startEditExtra = (id: string, currentName: string) => {
    dismissPortionsSummary();
    setEditingExtra(id);
    setEditingName(currentName);
  };

  return {
    composerIsEligible,
    suggestionsEnabled,
    extraName,
    setExtraName,
    suggestions,
    suggestionsOpen,
    setSuggestionsOpen,
    setComposerFocused,
    suggestionError,
    addState,
    editingExtra,
    editingName,
    setEditingName,
    pendingExtras,
    storePendingExtras,
    extraErrors,
    activeSuggestion,
    setComposerContainerNode,
    setComposerInputNode,
    registerEditButton,
    mutateExtra,
    handleDeleteExtra,
    handleAddExtra,
    handleComposerBlurCapture,
    handleSelectSuggestion,
    handleComposerKeyDown,
    startEditExtra,
  };
}
