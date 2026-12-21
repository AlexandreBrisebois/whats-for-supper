'use client';

import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  getHostingOverview,
  getHostingSetupDefaults,
  newHostingMutationId,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { t } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import type { SetupGuestRow, SetupMemberRow } from './types';

function mapFallbackMembers(familyMembers: Array<{ id: string; name: string }>): SetupMemberRow[] {
  return familyMembers.map((m) => ({
    familyMemberId: m.id,
    displayName: m.name,
    included: true,
    dietaryRestrictions: '',
    savedDietaryRestrictions: '',
    dietaryRestrictionsFrom: null,
    dietaryError: null,
  }));
}

interface UseHostingSetupLoaderOptions {
  isOpen: boolean;
  occasionId?: string | null;
  supperDate?: string | null;
  setMembers: Dispatch<SetStateAction<SetupMemberRow[]>>;
  setGuests: Dispatch<SetStateAction<SetupGuestRow[]>>;
  resetDrafts: (serverTitle: string) => void;
  setDisplacedAction: Dispatch<SetStateAction<'tomorrow' | 'next_week' | 'drop' | null>>;
}

export function useHostingSetupLoader({
  isOpen,
  occasionId,
  supperDate,
  setMembers,
  setGuests,
  resetDrafts,
  setDisplacedAction,
}: UseHostingSetupLoaderOptions) {
  const { locale } = useLocale();
  const [reloadSeq, setReloadSeq] = useState(0);
  const expectedKey = isOpen ? `${occasionId ?? 'new'}:${supperDate ?? ''}:${reloadSeq}` : '';
  const [settledState, setSettledState] = useState<{ key: string; loadError: string | null }>({
    key: '',
    loadError: null,
  });
  const [existingOverview, setExistingOverview] = useState<HostingOverviewDto | null>(null);

  const createMutationIdRef = useRef<string>(newHostingMutationId());
  const savedTitleRef = useRef<string>('');

  const applyOverview = (overview: HostingOverviewDto, shouldResetDrafts = false) => {
    setExistingOverview(overview);
    const serverTitle = overview.title ?? '';
    savedTitleRef.current = serverTitle;
    if (shouldResetDrafts) {
      resetDrafts(serverTitle);
    }

    const participants = overview.participants ?? [];
    setMembers((prevMembers) =>
      participants
        .filter((p) => p.kind === 'household' && p.familyMemberId)
        .map((p) => {
          const fmId = String(p.familyMemberId);
          const prev = shouldResetDrafts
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
          const prev = shouldResetDrafts
            ? undefined
            : prevGuests.find((item) => item.participantId === pid || item.localId === localId);
          const serverDietary = p.dietaryRestrictions ?? '';
          const keepLocalDraft = prev && prev.dietaryRestrictions !== prev.savedDietaryRestrictions;
          return {
            localId,
            participantId: pid,
            name: p.displayName ?? '',
            hasVoted: p.status === 'voted',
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
            loadError: t('hostingHost.setupLoadError', 'Could not load hosting details.', locale),
          });
        });
    } else {
      createMutationIdRef.current = newHostingMutationId();
      savedTitleRef.current = '';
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
              : mapFallbackMembers(fallbackMembers);
          setExistingOverview(null);
          resetDrafts('');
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
            resetDrafts('');
            setDisplacedAction(null);
            setGuests([]);
            setMembers(mapFallbackMembers(fallbackMembers));
            setSettledState({ key, loadError: null });
            return;
          }
          setSettledState({
            key,
            loadError: t('hostingHost.setupLoadError', 'Could not load hosting details.', locale),
          });
        });
    }

    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, occasionId, expectedKey]);

  const loading = Boolean(isOpen && settledState.key !== expectedKey);
  const loadError = settledState.key === expectedKey ? settledState.loadError : null;

  return {
    setReloadSeq,
    loading,
    loadError,
    existingOverview,
    setExistingOverview,
    applyOverview,
    savedTitleRef,
    createMutationIdRef,
  };
}
