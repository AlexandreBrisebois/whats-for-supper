'use client';

import { useId, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import { normalizeDietaryRestrictions } from '@/components/hosting/HostingDietaryRestrictionsField';
import {
  createHostingOccasion,
  formatHostingShortDate,
  getHostingErrorMessage,
  patchHostingOccasion,
  removeHostingCandidate,
  validateHostingTitle,
  type HostingOverviewDto,
  type MoveHostingDateDisplacedInput,
} from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t } from '@/locales';
import { useWeekStore } from '@/store/weekStore';
import {
  buildHostingAddDishUrl,
  type HostingSetupSheetProps,
  type SetupGuestRow,
  type SetupMemberRow,
} from './types';
import { useHostingSetupLoader } from './useHostingSetupLoader';
import { useSetupParticipants } from './useSetupParticipants';

export function useHostingSetupController({
  isOpen,
  occasionId,
  supperDate,
  displacedSlot = null,
  weekOffset,
  referenceWeekStartDate,
  onSaved,
}: HostingSetupSheetProps) {
  const { locale } = useLocale();
  const router = useRouter();
  const nameInputId = useId();
  const nameErrorId = useId();
  const guestInputId = useId();
  const guestErrorId = useId();

  const [titleInput, setTitleInput] = useState('');
  const [titleError, setTitleError] = useState<string | null>(null);
  const [members, setMembers] = useState<SetupMemberRow[]>([]);
  const [guests, setGuests] = useState<SetupGuestRow[]>([]);
  const [guestError, setGuestError] = useState<string | null>(null);

  const [savingAction, setSavingAction] = useState<'save' | 'addDish' | null>(null);
  const [mutating, setMutating] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [dishError, setDishError] = useState<string | null>(null);
  const [pendingRemoveDishId, setPendingRemoveDishId] = useState<string | null>(null);
  const [pendingRemoveGuestId, setPendingRemoveGuestId] = useState<string | null>(null);
  const [editSaveStatus, setEditSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>(
    'idle'
  );
  const [expandedDietaryKeys, setExpandedDietaryKeys] = useState<Record<string, boolean>>({});
  const [displacedAction, setDisplacedAction] = useState<'tomorrow' | 'next_week' | 'drop' | null>(
    null
  );

  const resetDrafts = (serverTitle: string) => {
    setTitleInput(serverTitle);
    setTitleError(null);
    setGuestError(null);
    setSaveError(null);
    setDishError(null);
    setPendingRemoveDishId(null);
    setPendingRemoveGuestId(null);
    setEditSaveStatus('idle');
    setExpandedDietaryKeys({});
  };

  const {
    setReloadSeq,
    loading,
    loadError,
    existingOverview,
    setExistingOverview,
    applyOverview,
    savedTitleRef,
    createMutationIdRef,
  } = useHostingSetupLoader({
    isOpen,
    occasionId,
    supperDate,
    setMembers,
    setGuests,
    resetDrafts,
    setDisplacedAction,
  });

  const {
    guestDraft,
    setGuestDraft,
    pastGuestsOpen,
    setPastGuestsOpen,
    expandDietaryField,
    existingNamesForPastGuests,
    handleAddGuest,
    handleToggleMember,
    handleRemoveGuest,
    handleMemberDietaryChange,
    handleGuestDietaryChange,
    commitParticipantDietary,
    handleConfirmPastGuests,
    validateAllDietaryFields,
  } = useSetupParticipants({
    occasionId,
    supperDate,
    members,
    setMembers,
    guests,
    setGuests,
    guestError,
    setGuestError,
    expandedDietaryKeys,
    setExpandedDietaryKeys,
    existingOverview,
    setExistingOverview,
    applyOverview,
    mutating,
    setMutating,
    savingAction,
    setSaveError,
    setPendingRemoveGuestId,
    onEditSaveStatus: occasionId ? setEditSaveStatus : undefined,
  });

  const effectiveDate = existingOverview?.supperDate ?? supperDate ?? '';
  const dateLabel = useMemo(
    () => formatHostingShortDate(effectiveDate, locale),
    [effectiveDate, locale]
  );
  const shortlist = existingOverview?.shortlist ?? [];
  const isChosen = existingOverview?.status === 'chosen';

  if (!isOpen) return null;

  const commitTitleIfDirty = async (): Promise<HostingOverviewDto | null> => {
    if (!occasionId) return null;
    const titleCheck = validateHostingTitle(titleInput, locale);
    if (!titleCheck.ok) {
      setTitleError(titleCheck.error);
      throw new Error('INVALID_TITLE');
    }
    const trimmedCurrent = titleInput.trim();
    const trimmedSaved = savedTitleRef.current.trim();
    if (trimmedCurrent === trimmedSaved) return null;

    setEditSaveStatus('saving');
    try {
      const updated = await patchHostingOccasion(occasionId, {
        title: titleCheck.title ?? '',
      });
      savedTitleRef.current = updated.title ?? '';
      setExistingOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      setEditSaveStatus('saved');
      return updated;
    } catch (error) {
      setTitleError(
        getHostingErrorMessage(error) ??
          t('hostingHost.titleSaveError', 'Could not save name. Try again.', locale)
      );
      setEditSaveStatus('error');
      throw error;
    }
  };

  const executeRemoveDish = async (recipeId: string) => {
    if (!occasionId || mutating || savingAction) return;
    setMutating(true);
    setDishError(null);
    setEditSaveStatus('saving');
    try {
      const updated = await removeHostingCandidate(occasionId, recipeId);
      setPendingRemoveDishId(null);
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      setEditSaveStatus('saved');
    } catch (error) {
      setEditSaveStatus('error');
      setDishError(
        getHostingErrorMessage(error) ??
          t('hostingHost.removeDishError', 'Could not remove this dish. Try again.', locale)
      );
    } finally {
      setMutating(false);
    }
  };

  const persistOccasion = async (action: 'save' | 'addDish') => {
    if (savingAction || mutating) return null;
    const titleCheck = validateHostingTitle(titleInput, locale);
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
        setSaveError(
          t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.', locale)
        );
        return null;
      } finally {
        setSavingAction(null);
      }
    }

    if (!effectiveDate) {
      setSaveError(
        t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.', locale)
      );
      return null;
    }

    setSavingAction(action);
    try {
      const displacedPlan = displacedSlot?.plan ?? null;
      const hasDisplacedMeal = displacedPlan?.kind === 'meal';
      const hasDisplacedNonCooking =
        displacedPlan?.kind === 'notCooking' || displacedPlan?.kind === 'mystery';
      const effectiveDisplacedAction = hasDisplacedNonCooking ? 'drop' : displacedAction;
      let displacedPayload: MoveHostingDateDisplacedInput | undefined;

      if (displacedSlot && (hasDisplacedMeal || hasDisplacedNonCooking)) {
        if (!effectiveDisplacedAction) {
          setSaveError(
            t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.', locale)
          );
          return null;
        }
        displacedPayload = {
          action: effectiveDisplacedAction,
          ...(displacedSlot.removalToken ? { expectedPlanToken: displacedSlot.removalToken } : {}),
        };
      }

      const excludedIds = members.filter((m) => !m.included).map((m) => m.familyMemberId);
      const memberDietary = members
        .filter((m) => m.included && normalizeDietaryRestrictions(m.dietaryRestrictions) !== null)
        .map((m) => ({
          familyMemberId: m.familyMemberId,
          dietaryRestrictions: normalizeDietaryRestrictions(m.dietaryRestrictions),
        }));
      const resolvedRef =
        referenceWeekStartDate ??
        displacedSlot?.referenceWeekStartDate ??
        useWeekStore.getState().calendar?.referenceWeekStartDate ??
        null;
      const created = await createHostingOccasion(
        {
          supperDate: String(effectiveDate),
          title: titleCheck.title,
          excludedFamilyMemberIds: excludedIds,
          guests: guests.map((g) => ({
            name: g.name,
            dietaryRestrictions: normalizeDietaryRestrictions(g.dietaryRestrictions),
          })),
          memberDietaryRestrictions: memberDietary,
          ...(displacedPayload ? { displaced: displacedPayload } : {}),
          mutationId: createMutationIdRef.current,
        },
        resolvedRef
      );
      await syncHostingWeek(
        [supperDate, existingOverview?.supperDate, created.supperDate],
        occasionId
      );
      return created;
    } catch (error) {
      setSaveError(
        getHostingErrorMessage(error) ??
          t('hostingHost.setupSaveError', 'Could not save this occasion. Try again.', locale)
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
    pendingRemoveGuestId,
    setPendingRemoveGuestId,
    editSaveStatus,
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
