'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import { SuccessCard } from '@/components/ui/SuccessCard';
import { usePlannerStore } from '@/store/plannerStore';
import { useUiStore } from '@/store/uiStore';
import {
  clearHandoffLock,
  waitForPendingVotes,
  type useHandoffLock,
} from '@/lib/discovery/passThePhone';
import { t, tWithVars } from '@/locales';

interface DiscoveryConvergedViewProps {
  weekStartDate: string;
  handoffLock: ReturnType<typeof useHandoffLock>;
  familyMembers: Array<{ id: string; name: string }> | undefined;
  currentMemberName: string;
  selectFamilyMember: (id: string) => Promise<void>;
}

export function DiscoveryConvergedView({
  weekStartDate,
  handoffLock,
  familyMembers,
  currentMemberName,
  selectFamilyMember,
}: DiscoveryConvergedViewProps) {
  const router = useRouter();
  const { locale } = useLocale();
  const [isReturningFromConverged, setIsReturningFromConverged] = useState(false);
  const [convergedReturnError, setConvergedReturnError] = useState(false);

  const originMember = handoffLock
    ? (familyMembers ?? []).find(
        (m) => m.id.toLowerCase() === handoffLock.originMemberId.toLowerCase()
      )
    : null;
  const originName = originMember?.name ?? '';
  const participantName = handoffLock?.participantName ?? currentMemberName;

  const handleConvergedAction = async () => {
    if (handoffLock) {
      if (isReturningFromConverged) return;
      setIsReturningFromConverged(true);
      setConvergedReturnError(false);
      try {
        await waitForPendingVotes();
        await selectFamilyMember(handoffLock.originMemberId);
        clearHandoffLock();
        useUiStore.getState().addToast({
          type: 'success',
          message: tWithVars(
            'discovery.passThePhone.welcomeBackToast',
            "Welcome back, {{origin}} — {{participant}}'s votes are saved.",
            { origin: originName, participant: participantName },
            locale
          ),
        });
      } catch {
        setConvergedReturnError(true);
        setIsReturningFromConverged(false);
        return;
      }
      setIsReturningFromConverged(false);
    }
    const params = new URLSearchParams({
      weekOffset: '0',
      referenceWeekStartDate: weekStartDate,
    });
    usePlannerStore.getState().setActiveTab('planner');
    router.push(`/planner?${params.toString()}`);
  };

  const actionLabel = handoffLock
    ? isReturningFromConverged
      ? tWithVars(
          'discovery.passThePhone.returningBusy',
          'Returning to {{name}}…',
          {
            name: originName,
          },
          locale
        )
      : convergedReturnError
        ? t('discovery.passThePhone.tryAgain', 'Try again', locale)
        : tWithVars(
            'discovery.passThePhone.convergedReturnAction',
            'Back to {{name}} & see matches',
            { name: originName },
            locale
          )
    : t('discovery.seeMatches', 'See your matches', locale);

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="discovery-converged"
      className="flex flex-1 items-center justify-center px-6 py-8"
    >
      <div className="w-full max-w-sm">
        <SuccessCard
          testId="discovery-celebration-card"
          actionTestId="discovery-see-matches"
          headingAs="h1"
          smallTextTone="dark"
          title={t('discovery.menuIsIn', "Menu's in!", locale)}
          description={t('discovery.familyMatches', '', locale)}
          actionLabel={actionLabel}
          onAction={() => void handleConvergedAction()}
        />
        {convergedReturnError && handoffLock && (
          <div
            role="alert"
            data-testid="discovery-converged-error"
            className="mt-4 rounded-2xl border border-hearth-line bg-terracotta-50 px-4 py-3 text-sm text-hearth-ink"
          >
            <p className="font-bold">
              {tWithVars(
                'discovery.passThePhone.switchError',
                "Couldn't switch to {{name}} just now.",
                { name: originName },
                locale
              )}
            </p>
            <p className="mt-0.5">
              {tWithVars(
                'discovery.passThePhone.stillSelected',
                '{{name}} is still selected.',
                {
                  name: participantName,
                },
                locale
              )}
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
