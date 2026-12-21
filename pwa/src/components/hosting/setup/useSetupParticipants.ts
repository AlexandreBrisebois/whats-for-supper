'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from '@/components/hosting/HostingDietaryRestrictionsField';
import type { SelectedPastGuest } from '@/components/hosting/HostingPastGuestsSheet';
import {
  addHostingParticipant,
  getApiErrorStatus,
  getHostingErrorMessage,
  patchHostingOccasion,
  removeHostingParticipant,
  updateParticipantDietaryRestrictions,
  validateGuestName,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t, tWithVars, type Locale } from '@/locales';
import type { SetupGuestRow, SetupMemberRow } from './types';

function applyDietaryDraft<
  T extends {
    dietaryRestrictions: string;
    savedDietaryRestrictions: string;
    dietaryRestrictionsFrom: string | null;
    dietaryError: string | null;
  },
>(row: T, nextValue: string, locale: Locale): T {
  const tooLong = !isDietaryRestrictionsValid(nextValue);
  return {
    ...row,
    dietaryRestrictions: nextValue,
    dietaryRestrictionsFrom:
      nextValue === row.savedDietaryRestrictions ? row.dietaryRestrictionsFrom : null,
    dietaryError: tooLong
      ? t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters', locale)
      : null,
  };
}

interface UseSetupParticipantsOptions {
  occasionId?: string | null;
  supperDate?: string | null;
  members: SetupMemberRow[];
  setMembers: Dispatch<SetStateAction<SetupMemberRow[]>>;
  guests: SetupGuestRow[];
  setGuests: Dispatch<SetStateAction<SetupGuestRow[]>>;
  guestError: string | null;
  setGuestError: Dispatch<SetStateAction<string | null>>;
  expandedDietaryKeys: Record<string, boolean>;
  setExpandedDietaryKeys: Dispatch<SetStateAction<Record<string, boolean>>>;
  existingOverview: HostingOverviewDto | null;
  setExistingOverview: Dispatch<SetStateAction<HostingOverviewDto | null>>;
  applyOverview: (overview: HostingOverviewDto, resetDrafts?: boolean) => void;
  mutating: boolean;
  setMutating: Dispatch<SetStateAction<boolean>>;
  savingAction: 'save' | 'addDish' | null;
  setSaveError: Dispatch<SetStateAction<string | null>>;
  setPendingRemoveGuestId: Dispatch<SetStateAction<string | null>>;
  onEditSaveStatus?: (status: 'saving' | 'saved' | 'error') => void;
}

