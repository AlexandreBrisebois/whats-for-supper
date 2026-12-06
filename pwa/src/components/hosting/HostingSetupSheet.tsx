'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, History, Plus, Trash2, UserPlus } from 'lucide-react';
import {
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from '@/components/hosting/HostingDietaryRestrictionsField';
import { HostingFullScreenShell } from '@/components/hosting/HostingFullScreenShell';
import {
  HostingPastGuestsSheet,
  type SelectedPastGuest,
} from '@/components/hosting/HostingPastGuestsSheet';
import { formatMealDishLine } from '@/components/recipes/addOrReplace';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { removeRecipeFromDay } from '@/lib/api/planner';
import { nonCookingLabel } from '@/lib/planner/nonCooking';
import { resolveOccupiedSlot, type PlannerSlot } from '@/lib/planner/slotAssignment';
import {
  addHostingParticipant,
  createHostingOccasion,
  displayHostingTitle,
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
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { useWeekStore } from '@/store/weekStore';

interface SetupMemberRow {
  participantId?: string;
  familyMemberId: string;
  displayName: string;
  included: boolean;
  dietaryRestrictions: string;
  savedDietaryRestrictions: string;
  dietaryRestrictionsFrom: string | null;
  dietaryError: string | null;
}

interface SetupGuestRow {
  localId: string;
  participantId?: string;
  name: string;
  dietaryRestrictions: string;
  savedDietaryRestrictions: string;
  dietaryRestrictionsFrom: string | null;
  dietaryError: string | null;
}

export interface HostingSetupSheetProps {
  isOpen: boolean;
  occasionId?: string | null;
  supperDate?: string | null;
  displacedSlot?: PlannerSlot | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
  onClose: () => void;
  onSaved: (overview: HostingOverviewDto) => void;
}

export function buildHostingAddDishUrl(params: {
  occasionId: string;
  returnTo: 'setup' | 'overview';
  weekOffset: number;
  referenceWeekStartDate?: string | null;
}): string {
  const query = new URLSearchParams({
    hostingOccasion: params.occasionId,
    intent: 'addDish',
    returnTo: params.returnTo,
    weekOffset: String(params.weekOffset),
  });
  if (params.referenceWeekStartDate) {
    query.set('referenceWeekStartDate', params.referenceWeekStartDate);
  }
  return `/recipes?${query.toString()}`;
}

export function HostingSetupSheet({
  isOpen,
  occasionId,
  supperDate,
  displacedSlot = null,
  weekOffset,
  referenceWeekStartDate,
  onClose,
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

  return (
    <>
      <HostingFullScreenShell
        title={t('hostingHost.setupEyebrow', "We're hosting")}
        subtitle={dateLabel ? <time dateTime={String(effectiveDate)}>{dateLabel}</time> : undefined}
        onClose={onClose}
        pending={pending}
        childOverlayOpen={pastGuestsOpen}
        panelTestId="hosting-setup-sheet"
        headerTestId="hosting-setup-header"
        closeTestId="hosting-setup-close"
        footerTestId={showFooter ? 'hosting-setup-footer' : undefined}
        zIndexClass="z-[80]"
        footer={
          showFooter ? (
            <div className="space-y-2">
              {saveError && (
                <p
                  role="alert"
                  className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
                >
                  {saveError}
                </p>
              )}
              <button
                type="button"
                onClick={() => void handleSave()}
                disabled={pending || missingDisplacedChoice}
                data-testid="hosting-setup-save"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl bg-hearth-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:opacity-50"
              >
                {savingAction === 'save'
                  ? t('hostingHost.saving', 'Saving…')
                  : t('hostingHost.save', 'Save')}
              </button>
            </div>
          ) : undefined
        }
      >
        {loading ? (
          <div className="py-8 text-center text-sm font-medium text-ink-muted">
            {t('common.loading', 'Loading…')}
          </div>
        ) : loadError ? (
          <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
            <p role="alert" className="text-sm font-medium text-hearth-ink">
              {loadError}
            </p>
            <button
              type="button"
              onClick={() => setReloadSeq((n) => n + 1)}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
            >
              {t('hostingHost.tryAgain', 'Try again')}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {(isDisplacedMeal || isDisplacedNonCooking) && displacedPlan && (
              <div
                data-testid="hosting-setup-displaced"
                className="space-y-2.5 rounded-2xl border border-sunlight-line bg-ochre-50/70 p-3.5"
              >
                {isDisplacedMeal ? (
                  <>
                    <p className="text-xs font-semibold text-ink-body">
                      {tWithVars(
                        'hostingHost.findNewDateDisplacedPrompt',
                        '{{date}} has {{supper}}. What should happen to it?',
                        {
                          date: dateLabel,
                          supper:
                            formatMealDishLine(displacedPlan) ||
                            t('recipes.emptySupper', 'No supper planned'),
                        }
                      )}
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      {(
                        [
                          {
                            id: 'tomorrow',
                            label: t(
                              'hostingHost.findNewDateDisplacedTomorrow',
                              'Move existing supper to tomorrow'
                            ),
                          },
                          {
                            id: 'next_week',
                            label: t(
                              'hostingHost.findNewDateDisplacedNextWeek',
                              'Save for next week'
                            ),
                          },
                          {
                            id: 'drop',
                            label: t('hostingHost.findNewDateDisplacedDrop', 'Clear that supper'),
                          },
                        ] as const
                      ).map((choice) => {
                        const selected = displacedAction === choice.id;
                        return (
                          <button
                            key={choice.id}
                            type="button"
                            disabled={pending}
                            aria-pressed={selected}
                            onClick={() => {
                              setDisplacedAction(choice.id);
                              if (saveError) setSaveError(null);
                            }}
                            data-testid={`hosting-setup-displaced-${choice.id}`}
                            className={cn(
                              'flex min-h-12 w-full items-center justify-between rounded-xl border px-3.5 py-2 text-left text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                              selected
                                ? 'border-garden-fill bg-sage-50 text-garden-ink'
                                : 'border-chrome-line bg-white text-ink-body hover:bg-charcoal-50'
                            )}
                          >
                            <span>{choice.label}</span>
                            {selected && <Check size={15} aria-hidden="true" />}
                          </button>
                        );
                      })}
                    </div>
                  </>
                ) : (
                  <p className="text-xs font-semibold text-ink-body">
                    {displacedPlan.kind === 'mystery'
                      ? tWithVars(
                          'hostingHost.findNewDateMysteryNotice',
                          '{{date}} is a mystery night — moving here will replace it.',
                          { date: dateLabel }
                        )
                      : tWithVars(
                          'hostingHost.findNewDateNoCookNotice',
                          '{{date}} is marked {{plan}} — moving here will replace it.',
                          {
                            date: dateLabel,
                            plan: nonCookingLabel(displacedPlan),
                          }
                        )}
                  </p>
                )}
              </div>
            )}

            <div>
              <label htmlFor={nameInputId} className="block text-xs font-bold text-ink-body">
                {t('hostingHost.nameLabel', 'Name')}
              </label>
              <input
                id={nameInputId}
                type="text"
                value={titleInput}
                onChange={(event) => {
                  setTitleInput(event.target.value);
                  if (titleError) setTitleError(null);
                }}
                onBlur={() => {
                  if (occasionId) {
                    void commitTitleIfDirty().catch(() => {});
                  }
                }}
                placeholder={displayHostingTitle(null)}
                aria-invalid={Boolean(titleError)}
                aria-describedby={titleError ? nameErrorId : undefined}
                data-testid="hosting-setup-name"
                className="mt-1.5 min-h-12 w-full rounded-2xl border border-chrome-line bg-white px-4 text-sm font-medium text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/30"
              />
              {titleError && (
                <p
                  id={nameErrorId}
                  role="alert"
                  className="mt-1.5 text-xs font-semibold text-hearth-ink"
                >
                  {titleError}
                </p>
              )}
            </div>

            <div>
              <h3 className="text-xs font-bold text-ink-body">
                {tWithVars('hostingHost.dishesHeading', 'Menu ideas ({{count}})', {
                  count: shortlist.length,
                })}
              </h3>
              <div className="mt-1.5 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
                {shortlist.map((dish) => {
                  const dishId = String(dish.recipeId);
                  const voteCount = dish.voteCount ?? 0;
                  const confirming = pendingRemoveDishId === dishId;
                  const chosenRecipeId = existingOverview?.chosenRecipeId
                    ? String(existingOverview.chosenRecipeId)
                    : null;
                  const isActiveChosenDish =
                    isChosen && chosenRecipeId !== null && dishId === chosenRecipeId;
                  return (
                    <div key={dishId} className="px-3 py-2.5">
                      <div className="flex items-center gap-3">
                        <RecipeThumb image={dish.heroUrl} size="sm" />
                        <span className="min-w-0 flex-1 break-words text-sm font-bold text-ink-body">
                          {dish.title}
                        </span>
                        {occasionId &&
                          existingOverview?.status !== 'cancelled' &&
                          !isActiveChosenDish && (
                            <button
                              type="button"
                              disabled={mutating || Boolean(savingAction)}
                              onClick={() => {
                                if (voteCount > 0) {
                                  setPendingRemoveDishId(dishId);
                                } else {
                                  void executeRemoveDish(dishId);
                                }
                              }}
                              aria-label={tWithVars(
                                'hostingHost.removeDishAria',
                                'Remove {{title}}',
                                { title: dish.title ?? '' }
                              )}
                              data-testid={`hosting-setup-remove-dish-${dishId}`}
                              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition-colors hover:bg-charcoal-100 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-40"
                            >
                              <Trash2 size={18} aria-hidden="true" />
                            </button>
                          )}
                      </div>
                      {confirming && (
                        <div
                          data-testid={`hosting-setup-remove-dish-confirm-${dishId}`}
                          className="mt-2.5 space-y-2.5 rounded-2xl border border-hearth-line bg-terracotta-50 p-3"
                        >
                          <div>
                            <p className="font-heading text-sm font-extrabold text-ink-body">
                              {tWithVars(
                                'hostingHost.removeDishConfirmTitle',
                                'Remove {{title}}?',
                                { title: dish.title ?? '' }
                              )}
                            </p>
                            <p className="mt-0.5 text-xs font-medium text-ink-muted">
                              {voteCount === 1
                                ? t(
                                    'hostingHost.removeDishVotesOne',
                                    '1 vote on it will be cleared.'
                                  )
                                : tWithVars(
                                    'hostingHost.removeDishVotesMany',
                                    '{{count}} votes on it will be cleared.',
                                    { count: voteCount }
                                  )}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => void executeRemoveDish(dishId)}
                              className="inline-flex min-h-12 flex-1 items-center justify-center rounded-2xl bg-hearth-fill px-3.5 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                            >
                              {t('hostingHost.removeDishConfirm', 'Remove dish')}
                            </button>
                            <button
                              type="button"
                              disabled={mutating}
                              onClick={() => setPendingRemoveDishId(null)}
                              className="inline-flex min-h-12 items-center justify-center rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                            >
                              {t('hostingHost.keepDish', 'Keep it')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
                {existingOverview?.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={() => void handleAddDish()}
                    disabled={Boolean(savingAction) || mutating || missingDisplacedChoice}
                    data-testid="hosting-setup-add-dish"
                    className="flex min-h-12 w-full items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink-body disabled:opacity-50"
                  >
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[10px] border border-dashed border-hearth-line text-hearth-ink">
                      <Plus size={18} aria-hidden="true" />
                    </span>
                    <span className="text-sm font-bold text-hearth-ink">
                      {t('hostingHost.addDish', 'Add a menu idea')}
                    </span>
                  </button>
                )}
              </div>
              {dishError && (
                <p role="alert" className="mt-1.5 text-xs font-semibold text-hearth-ink">
                  {dishError}
                </p>
              )}
            </div>

            {members.length > 0 && (
              <div>
                <h3 className="text-xs font-bold text-ink-body">
                  {t('hostingHost.familyHeading', 'Family')}
                </h3>
                <div className="mt-1.5 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
                  {members.map((member) => (
                    <div key={member.familyMemberId} className="px-3.5 py-2">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={member.included}
                        disabled={mutating || Boolean(savingAction)}
                        onClick={() => void handleToggleMember(member.familyMemberId)}
                        data-testid={`hosting-setup-member-${member.familyMemberId}`}
                        className="flex min-h-12 w-full items-center gap-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-60"
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            'flex h-6 w-6 shrink-0 items-center justify-center rounded-md border',
                            member.included
                              ? 'border-garden-line bg-garden-fill text-white'
                              : 'border-chrome-line bg-white text-transparent'
                          )}
                        >
                          <Check size={14} strokeWidth={3} />
                        </span>
                        <span
                          className={cn(
                            'min-w-0 flex-1 break-words text-sm',
                            member.included
                              ? 'font-bold text-ink-body'
                              : 'font-medium text-ink-muted'
                          )}
                        >
                          {member.displayName}
                        </span>
                      </button>
                      {member.included &&
                        (() => {
                          const dietaryKey = `member:${member.familyMemberId}`;
                          const dietaryTestId = `hosting-dietary-member-${member.familyMemberId}`;
                          const showDietaryInput =
                            Boolean(expandedDietaryKeys[dietaryKey]) ||
                            member.dietaryRestrictions.length > 0 ||
                            Boolean(member.dietaryError);
                          if (!showDietaryInput) {
                            return (
                              <div className="pl-9">
                                <button
                                  type="button"
                                  disabled={mutating || Boolean(savingAction)}
                                  onClick={() => expandDietaryField(dietaryKey, dietaryTestId)}
                                  aria-label={tWithVars(
                                    'hostingHost.addDietaryNoteAria',
                                    'Add dietary note for {{name}}',
                                    { name: member.displayName }
                                  )}
                                  data-testid={`hosting-dietary-toggle-member-${member.familyMemberId}`}
                                  className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-ink-muted transition-colors hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                                >
                                  <Plus size={14} aria-hidden="true" />
                                  <span>{t('hostingHost.addDietaryNote', 'Dietary note')}</span>
                                </button>
                              </div>
                            );
                          }
                          return (
                            <div
                              className="mt-1.5 pb-1 pl-9"
                              onBlur={() => {
                                if (occasionId) {
                                  void commitParticipantDietary(
                                    member.participantId,
                                    member.dietaryRestrictions,
                                    member.savedDietaryRestrictions,
                                    'member',
                                    member.familyMemberId
                                  ).catch(() => {});
                                }
                              }}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter' && occasionId) {
                                  event.preventDefault();
                                  void commitParticipantDietary(
                                    member.participantId,
                                    member.dietaryRestrictions,
                                    member.savedDietaryRestrictions,
                                    'member',
                                    member.familyMemberId
                                  ).catch(() => {});
                                }
                              }}
                            >
                              <HostingDietaryRestrictionsField
                                value={member.dietaryRestrictions}
                                onChange={(next) =>
                                  handleMemberDietaryChange(member.familyMemberId, next)
                                }
                                label={t(
                                  'hostingHost.dietaryLabel',
                                  'Dietary restrictions (optional)'
                                )}
                                placeholder={t(
                                  'hostingHost.dietaryPlaceholder',
                                  'e.g. no peanuts, vegetarian'
                                )}
                                fromLabel={
                                  member.dietaryRestrictionsFrom
                                    ? tWithVars('hostingHost.fromHosting', 'From {{title}}', {
                                        title: member.dietaryRestrictionsFrom,
                                      })
                                    : null
                                }
                                error={member.dietaryError}
                                testId={dietaryTestId}
                              />
                            </div>
                          );
                        })()}
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="text-xs font-bold text-ink-body">
                {tWithVars('hostingHost.guestsHeading', 'Guests ({{count}})', {
                  count: guests.length,
                })}
              </h3>
              <div className="mt-1.5 flex items-stretch gap-2">
                <div className="relative min-w-0 flex-1">
                  <UserPlus
                    size={16}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-icon-affordance"
                  />
                  <input
                    id={guestInputId}
                    type="text"
                    value={guestDraft}
                    onChange={(event) => {
                      setGuestDraft(event.target.value);
                      if (guestError) setGuestError(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        void handleAddGuest();
                      }
                    }}
                    placeholder={t('hostingHost.guestNamePlaceholder', 'Guest name')}
                    aria-label={t('hostingHost.guestNamePlaceholder', 'Guest name')}
                    aria-invalid={Boolean(guestError)}
                    aria-describedby={guestError ? guestErrorId : undefined}
                    data-testid="hosting-setup-guest-input"
                    className="min-h-12 w-full rounded-2xl border border-chrome-line bg-white pl-10 pr-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none focus:ring-2 focus:ring-terracotta/30"
                  />
                </div>
                <button
                  type="button"
                  disabled={mutating || Boolean(savingAction)}
                  onClick={() => void handleAddGuest()}
                  data-testid="hosting-setup-guest-add"
                  className="inline-flex min-h-12 shrink-0 items-center justify-center gap-1 rounded-2xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>{t('hostingHost.addGuest', 'Add')}</span>
                </button>
              </div>
              {guestError && (
                <p
                  id={guestErrorId}
                  role="alert"
                  className="mt-1.5 text-xs font-semibold text-hearth-ink"
                >
                  {guestError}
                </p>
              )}

              <button
                type="button"
                disabled={mutating || Boolean(savingAction)}
                onClick={() => setPastGuestsOpen(true)}
                data-testid="hosting-setup-bring-back-guests"
                className="mt-2 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-garden-line bg-sage-50 px-4 py-2.5 text-sm font-bold text-garden-ink transition-colors hover:bg-sage-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
              >
                <History size={16} aria-hidden="true" />
                <span>{t('hostingHost.bringBackPastGuests', 'Bring back past guests')}</span>
              </button>

              {guests.length > 0 && (
                <ul
                  data-testid="hosting-setup-guest-list"
                  className="mt-2 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white"
                >
                  {guests.map((guest) => (
                    <li key={guest.localId} className="space-y-2 px-3.5 py-2.5">
                      <div className="flex min-h-12 items-center justify-between gap-2">
                        <span className="min-w-0 flex-1 break-words text-sm font-bold text-ink-body">
                          {guest.name}
                        </span>
                        <button
                          type="button"
                          disabled={mutating || Boolean(savingAction)}
                          onClick={() => void handleRemoveGuest(guest)}
                          aria-label={tWithVars('hostingHost.removeGuestAria', 'Remove {{name}}', {
                            name: guest.name,
                          })}
                          className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-icon-affordance transition-colors hover:bg-charcoal-100 hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-40"
                        >
                          <Trash2 size={18} aria-hidden="true" />
                        </button>
                      </div>
                      {(() => {
                        const guestKeyId = guest.participantId ?? guest.localId;
                        const dietaryKey = `guest:${guest.localId}`;
                        const dietaryTestId = `hosting-dietary-guest-${guestKeyId}`;
                        const showDietaryInput =
                          Boolean(expandedDietaryKeys[dietaryKey]) ||
                          guest.dietaryRestrictions.length > 0 ||
                          Boolean(guest.dietaryError);
                        if (!showDietaryInput) {
                          return (
                            <div>
                              <button
                                type="button"
                                disabled={mutating || Boolean(savingAction)}
                                onClick={() => expandDietaryField(dietaryKey, dietaryTestId)}
                                aria-label={tWithVars(
                                  'hostingHost.addDietaryNoteAria',
                                  'Add dietary note for {{name}}',
                                  { name: guest.name }
                                )}
                                data-testid={`hosting-dietary-toggle-guest-${guestKeyId}`}
                                className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-ink-muted transition-colors hover:text-ink-body focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body disabled:opacity-50"
                              >
                                <Plus size={14} aria-hidden="true" />
                                <span>{t('hostingHost.addDietaryNote', 'Dietary note')}</span>
                              </button>
                            </div>
                          );
                        }
                        return (
                          <div
                            onBlur={() => {
                              if (occasionId) {
                                void commitParticipantDietary(
                                  guest.participantId,
                                  guest.dietaryRestrictions,
                                  guest.savedDietaryRestrictions,
                                  'guest',
                                  guest.localId
                                ).catch(() => {});
                              }
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' && occasionId) {
                                event.preventDefault();
                                void commitParticipantDietary(
                                  guest.participantId,
                                  guest.dietaryRestrictions,
                                  guest.savedDietaryRestrictions,
                                  'guest',
                                  guest.localId
                                ).catch(() => {});
                              }
                            }}
                          >
                            <HostingDietaryRestrictionsField
                              value={guest.dietaryRestrictions}
                              onChange={(next) => handleGuestDietaryChange(guest.localId, next)}
                              label={t(
                                'hostingHost.dietaryLabel',
                                'Dietary restrictions (optional)'
                              )}
                              placeholder={t(
                                'hostingHost.dietaryPlaceholder',
                                'e.g. no peanuts, vegetarian'
                              )}
                              fromLabel={
                                guest.dietaryRestrictionsFrom
                                  ? tWithVars('hostingHost.fromHosting', 'From {{title}}', {
                                      title: guest.dietaryRestrictionsFrom,
                                    })
                                  : null
                              }
                              error={guest.dietaryError}
                              testId={dietaryTestId}
                            />
                          </div>
                        );
                      })()}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}
      </HostingFullScreenShell>

      <HostingPastGuestsSheet
        isOpen={pastGuestsOpen}
        excludeOccasionId={occasionId ?? null}
        existingNames={existingNamesForPastGuests}
        onClose={() => setPastGuestsOpen(false)}
        onConfirm={handleConfirmPastGuests}
      />
    </>
  );
}
