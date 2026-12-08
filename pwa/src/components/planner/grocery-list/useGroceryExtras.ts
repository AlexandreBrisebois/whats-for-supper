import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { GroceryExtraDto } from '@/lib/api/generated/models';
import {
  createGroceryExtra,
  deleteGroceryExtra,
  updateGroceryExtra,
} from '@/lib/api/grocery-extras';
import { absoluteMonday } from '@/lib/deployment-calendar';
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
  const upsertExtra = useWeekStore((state) => state.upsertGroceryExtra);
  const removeExtra = useWeekStore((state) => state.removeGroceryExtra);
  const setGroceryExtraPending = useWeekStore((state) => state.setGroceryExtraPending);
  const storePendingExtras = useWeekStore((state) => state.pendingGroceryExtraIds);
  const addToast = useUiStore((state) => state.addToast);

  const [extraName, setExtraName] = useState('');
  const [addState, setAddState] = useState<'idle' | 'pending' | 'error'>('idle');
  const [editingExtra, setEditingExtra] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [pendingExtras, setPendingExtras] = useState<Set<string>>(new Set());
  const [extraErrors, setExtraErrors] = useState<Set<string>>(new Set());

  const pendingIdsRef = useRef<Set<string>>(new Set());
  const createAttempt = useRef<{ name: string; week: string; clientId: string } | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  const composerIsEligible =
    absoluteMonday(weekStartDate) !== null &&
    absoluteMonday(weekStartDate) === absoluteMonday(currentWeekStartDate);

  const {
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
    // Reset error/pending add state when the draft name or active week changes.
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
    setPendingExtras((current) => {
      const next = new Set(current);
      if (pending) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const markExtraError = (id: string) => setExtraErrors((current) => new Set(current).add(id));

  const mutateExtra = async (
    extra: GroceryExtraDto,
    change: ExtraMutationChange,
    checkControl?: CheckControlInfo
  ) => {
    const id = extra.id;
    if (!id || pendingIdsRef.current.has(id)) return;
    dismissPortionsSummary();
    const selectedWeekAtStart = useWeekStore.getState().weekStartDate;
    markExtraPending(id, true);
    setExtraErrors((current) => {
      const next = new Set(current);
      next.delete(id);
      return next;
    });
    const isProjectedAtStart =
      absoluteMonday(selectedWeekAtStart) !==
      absoluteMonday(String(extra.occurrenceWeekStartDate ?? ''));
    if ('checked' in change && change.checked && isProjectedAtStart) removeExtra(id);
    else if ('checked' in change) upsertExtra({ ...extra, ...change } as GroceryExtraDto);
    let needsSync = false;
    try {
      const authoritative = await updateGroceryExtra(extra, change);
      if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
      if (!matchesOccurrenceIdentity(authoritative, extra)) {
        markExtraError(id);
        needsSync = true;
      } else {
        const selectedWeek = useWeekStore.getState().weekStartDate;
        const isProjected =
          absoluteMonday(selectedWeek) !==
          absoluteMonday(String(authoritative.occurrenceWeekStartDate ?? ''));
        if (isProjected && authoritative.checked) removeExtra(id);
        else upsertExtra(authoritative);
        if ('name' in change) {
          setEditingExtra((curr) => (curr === id ? null : curr));
          requestAnimationFrame(() => editButtons.current.get(id)?.focus({ preventScroll: true }));
        }
        if ('grocerySection' in change) setReclassifyOpen(null);
      }
    } catch (error) {
      if (checkControl) preserveCheckFocus(checkControl.element, checkControl.keyboard);
      const conflict = error as ExtraConflictError;
      if (conflict.current && matchesOccurrenceIdentity(conflict.current, extra))
        upsertExtra(conflict.current);
      else if (conflict.absent) removeExtra(id);
      else upsertExtra(extra);
      markExtraError(id);
      needsSync = true;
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
      if (conflict.current && matchesOccurrenceIdentity(conflict.current, extra))
        upsertExtra(conflict.current);
      else if (!conflict.absent) upsertExtra(extra);
      markExtraError(id);
      needsSync = true;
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
        message: tWithVars('grocery.extraSavedToSection', 'Saved to {{section}}', {
          section: t(`grocery.aisles.${rawSection}`, rawSection),
        }),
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