export function useSetupParticipants({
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
  onEditSaveStatus,
}: UseSetupParticipantsOptions) {
  const { locale } = useLocale();
  const [guestDraft, setGuestDraft] = useState('');
  const [pastGuestsOpen, setPastGuestsOpen] = useState(false);
  const focusDietaryTestIdRef = useRef<string | null>(null);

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

  const existingNamesForValidation = [
    ...members.filter((m) => m.included).map((m) => m.displayName),
    ...guests.map((g) => g.name),
  ];

  const existingNamesForPastGuests = [
    ...members.map((m) => m.displayName),
    ...guests.map((g) => g.name),
  ];

  const updateParticipantRow = (
    kind: 'member' | 'guest',
    idKey: string,
    updater: <
      T extends {
        dietaryRestrictions: string;
        savedDietaryRestrictions: string;
        dietaryError: string | null;
      },
    >(
      row: T
    ) => T
  ) => {
    if (kind === 'member') {
      setMembers((prev) => prev.map((m) => (m.familyMemberId === idKey ? updater(m) : m)));
    } else {
      setGuests((prev) => prev.map((g) => (g.localId === idKey ? updater(g) : g)));
    }
  };

  const handleAddGuest = async () => {
    if (mutating || savingAction) return;
    const check = validateGuestName(guestDraft, existingNamesForValidation, locale);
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
    onEditSaveStatus?.('saving');
    try {
      const updated = await addHostingParticipant(occasionId, {
        name: check.name,
        dietaryRestrictions: null,
      });
      setGuestDraft('');
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      onEditSaveStatus?.('saved');
    } catch (error) {
      onEditSaveStatus?.('error');
      if (getApiErrorStatus(error) === 409) {
        setGuestError(
          getHostingErrorMessage(error) ??
            tWithVars(
              'hostingHost.guestNameDuplicate',
              '{{name}} is already on the list',
              {
                name: check.name,
              },
              locale
            )
        );
      } else {
        setGuestError(
          getHostingErrorMessage(error) ??
            t('hostingHost.guestModifyError', 'Could not update guest list. Try again.', locale)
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
    onEditSaveStatus?.('saving');
    try {
      const updated = await patchHostingOccasion(occasionId, {
        toggleFamilyMemberId: familyMemberId,
        included: !current.included,
      });
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      onEditSaveStatus?.('saved');
    } catch (error) {
      onEditSaveStatus?.('error');
      setSaveError(
        getHostingErrorMessage(error) ??
          t('hostingHost.guestModifyError', 'Could not update guest list. Try again.', locale)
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
    onEditSaveStatus?.('saving');
    try {
      const updated = await removeHostingParticipant(occasionId, guest.participantId);
      setPendingRemoveGuestId(null);
      applyOverview(updated);
      await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
      onEditSaveStatus?.('saved');
    } catch (error) {
      onEditSaveStatus?.('error');
      setSaveError(
        getHostingErrorMessage(error) ??
          t('hostingHost.guestModifyError', 'Could not update guest list. Try again.', locale)
      );
    } finally {
      setMutating(false);
    }
  };

  const handleMemberDietaryChange = (familyMemberId: string, nextValue: string) => {
    setMembers((prev) =>
      prev.map((m) =>
        m.familyMemberId === familyMemberId ? applyDietaryDraft(m, nextValue, locale) : m
      )
    );
  };

  const handleGuestDietaryChange = (localId: string, nextValue: string) => {
    setGuests((prev) =>
      prev.map((g) => (g.localId === localId ? applyDietaryDraft(g, nextValue, locale) : g))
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

    onEditSaveStatus?.('saving');
    try {
      const updated = await updateParticipantDietaryRestrictions(
        occasionId,
        participantId,
        normalizedNext
      );
      updateParticipantRow(kind, idKey, (row) => ({
        ...row,
        dietaryRestrictions: normalizedNext ?? '',
        savedDietaryRestrictions: normalizedNext ?? '',
        dietaryError: null,
      }));
      setExistingOverview(updated);
      onEditSaveStatus?.('saved');
      return updated;
    } catch (error) {
      onEditSaveStatus?.('error');
      const message =
        getHostingErrorMessage(error) ??
        t(
          'hostingHost.dietarySaveError',
          'Could not save dietary restrictions. Try again.',
          locale
        );
      updateParticipantRow(kind, idKey, (row) => ({
        ...row,
        dietaryError: message,
      }));
      throw error;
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

    if (mutating || savingAction) return;
    setMutating(true);
    setSaveError(null);
    setGuestError(null);
    onEditSaveStatus?.('saving');
    let latestOverview: HostingOverviewDto | null = null;
    try {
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
      onEditSaveStatus?.('saved');
    } catch (error) {
      onEditSaveStatus?.('error');
      if (latestOverview) {
        applyOverview(latestOverview);
        try {
          await syncHostingWeek([supperDate, existingOverview?.supperDate], occasionId);
        } catch {}
      }
      const message =
        getHostingErrorMessage(error) ??
        t('hostingHost.guestModifyError', 'Could not update guest list. Try again.', locale);
      setSaveError(message);
      setGuestError(message);
    } finally {
      setMutating(false);
    }
  };

  const validateAllDietaryFields = (): boolean => {
    let valid = true;
    const msg = t(
      'hostingHost.dietaryTooLong',
      'Keep dietary restrictions under 200 characters',
      locale
    );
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

  return {
    guestDraft,
    setGuestDraft,
    guestError,
    setGuestError,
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
  };
}
