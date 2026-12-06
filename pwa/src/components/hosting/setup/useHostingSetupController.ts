'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from '@/components/hosting/HostingDietaryRestrictionsField';
import type { SelectedPastGuest } from '@/components/hosting/HostingPastGuestsSheet';
import { removeRecipeFromDay } from '@/lib/api/planner';
import { resolveOccupiedSlot } from '@/lib/planner/slotAssignment';
import {
  addHostingParticipant,
  createHostingOccasion,
  formatHostingShortDate,
  getApiErrorStatus,
  getHostingErrorMessage,
  getHostingOverview,
  getHostingSetupDefaults,
  newHostingMutationId,
  patchHostingOccasion,
  removeHostingCandidate,
  removeHostingParticipant,
  updateParticipantDietaryRestrictions,
  validateGuestName,
  validateHostingTitle,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t, tWithVars } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';
import {
  buildHostingAddDishUrl,
  type HostingSetupSheetProps,
  type SetupGuestRow,
  type SetupMemberRow,
} from './types';

export function useHostingSetupController({
  isOpen,
  occasionId,
  supperDate,
  displacedSlot = null,
  weekOffset,
  referenceWeekStartDate,
  onSaved,
}: HostingSetupSheetProps) {
  const router = useRouter();
  const nameInputId = useId();
  const nameErrorId = useId();
  const guestInputId = useId();
  const guestErrorId = useId();

  const [reloadSeq, setReloadSeq] = useState(0);
  const expectedKey = isOpen ? `${occasionId ?? 'new'}:${supperDate ?? ''}:${reloadSeq}` : '';
  const [settledState, setSettledState] = useState<{ key: string; loadError: string | null }>({
    key: '',
    loadError: null,
  });

  const [titleInput, setTitleInput] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [members, setMembers] = useState<SetupMemberRow[]>([]);
  const [guests, setGuests] = useState<SetupGuestRow[]>([]);
  const [guestDraft, setGuestDraft] = useState('');
  const [guestError, setGuestError] = useState<string | null>(null);
  const [existingOverview, setExistingOverview] = useState<HostingOverviewDto | null>(null);

  const [savingAction, setSavingAction] = useState<'save' | 'addDish' | null>(null);
  const [mutating, setMutating] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dishError, setDishError] = useState<string | null>(null);
  const [pendingRemoveDishId, setPendingRemoveDishId] = useState<string | null>(null);
  const [pastGuestsOpen, setPastGuestsOpen] = useState(false);
  const [expandedDietaryKeys, setExpandedDietaryKeys] = useState<Record<string, boolean>>({});
  const [displacedAction, setDisplacedAction] = useState<'tomorrow' | 'next_week' | 'drop' | null>(
    null
  );
  const displacedClearedRef = useRef<boolean>(false);
  const focusDietaryTestIdRef = useRef<string | null>(null);

  const createMutationIdRef = useRef<string>(newHostingMutationId());
  const savedTitleRef = useRef<string>('');

  useEffect(() => {
    const testId = focusDietaryTestIdRef.current;
    if (!testId) return;
    focusDietaryTestIdRef.current = null;
    const input = document.querySelector<HTMLInputElement>(`[data-testid="${testId}"]`);
    input?.focus();
  }, [expandedDietaryKeys]);

  const expandDietaryField = (key: string, testId: string) => {
    focusDietaryTestIdRef.current = testId;
    setExpandedDietaryKeys((prev) => ({ ...prev, [key]: true }));
  };

  const applyOverview = (overview: HostingOverviewDto, resetDrafts = false) => {
    setExistingOverview(overview);
    const serverTitle = overview.title ?? '';
    savedTitleRef.current = serverTitle;
    if (resetDrafts) {
      setTitleInput(serverTitle);
      setTitleError(null);
      setGuestError(null);
      setSaveError(null);
      setDishError(null);
      setPendingRemoveDishId(null);
      setExpandedDietaryKeys({});
    }

    const participants = overview.participants ?? [];
    setMembers((prevMembers) =>
      participants
        .filter((p) => p.kind === 'household' && p.familyMemberId)
        .map((p) => {
          const fmId = String(p.familyMemberId);
          const prev = resetDrafts
            ? undefined
            : prevMembers.find((item) => item.familyMemberId === fmId);
          const serverDietary = p.dietaryRestrictions ?? '';
          const keepLocalDraft = prev && prev.dietaryRestrictions !== prev.savedDietaryRestrictions;
          return {
            participantId: p.id ? String(p.id) : undefined,
            familyMemberId: fmId,
            displayName: p.displayName ?? '',
            included: Boolean(p.included),
            dietaryRestrictions: keepLocalDraft ? prev.dietaryRestrictions : serverDietary,
            savedDietaryRestrictions: serverDietary,
            dietaryRestrictionsFrom: keepLocalDraft
              ? prev.dietaryRestrictionsFrom
              : (p.dietaryRestrictionsFrom ?? null),
            dietaryError: keepLocalDraft ? prev.dietaryError : null,
          };
        })
    );

    setGuests((prevGuests) =>
      participants
        .filter((p) => p.kind === 'guest')
        .map((p) => {
          const pid = p.id ? String(p.id) : undefined;
          const localId = String(p.id ?? p.displayName);
          const prev = resetDrafts
            ? undefined
            : prevGuests.find((item) => item.participantId === pid || item.localId === localId);
          const serverDietary = p.dietaryRestrictions ?? '';
          const keepLocalDraft = prev && prev.dietaryRestrictions !== prev.savedDietaryRestrictions;
          return {
            localId,
            participantId: pid,
            name: p.displayName ?? '',
            dietaryRestrictions: keepLocalDraft ? prev.dietaryRestrictions : serverDietary,
            savedDietaryRestrictions: serverDietary,
            dietaryRestrictionsFrom: keepLocalDraft
              ? prev.dietaryRestrictionsFrom
              : (p.dietaryRestrictionsFrom ?? null),
            dietaryError: keepLocalDraft ? prev.dietaryError : null,
          };
        })
    );
  };

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    const key = expectedKey;

    if (occasionId) {
      void getHostingOverview(occasionId)
        .then((overview) => {
          if (!active) return;
          applyOverview(overview, true);
          setSettledState({ key, loadError: null });
        })
        .catch(() => {
          if (!active) return;
          setSettledState({
            key,
            loadError: t('hostingHost.setupLoadError', 'Could not load hosting details.'),
          });
        });
    } else {
      createMutationIdRef.current = newHostingMutationId();
      savedTitleRef.current = '';
      displacedClearedRef.current = false;
      void getHostingSetupDefaults()
        .then((defaults) => {
          if (!active) return;
          const fallbackMembers = useFamilyStore.getState().familyMembers ?? [];
          const rows: SetupMemberRow[] =
            defaults.members && defaults.members.length > 0
              ? defaults.members.map((m) => ({
                  familyMemberId: String(m.familyMemberId ?? ''),
                  displayName: m.displayName ?? '',
                  included: true,
                  dietaryRestrictions: m.dietaryRestrictions ?? '',
                  savedDietaryRestrictions: m.dietaryRestrictions ?? '',
                  dietaryRestrictionsFrom: m.dietaryRestrictionsFrom ?? null,
                  dietaryError: null,
                }))
              : fallbackMembers.map((m) => ({
                  familyMemberId: m.id,
                  displayName: m.name,
                  included: true,
                  dietaryRestrictions: '',
                  savedDietaryRestrictions: '',
                  dietaryRestrictionsFrom: null,
                  dietaryError: null,
                }));
          setExistingOverview(null);
          setTitleInput('');
          setTitleError(null);
          setGuestError(null);
          setSaveError(null);
          setDishError(null);
          setPendingRemoveDishId(null);
          setExpandedDietaryKeys({});
          setDisplacedAction(null);
          setGuests([]);
          setMembers(rows.filter((m) => Boolean(m.familyMemberId)));
          setSettledState({ key, loadError: null });
        })
        .catch(() => {
          if (!active) return;
          const fallbackMembers = useFamilyStore.getState().familyMembers ?? [];
          if (fallbackMembers.length > 0) {
            setExistingOverview(null);
            setTitleInput('');
            setDisplacedAction(null);
            setGuests([]);
            setMembers(
              fallbackMembers.map((m) => ({
                familyMemberId: m.id,
                displayName: m.name,
                included: true,
                dietaryRestrictions: '',
                savedDietaryRestrictions: '',
                dietaryRestrictionsFrom: null,
                dietaryError: null,
              }))
            );
            setSettledState({ key, loadError: null });
            return;
          }
          setSettledState({
            key,
            loadError: t('hostingHost.setupLoadError', 'Could not load hosting details.'),
          });
        });
    }

    return () => {
      active = false;
    };
  }, [isOpen, occasionId, expectedKey]);

  const loading = Boolean(isOpen && settledState.key !== expectedKey);
  const loadError = settledState.key === expectedKey ? settledState.loadError : null;

  const effectiveDate = existingOverview?.supperDate ?? supperDate ?? '';
  const dateLabel = useMemo(() => formatHostingShortDate(effectiveDate), [effectiveDate]);
  const shortlist = existingOverview?.shortlist ?? [];
  const isChosen = existingOverview?.status === 'chosen';

  if (!isOpen) return null;

  const existingNamesForValidation = [
    ...members.filter((m) => m.included).map((m) => m.displayName),
    ...guests.map((g) => g.name),
  ];

  const existingNamesForPastGuests = [
    ...members.map((m) => m.displayName),
    ...guests.map((g) => g.name),
  ];

  const handleAddGuest = async () => {
    if (mutating || savingAction) return;
    const check = validateGuestName(guestDraft, existingNamesForValidation);
    if (!check.ok) {
      setGuestError(check.error);
      return;
    }

    if (!occasionId) {
      setGuestError(null);
      setGuestDraft('');
      setGuests((prev) => [
        ...prev,
        {
          localId: `guest-${Date.now()}-${prev.length}`,
          name: check.name,
          dietaryRestrictions: '',
          savedDietaryRestrictions: '',
          dietaryRestrictionsFrom: null,
          dietaryError: null,
        },
      ]);
      return;
    }

    setMutating(true);
    setGuestError(null);
    setSaveError(null);
    try {
      const updated = await addHostingParticipant(occasionId, {
        name: check.name,
        dietaryRestrictions: null,
      });
      setGuestDraft('');
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    } catch (error) {
      if (getApiErrorStatus(error) === 409) {
        setGuestError(
          getHostingErrorMessage(error) ??
            tWithVars('hostingHost.guestNameDuplicate', '{{name}} is already on the list', {
              name: check.name,
            })
        );
      } else {
        setGuestError(
          getHostingErrorMessage(error) ??
            t('hostingHost.guestModifyError', 'Could not update guest list. Try again.')
        );
      }
    } finally {
      setMutating(false);
    }
  };

  const handleToggleMember = async (familyMemberId: string) => {
    if (mutating || savingAction) return;
    if (!occasionId) {
      setMembers((prev) =>
        prev.map((m) => (m.familyMemberId === familyMemberId ? { ...m, included: !m.included } : m))
      );
      return;
    }

    const current = members.find((m) => m.familyMemberId === familyMemberId);
    if (!current) return;

    setMutating(true);
    setSaveError(null);
    try {
      const updated = await patchHostingOccasion(occasionId, {
        toggleFamilyMemberId: familyMemberId,
        included: !current.included,
      });
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    } catch (error) {
      setSaveError(
        getHostingErrorMessage(error) ??
          t('hostingHost.guestModifyError', 'Could not update guest list. Try again.')
      );
    } finally {
      setMutating(false);
    }
  };

  const handleRemoveGuest = async (guest: SetupGuestRow) => {
    if (mutating || savingAction) return;
    if (!occasionId || !guest.participantId) {
      setGuests((prev) => prev.filter((g) => g.localId !== guest.localId));
      return;
    }

    setMutating(true);
    setSaveError(null);
    try {
      const updated = await removeHostingParticipant(occasionId, guest.participantId);
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    } catch (error) {
      setSaveError(
        getHostingErrorMessage(error) ??
          t('hostingHost.guestModifyError', 'Could not update guest list. Try again.')
      );
    } finally {
      setMutating(false);
    }
  };

  const handleMemberDietaryChange = (familyMemberId: string, nextValue: string) => {
    const tooLong = !isDietaryRestrictionsValid(nextValue);
    setMembers((prev) =>
      prev.map((m) =>
        m.familyMemberId === familyMemberId
          ? {
              ...m,
              dietaryRestrictions: nextValue,
              dietaryRestrictionsFrom:
                nextValue === m.savedDietaryRestrictions ? m.dietaryRestrictionsFrom : null,
              dietaryError: tooLong
                ? t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters')
                : null,
            }
          : m
      )
    );
  };

  const handleGuestDietaryChange = (localId: string, nextValue: string) => {
    const tooLong = !isDietaryRestrictionsValid(nextValue);
    setGuests((prev) =>
      prev.map((g) =>
        g.localId === localId
          ? {
              ...g,
              dietaryRestrictions: nextValue,
              dietaryRestrictionsFrom:
                nextValue === g.savedDietaryRestrictions ? g.dietaryRestrictionsFrom : null,
              dietaryError: tooLong
                ? t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters')
                : null,
            }
          : g
      )
    );
  };

  const commitParticipantDietary = async (
    participantId: string | undefined,
    rawValue: string,
    savedValue: string,
    kind: 'member' | 'guest',
    idKey: string
  ): Promise<HostingOverviewDto | null> => {
    if (!occasionId || !participantId) return null;
    if (!isDietaryRestrictionsValid(rawValue)) return null;
    const normalizedNext = normalizeDietaryRestrictions(rawValue);
    const normalizedSaved = normalizeDietaryRestrictions(savedValue);
    if (normalizedNext === normalizedSaved) return null;

    try {
      const updated = await updateParticipantDietaryRestrictions(
        occasionId,
        participantId,
        normalizedNext
      );
      if (kind === 'member') {
        setMembers((prev) =>
          prev.map((m) =>
            m.familyMemberId === idKey
              ? {
                  ...m,
                  dietaryRestrictions: normalizedNext ?? '',
                  savedDietaryRestrictions: normalizedNext ?? '',
                  dietaryError: null,
                }
              : m
          )
        );
      } else {
        setGuests((prev) =>
          prev.map((g) =>
            g.localId === idKey
              ? {
                  ...g,
                  dietaryRestrictions: normalizedNext ?? '',
                  savedDietaryRestrictions: normalizedNext ?? '',
                  dietaryError: null,
                }
              : g
          )
        );
      }
      setExistingOverview(updated);
      return updated;
    } catch (error) {
      const message =
        getHostingErrorMessage(error) ??
        t('hostingHost.dietarySaveError', 'Could not save dietary restrictions. Try again.');
      if (kind === 'member') {
        setMembers((prev) =>
          prev.map((m) => (m.familyMemberId === idKey ? { ...m, dietaryError: message } : m))
        );
      } else {
        setGuests((prev) =>
          prev.map((g) => (g.localId === idKey ? { ...g, dietaryError: message } : g))
        );
      }
      throw error;
    }
  };

  const commitTitleIfDirty = async (): Promise<HostingOverviewDto | null> => {
    if (!occasionId) return null;
    const titleCheck = validateHostingTitle(titleInput);
    if (!titleCheck.ok) {
      setTitleError(titleCheck.error);
      throw new Error('INVALID_TITLE');
    }
    const trimmedCurrent = titleInput.trim();
    const trimmedSaved = savedTitleRef.current.trim();
    if (trimmedCurrent === trimmedSaved) return null;

    const updated = await patchHostingOccasion(occasionId, {
      title: titleCheck.title ?? '',
    });
    savedTitleRef.current = updated.title ?? '';
    setExistingOverview(updated);
    await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    return updated;
  };

  const executeRemoveDish = async (recipeId: string) => {
    if (!occasionId || mutating || savingAction) return;
    setMutating(true);
    setDishError(null);
    try {
      const updated = await removeHostingCandidate(occasionId, recipeId);
      setPendingRemoveDishId(null);
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    } catch (error) {
      setDishError(
        getHostingErrorMessage(error) ??
          t('hostingHost.removeDishError', 'Could not remove this dish. Try again.')
      );
    } finally {
      setMutating(false);
    }
  };

  const handleConfirmPastGuests = async (selected: SelectedPastGuest[], sourceTitle: string) => {
    if (!occasionId) {
      setGuests((prev) => {
        const existingLower = new Set([
          ...members.map((m) => m.displayName.trim().toLowerCase()),
          ...prev.map((g) => g.name.trim().toLowerCase()),
        ]);
        const additions: SetupGuestRow[] = [];
        for (const item of selected) {
          const lowered = item.name.trim().toLowerCase();
          if (existingLower.has(lowered)) continue;
          existingLower.add(lowered);
          additions.push({
            localId: `guest-${Date.now()}-${prev.length + additions.length}`,
            name: item.name,
            dietaryRestrictions: item.dietaryRestrictions ?? '',
            savedDietaryRestrictions: '',
            dietaryRestrictionsFrom: item.dietaryRestrictions ? sourceTitle : null,
            dietaryError: null,
          });
        }
        return [...prev, ...additions];
      });
      setPastGuestsOpen(false);
      return;
    }

    let latestOverview: HostingOverviewDto | null = null;
    for (const item of selected) {
      latestOverview = await addHostingParticipant(occasionId, {
        name: item.name,
        dietaryRestrictions: item.dietaryRestrictions,
      });
    }
    if (latestOverview) {
      applyOverview(latestOverview);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
    }
    setPastGuestsOpen(false);
  };

  const validateAllDietaryFields = (): boolean => {
    let valid = true;
    const msg = t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters');
    setMembers((prev) =>
      prev.map((m) => {
        if (!m.included || isDietaryRestrictionsValid(m.dietaryRestrictions)) return m;
        valid = false;
        return { ...m, dietaryError: msg };
      })
    );
    setGuests((prev) =>
      prev.map((g) => {
        if (isDietaryRestrictionsValid(g.dietaryRestrictions)) return g;
        valid = false;
        return { ...g, dietaryError: msg };
      })
    );
    return valid;
  };

  const persistOccasion = async (action: 'save' | 'addDish') => {
    if (savingAction || mutating) return null;
    const titleCheck = validateHostingTitle(titleInput);
    if (!titleCheck.ok) {
      setTitleError(titleCheck.error);
      return null;
    }
    if (!validateAllDietaryFields()) {
      return null;
    }
    setTitleError(null);
    setSaveError(null);

    if (occasionId && existingOverview) {
      setSavingAction(action);
      try {
        let latest = existingOverview;
        const patchedTitle = await commitTitleIfDirty();
        if (patchedTitle) latest = patchedTitle;

        for (const member of members) {
          if (!member.included) continue;
          const updated = await commitParticipantDietary(
            member.participantId,
            member.dietaryRestrictions,
            member.savedDietaryRestrictions,
            'member',
            member.familyMemberId
          );
          if (updated) latest = updated;
        }
        for (const guest of guests) {
          const updated = await commitParticipantDietary(
            guest.participantId,
            guest.dietaryRestrictions,
            guest.savedDietaryRestrictions,
            'guest',
            guest.localId
          );
          if (updated) latest = updated;
        }
        return latest;
      } catch {
        setSaveError(t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.'));
        return null;
      } finally {
        setSavingAction(null);
      }
    }

    if (!effectiveDate) {
      setSaveError(t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.'));
      return null;
    }

    setSavingAction(action);
    try {
      const displacedPlan = displacedSlot?.plan ?? null;
      const hasDisplacedMeal = displacedPlan?.kind === 'meal';
      const hasDisplacedNonCooking =
        displacedPlan?.kind === 'notCooking' || displacedPlan?.kind === 'mystery';
      const effectiveDisplacedAction = hasDisplacedNonCooking ? 'drop' : displacedAction;

      if (
        displacedSlot &&
        (hasDisplacedMeal || hasDisplacedNonCooking) &&
        !displacedClearedRef.current
      ) {
        if (!effectiveDisplacedAction) {
          setSaveError(t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.'));
          return null;
        }
        if (hasDisplacedMeal) {
          await resolveOccupiedSlot(displacedSlot, effectiveDisplacedAction);
        } else if (displacedSlot.removalToken) {
          await resolveOccupiedSlot(displacedSlot, 'drop');
        } else {
          await removeRecipeFromDay(displacedSlot.date);
        }
        displacedClearedRef.current = true;
      }

      const excludedIds = members.filter((m) => !m.included).map((m) => m.familyMemberId);
      const memberDietary = members
        .filter((m) => m.included && normalizeDietaryRestrictions(m.dietaryRestrictions) !== null)
        .map((m) => ({
          familyMemberId: m.familyMemberId,
          dietaryRestrictions: normalizeDietaryRestrictions(m.dietaryRestrictions),
        }));
      const created = await createHostingOccasion({
        supperDate: String(effectiveDate),
        title: titleCheck.title,
        excludedFamilyMemberIds: excludedIds,
        guests: guests.map((g) => ({
          name: g.name,
          dietaryRestrictions: normalizeDietaryRestrictions(g.dietaryRestrictions),
        })),
        memberDietaryRestrictions: memberDietary,
        mutationId: createMutationIdRef.current,
      });
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      return created;
    } catch (error) {
      setSaveError(
        (error instanceof Error && error.message) ||
          t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.')
      );
      return null;
    } finally {
      setSavingAction(null);
    }
  };

  const handleSave = async () => {
    const saved = await persistOccasion('save');
    if (!saved) return;
    onSaved(saved);
  };

  const handleAddDish = async () => {
    const saved = await persistOccasion('addDish');
    if (!saved?.id) return;
    const resolvedRef =
      referenceWeekStartDate ?? useWeekStore.getState().calendar?.referenceWeekStartDate ?? null;
    router.push(
      buildHostingAddDishUrl({
        occasionId: String(saved.id),
        returnTo: 'setup',
        weekOffset,
        referenceWeekStartDate: resolvedRef,
      })
    );
  };

  const pending = Boolean(savingAction) || mutating;
  const displacedPlan = !occasionId ? (displacedSlot?.plan ?? null) : null;
  const isDisplacedMeal = displacedPlan?.kind === 'meal';
  const isDisplacedNonCooking =
    displacedPlan?.kind === 'notCooking' || displacedPlan?.kind === 'mystery';
  const missingDisplacedChoice = isDisplacedMeal && displacedAction === null;
  const showFooter = !loading && !loadError;

  return {
    nameInputId,
    nameErrorId,
    guestInputId,
    guestErrorId,
    setReloadSeq,
    titleInput,
    setTitleInput,
    titleError,
    setTitleError,
    members,
    guests,
    guestDraft,
    setGuestDraft,
    guestError,
    setGuestError,
    existingOverview,
    savingAction,
    mutating,
    saveError,
    setSaveError,
    dishError,
    pendingRemoveDishId,
    setPendingRemoveDishId,
    pastGuestsOpen,
    setPastGuestsOpen,
    expandedDietaryKeys,
    displacedAction,
    setDisplacedAction,
    expandDietaryField,
    loading,
    loadError,
    effectiveDate,
    dateLabel,
    shortlist,
    isChosen,
    existingNamesForPastGuests,
    handleAddGuest,
    handleToggleMember,
    handleRemoveGuest,
    handleMemberDietaryChange,
    handleGuestDietaryChange,
    commitParticipantDietary,
    commitTitleIfDirty,
    executeRemoveDish,
    handleConfirmPastGuests,
    handleSave,
    handleAddDish,
    pending,
    displacedPlan,
    isDisplacedMeal,
    isDisplacedNonCooking,
    missingDisplacedChoice,
    showFooter,
  };
}
