'use client';

import { useCallback, useMemo, type MutableRefObject } from 'react';
import {
  clearHandoffLock,
  setHandoffLock,
  useHandoffLock,
  usePassThePhoneEnabled,
  waitForPendingVotes,
} from '@/lib/discovery/passThePhone';
import { useDiscoveryStore } from '@/store/discoveryStore';
import type { FamilyMember } from '@/types/domain';

interface UseDiscoveryHandoffOptions {
  familyMembers: FamilyMember[];
  selectedMember: FamilyMember | null;
  selectedFamilyMemberId: string | null;
  selectFamilyMember: (id: string | null) => Promise<void>;
  fetchGenerationRef: MutableRefObject<number>;
  isMountedRef: MutableRefObject<boolean>;
  prevMemberIdRef: MutableRefObject<string | null>;
  onCancelReset: () => void;
  onSameMemberReset: () => void;
}

/**
 * Manages Pass-the-Phone handoff state, participant selection, and turn confirmation
 * without racing against the member-switch stack reload effect.
 */
export function useDiscoveryHandoff({
  familyMembers,
  selectedMember,
  selectedFamilyMemberId,
  selectFamilyMember,
  fetchGenerationRef,
  isMountedRef,
  prevMemberIdRef,
  onCancelReset,
  onSameMemberReset,
}: UseDiscoveryHandoffOptions) {
  const passThePhoneEnabled = usePassThePhoneEnabled();
  const handoffLock = useHandoffLock();
  const isCurtainPending = Boolean(handoffLock?.pendingTargetMemberId);
  const isLockedTurn = Boolean(handoffLock && !isCurtainPending);
  const pendingCurtainTarget = useMemo(
    () =>
      handoffLock?.pendingTargetMemberId
        ? { id: handoffLock.pendingTargetMemberId, name: handoffLock.participantName }
        : null,
    [handoffLock]
  );

  const otherMembers = useMemo(() => {
    const activeId = (selectedMember?.id ?? selectedFamilyMemberId ?? '').toLowerCase();
    return (familyMembers ?? []).filter((m) => m.id.toLowerCase() !== activeId);
  }, [familyMembers, selectedMember, selectedFamilyMemberId]);

  const currentMember = useMemo(() => {
    if (selectedMember) return selectedMember;
    if (selectedFamilyMemberId) return { id: selectedFamilyMemberId, name: '' };
    return null;
  }, [selectedMember, selectedFamilyMemberId]);

  const handleSelectHandoffTarget = useCallback(
    (targetMember: { id: string; name: string }) => {
      const originId = selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      setHandoffLock({
        originMemberId: originId,
        participantName: targetMember.name,
        pendingTargetMemberId: targetMember.id,
      });
    },
    [selectedMember, selectedFamilyMemberId]
  );

  const handleCancelHandoffTarget = useCallback(() => {
    onCancelReset();
    useDiscoveryStore.getState().setHandoffTurnCompleted(false);
    clearHandoffLock();
  }, [onCancelReset]);

  const handleConfirmHandoff = useCallback(
    async (targetMember: { id: string; name: string }) => {
      const originId = handoffLock?.originMemberId ?? selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      await waitForPendingVotes();
      if (!isMountedRef.current) return;
      fetchGenerationRef.current += 1;
      await selectFamilyMember(targetMember.id);
      if (!isMountedRef.current) return;
      // Avoid double-resetting turn state when the selectedFamilyMemberId effect will run.
      if (prevMemberIdRef.current === targetMember.id) {
        onSameMemberReset();
        useDiscoveryStore.getState().setHandoffTurnCompleted(false);
        useDiscoveryStore.getState().setStack([]);
      }
      setHandoffLock({ originMemberId: originId, participantName: targetMember.name });
    },
    [
      handoffLock,
      selectedMember,
      selectedFamilyMemberId,
      selectFamilyMember,
      fetchGenerationRef,
      isMountedRef,
      prevMemberIdRef,
      onSameMemberReset,
    ]
  );

  return {
    passThePhoneEnabled,
    handoffLock,
    isCurtainPending,
    isLockedTurn,
    pendingCurtainTarget,
    otherMembers,
    currentMember,
    handleSelectHandoffTarget,
    handleCancelHandoffTarget,
    handleConfirmHandoff,
  };
}
