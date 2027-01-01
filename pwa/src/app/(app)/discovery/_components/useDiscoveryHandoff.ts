'use client';

import { useCallback, useMemo, useRef, useState, type MutableRefObject } from 'react';
import {
  clearHandoffLock,
  setHandoffLock,
  useHandoffLock,
  usePassThePhoneEnabled,
  waitForPendingVotes,
} from '@/lib/discovery/passThePhone';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useUiStore } from '@/store/uiStore';
import { useLocale } from '@/components/common/LocaleProvider';
import { tWithVars } from '@/locales';
import type { FamilyMember } from '@/types/domain';

interface UseDiscoveryHandoffOptions {
  familyMembers: FamilyMember[];
  selectedMember: FamilyMember | null;
  selectedFamilyMemberId: string | null;
  selectFamilyMember: (id: string | null) => Promise<void>;
  fetchGenerationRef: MutableRefObject<number>;
  isMountedRef: MutableRefObject<boolean>;
  prevMemberIdRef: MutableRefObject<string | null>;
  quickVotesCheckInOpen: boolean;
  hasRecipes: boolean;
  onCancelReset: () => void;
  onSameMemberReset: () => void;
}

export function useDiscoveryHandoff({
  familyMembers,
  selectedMember,
  selectedFamilyMemberId,
  selectFamilyMember,
  fetchGenerationRef,
  isMountedRef,
  prevMemberIdRef,
  quickVotesCheckInOpen,
  hasRecipes,
  onCancelReset,
  onSameMemberReset,
}: UseDiscoveryHandoffOptions) {
  const { locale } = useLocale();
  const passThePhoneEnabled = usePassThePhoneEnabled();
  const handoffLock = useHandoffLock();
  const isCurtainPending = Boolean(handoffLock?.pendingTargetMemberId);
  const isLockedTurn = Boolean(handoffLock && !isCurtainPending);
  const [handoffReturnError, setHandoffReturnError] = useState(false);
  const isReturningRef = useRef(false);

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

  const returnToOrigin = useCallback(async () => {
    if (!handoffLock || isReturningRef.current) return;
    isReturningRef.current = true;
    setHandoffReturnError(false);
    const originMember = familyMembers.find(
      (m) => m.id.toLowerCase() === handoffLock.originMemberId.toLowerCase()
    );
    const originName = originMember?.name ?? '';
    const activeName = handoffLock.participantName || selectedMember?.name || '';
    try {
      await waitForPendingVotes();
      if (!isMountedRef.current) return;
      if (handoffLock.returnToCheckIn) {
        useDiscoveryStore.getState().setRestoreQuickVotesCheckIn(true);
      }
      fetchGenerationRef.current += 1;
      await selectFamilyMember(handoffLock.originMemberId);
      if (!isMountedRef.current) return;
      useDiscoveryStore.getState().setStack([]);
      useDiscoveryStore.getState().setHandoffTurnCompleted(false);
      clearHandoffLock();
      useUiStore.getState().addToast({
        type: 'success',
        message: tWithVars(
          'discovery.passThePhone.welcomeBackToast',
          "Welcome back, {{origin}} — {{participant}}'s votes are saved.",
          { origin: originName, participant: activeName },
          locale
        ),
      });
    } catch {
      useDiscoveryStore.getState().setRestoreQuickVotesCheckIn(false);
      if (isMountedRef.current) {
        setHandoffReturnError(true);
      }
    } finally {
      isReturningRef.current = false;
    }
  }, [
    handoffLock,
    familyMembers,
    selectedMember,
    isMountedRef,
    fetchGenerationRef,
    selectFamilyMember,
    locale,
  ]);

  const handleSelectHandoffTarget = useCallback(
    (targetMember: { id: string; name: string }) => {
      if (
        isLockedTurn &&
        handoffLock &&
        targetMember.id.toLowerCase() === handoffLock.originMemberId.toLowerCase()
      ) {
        void returnToOrigin();
        return;
      }

      setHandoffReturnError(false);

      if (isLockedTurn && handoffLock) {
        setHandoffLock({
          originMemberId: handoffLock.originMemberId,
          participantName: targetMember.name,
          pendingTargetMemberId: targetMember.id,
          previousParticipantName: handoffLock.participantName,
          ...(handoffLock.returnToCheckIn ? { returnToCheckIn: true } : {}),
        });
        return;
      }

      const originId = selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      const leavingCheckIn = quickVotesCheckInOpen && hasRecipes;
      setHandoffLock({
        originMemberId: originId,
        participantName: targetMember.name,
        pendingTargetMemberId: targetMember.id,
        ...(leavingCheckIn ? { returnToCheckIn: true } : {}),
      });
    },
    [
      isLockedTurn,
      handoffLock,
      returnToOrigin,
      selectedMember,
      selectedFamilyMemberId,
      quickVotesCheckInOpen,
      hasRecipes,
    ]
  );

  const handleCancelHandoffTarget = useCallback(() => {
    setHandoffReturnError(false);
    if (handoffLock?.previousParticipantName) {
      setHandoffLock({
        originMemberId: handoffLock.originMemberId,
        participantName: handoffLock.previousParticipantName,
        ...(handoffLock.returnToCheckIn ? { returnToCheckIn: true } : {}),
      });
      return;
    }
    onCancelReset();
    useDiscoveryStore.getState().setHandoffTurnCompleted(false);
    clearHandoffLock();
  }, [handoffLock, onCancelReset]);

  const handleConfirmHandoff = useCallback(
    async (targetMember: { id: string; name: string }) => {
      const originId = handoffLock?.originMemberId ?? selectedMember?.id ?? selectedFamilyMemberId;
      if (!originId) return;
      const returnToCheckIn = handoffLock?.returnToCheckIn;
      setHandoffReturnError(false);
      await waitForPendingVotes();
      if (!isMountedRef.current) return;
      fetchGenerationRef.current += 1;
      await selectFamilyMember(targetMember.id);
      if (!isMountedRef.current) return;
      if (prevMemberIdRef.current === targetMember.id) {
        onSameMemberReset();
        useDiscoveryStore.getState().setHandoffTurnCompleted(false);
        useDiscoveryStore.getState().setStack([]);
      }
      setHandoffLock({
        originMemberId: originId,
        participantName: targetMember.name,
        ...(returnToCheckIn ? { returnToCheckIn: true } : {}),
      });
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
    handoffReturnError,
    handleSelectHandoffTarget,
    handleCancelHandoffTarget,
    handleConfirmHandoff,
  };
}
