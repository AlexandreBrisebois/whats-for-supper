'use client';

import { Ban, Check, Share2, Users } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { cn } from '@/lib/utils';
import { t } from '@/locales';

export interface PlannerActionRowProps {
  isVotingOpen: boolean;
  canOpenVoting: boolean;
  isConvergedWeek: boolean;
  hasPendingSuggestions: boolean;
  onAskFamily: () => void;
  onNudgeFamily: () => void;
  onCloseVoting: () => void;
}

export function PlannerActionRow({
  isVotingOpen,
  canOpenVoting,
  isConvergedWeek,
  hasPendingSuggestions,
  onAskFamily,
  onNudgeFamily,
  onCloseVoting,
}: PlannerActionRowProps) {
  const { locale } = useLocale();
  if (!isVotingOpen && !canOpenVoting) return null;

  return (
    <div
      data-testid="planner-action-row"
      className="mb-4 flex grow basis-auto flex-wrap items-center justify-end gap-1.5"
    >
      <div className="flex max-w-full flex-wrap items-center justify-end gap-1.5">
        {canOpenVoting && (
          <button
            onClick={onAskFamily}
            data-testid="ask-family-cta"
            className="flex min-h-12 min-w-12 max-w-full items-center gap-2 rounded-full bg-garden-fill hover:bg-garden-fill-deep px-4 text-xs font-semibold text-white shadow-sm transition-all active:scale-95"
          >
            <Users size={14} />
            {t('planner.askFamily', 'Ask the Family', locale)}
          </button>
        )}
        {isVotingOpen && !isConvergedWeek && (
          <button
            onClick={onNudgeFamily}
            data-testid="nudge-family-cta"
            className="flex min-h-12 min-w-12 max-w-full items-center gap-1.5 whitespace-nowrap rounded-full bg-garden-fill hover:bg-garden-fill-deep px-3 text-xs font-semibold text-white shadow-sm transition-all active:scale-95"
          >
            <Share2 size={14} />
            {t('planner.nudge', 'Nudge', locale)}
          </button>
        )}
        {isVotingOpen && (
          <button
            onClick={onCloseVoting}
            data-testid="close-voting-btn"
            className={cn(
              'flex min-h-12 min-w-12 max-w-full items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-all active:scale-95',
              !isConvergedWeek && 'whitespace-nowrap',
              isConvergedWeek
                ? 'bg-garden-fill hover:bg-garden-fill-deep text-white py-2 text-center leading-tight'
                : 'border border-hearth-line bg-white text-hearth-ink hover:bg-hearth-fill-hover active:bg-hearth-fill-active hover:text-white active:text-white'
            )}
          >
            {isConvergedWeek ? <Check size={14} /> : <Ban size={14} />}
            {isConvergedWeek && hasPendingSuggestions
              ? t('planner.saveMenuAndCloseVoting', 'Save menu & close voting', locale)
              : t('planner.closeVoting', 'Close Voting', locale)}
          </button>
        )}
      </div>
    </div>
  );
}
