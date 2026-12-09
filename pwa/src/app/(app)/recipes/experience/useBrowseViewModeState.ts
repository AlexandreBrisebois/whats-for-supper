'use client';

import { useEffect, useState } from 'react';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useFamilyStore } from '@/store/familyStore';
import type { BrowseSortMode, BrowseViewMode } from './recipesSearchHelpers';

/**
 * Tracks the active family member's browse view mode and sort mode with
 * optimistic per-member overrides.
 */
export function useBrowseViewModeState() {
  const bootstrapStatus = useShellBootstrapStore((state) => state.status);
  const { familyMembers, selectedFamilyMemberId, loadFamilyMembers, updateMemberPreferences } =
    useFamilyStore();
  const gotoMembershipVersion = useFamilyStore((state) => state.gotoMembershipVersion);
  const selectedMember = familyMembers.find((member) => member.id === selectedFamilyMemberId);
  const savedBrowseViewMode: BrowseViewMode =
    selectedMember?.browseViewMode === 'stack' ? 'stack' : 'list';
  const savedBrowseSortMode: BrowseSortMode =
    selectedMember?.browseSortMode === 'smart' ? 'smart' : 'alphabetical';
  const [browseViewModeOverride, setBrowseViewModeOverride] = useState<{
    memberId: string | null;
    mode: BrowseViewMode;
  } | null>(null);
  const [browseSortModeOverride, setBrowseSortModeOverride] = useState<{
    memberId: string | null;
    mode: BrowseSortMode;
  } | null>(null);
  const browseViewMode: BrowseViewMode =
    browseViewModeOverride?.memberId === selectedFamilyMemberId
      ? browseViewModeOverride.mode
      : savedBrowseViewMode;
  const browseSortMode: BrowseSortMode =
    browseSortModeOverride?.memberId === selectedFamilyMemberId
      ? browseSortModeOverride.mode
      : savedBrowseSortMode;

  useEffect(() => {
    if (bootstrapStatus === 'loading') return;
    if (selectedFamilyMemberId && familyMembers.length === 0) {
      void loadFamilyMembers();
    }
  }, [bootstrapStatus, familyMembers.length, loadFamilyMembers, selectedFamilyMemberId]);

  return {
    browseViewMode,
    browseSortMode,
    selectedFamilyMemberId,
    gotoMembershipVersion,
    setBrowseViewModeOverride,
    setBrowseSortModeOverride,
    updateMemberPreferences,
  };
}
