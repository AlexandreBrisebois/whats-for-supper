'use client';

import { useEffect, useRef } from 'react';
import { motion } from 'framer-motion';
import { Sparkles } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';

interface DiscoveryQuickVotesCheckInProps {
  onKeepVoting: () => void;
  ownsRound: boolean;
  onNudgeFamily: () => void;
}

export function DiscoveryQuickVotesCheckIn({
  onKeepVoting,
  ownsRound,
  onNudgeFamily,
}: DiscoveryQuickVotesCheckInProps) {
  const { locale } = useLocale();
  const checkInHeadingRef = useRef<HTMLHeadingElement | null>(null);

  useEffect(() => {
    checkInHeadingRef.current?.focus();
  }, []);

  return (
    <motion.div
      key="quick-votes-checkin"
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      data-testid="discovery-quick-votes-checkin"
      className="flex w-full min-w-0 flex-col items-center justify-center rounded-[2.5rem] border border-chrome-line bg-white px-4 py-8 text-center shadow-card sm:px-6"
    >
      <div className="mb-4 flex h-16 w-16 shrink-0 items-center justify-center rounded-full border border-sunlight-line bg-ochre-100 text-sunlight-ink">
        <Sparkles size={28} aria-hidden="true" />
      </div>
      <h1
        ref={checkInHeadingRef}
        tabIndex={-1}
        className="max-w-full break-words font-heading text-2xl font-bold text-ink-body focus:outline-none"
      >
        {t('discovery.quickVotes.title', 'Your picks are in!', locale)}
      </h1>
      <p className="mt-2 mb-6 max-w-full break-words px-2 text-sm font-medium leading-relaxed text-ink-muted">
        {t(
          'discovery.quickVotes.body',
          "Let's see what the rest of the family thinks. Come back anytime, or keep going.",
          locale
        )}
      </p>

      <div className="flex w-full min-w-0 flex-col gap-3">
        <button
          type="button"
          data-testid="discovery-quick-votes-keep-voting"
          onClick={onKeepVoting}
          className="min-h-12 w-full min-w-0 break-words rounded-full bg-hearth-fill px-4 py-3.5 font-semibold text-cream-100 shadow-sm transition-all hover:bg-hearth-fill-hover active:scale-95 active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:px-6"
        >
          {t('discovery.quickVotes.keepVoting', 'Keep voting', locale)}
        </button>

        {ownsRound && (
          <button
            type="button"
            data-testid="discovery-nudge-family"
            onClick={onNudgeFamily}
            className="min-h-12 w-full min-w-0 break-words rounded-full border border-garden-line bg-white px-4 py-3.5 font-semibold text-garden-ink transition-colors hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body sm:px-6"
          >
            {t('planner.nudgeFamily', 'Nudge family', locale)}
          </button>
        )}
      </div>
    </motion.div>
  );
}
