'use client';

import { motion } from 'framer-motion';
import { RefreshCcw } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { PassThePhone } from '@/components/discovery/PassThePhone';
import { t, tWithVars } from '@/locales';

interface MemberSummary {
  id: string;
  name: string;
}

interface DiscoveryEmptyStateProps {
  matchCount: number;
  showPassThePhone: boolean;
  currentMember: MemberSummary | null;
  otherMembers: MemberSummary[];
  pendingCurtainTarget: MemberSummary | null;
  onSelectHandoffTarget: (target: MemberSummary) => void;
  onCancelHandoffTarget: () => void;
  onConfirmHandoff: (target: MemberSummary) => Promise<void>;
  ownsRound: boolean;
  onNudgeFamily: () => void;
}

export function DiscoveryEmptyState({
  matchCount,
  showPassThePhone,
  currentMember,
  otherMembers,
  pendingCurtainTarget,
  onSelectHandoffTarget,
  onCancelHandoffTarget,
  onConfirmHandoff,
  ownsRound,
  onNudgeFamily,
}: DiscoveryEmptyStateProps) {
  const router = useRouter();

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      data-testid="discovery-empty-state"
      className="flex w-full min-w-0 flex-col items-center justify-center rounded-[2.5rem] bg-white border-2 border-dashed border-chrome-line px-4 sm:px-6 py-8 text-center shadow-card"
    >
      <div className="mb-4 rounded-full bg-ochre-100 p-4 text-sunlight-ink">
        <RefreshCcw size={32} aria-hidden="true" />
      </div>
      <h3 className="max-w-full break-words text-xl font-bold font-heading text-ink-body mb-2">
        {t('discovery.wrapUpTitle', "That's a wrap!")}
      </h3>
      <p className="max-w-full break-words px-2 text-sm font-medium text-ink-muted leading-relaxed mb-8">
        {matchCount > 0
          ? tWithVars(
              'discovery.matchesFound',
              `You found ${matchCount} matches with your family! Ready to get cooking?`,
              { count: matchCount }
            )
          : t(
              'discovery.noMoreRecipes',
              "You've seen everything for now. Why not add some fresh ideas?"
            )}
      </p>

      <div className="flex flex-col w-full min-w-0 gap-3">
        <button
          type="button"
          onClick={() => router.push(matchCount > 0 ? '/planner' : '/capture')}
          className="min-h-12 w-full min-w-0 break-words rounded-full bg-hearth-fill px-4 sm:px-6 py-3.5 font-semibold text-cream-100 shadow-sm active:scale-95 transition-all hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        >
          {matchCount > 0
            ? t('discovery.goToPlanner', 'Go to Planner')
            : t('discovery.captureNew', 'Capture a New Recipe')}
        </button>

        {matchCount > 0 && (
          <button
            type="button"
            onClick={() => router.push('/capture')}
            className="min-h-12 w-full min-w-0 break-words rounded-full bg-white px-4 sm:px-6 py-3.5 font-semibold text-hearth-ink border border-hearth-line hover:bg-terracotta-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            {t('discovery.captureNew', 'Capture a New Recipe')}
          </button>
        )}
        {showPassThePhone && currentMember && (
          <PassThePhone
            currentMember={currentMember}
            otherMembers={otherMembers}
            pendingTarget={pendingCurtainTarget}
            onSelectTarget={onSelectHandoffTarget}
            onCancelTarget={onCancelHandoffTarget}
            onConfirmHandoff={onConfirmHandoff}
          />
        )}
        {ownsRound && (
          <button
            type="button"
            data-testid="discovery-nudge-family"
            onClick={onNudgeFamily}
            className="min-h-12 w-full min-w-0 break-words rounded-full bg-white px-4 sm:px-6 py-3.5 font-semibold text-garden-ink border border-garden-line hover:bg-sage-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            {t('planner.nudgeFamily', 'Nudge family')}
          </button>
        )}
      </div>
    </motion.div>
  );
}
