'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronDown, ChevronUp, Heart, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { HostingFullScreenShell } from './HostingFullScreenShell';
import {
  castHouseholdVote,
  displayHostingTitle,
  formatHostingShortDate,
  getHouseholdParticipantVotes,
  type HostingOverviewDto,
  type HostingParticipantDto,
} from '@/lib/api/hosting';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';
import { cn } from '@/lib/utils';
import { t } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { HostingVoteCard, type HostingVoteDish } from './HostingVoteCard';

export interface HostingFamilyVoteSheetProps {
  isOpen: boolean;
  overview: HostingOverviewDto;
  onClose: () => void;
  onUpdated?: (overview: HostingOverviewDto) => void;
}

export function HostingFamilyVoteSheet({
  isOpen,
  overview,
  onClose,
  onUpdated,
}: HostingFamilyVoteSheetProps) {
  const { locale } = useLocale();
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);
  const activeMemberId = selectedFamilyMemberId ?? getFamilyMemberIdCookie();

  const includedHousehold = useMemo(
    () =>
      (overview.participants ?? []).filter((p) => p.kind === 'household' && p.included !== false),
    [overview.participants]
  );

  const unvotedHousehold = useMemo(
    () => includedHousehold.filter((p) => p.status !== 'voted'),
    [includedHousehold]
  );

  const autoParticipant = useMemo<HostingParticipantDto | null>(() => {
    if (activeMemberId) {
      const matched = includedHousehold.find((p) => p.familyMemberId === activeMemberId);
      if (matched) return matched;
    }
    if (unvotedHousehold.length === 1) {
      return unvotedHousehold[0] ?? null;
    }
    return null;
  }, [activeMemberId, includedHousehold, unvotedHousehold]);

  const [manualParticipantId, setManualParticipantId] = useState<string | null>(null);
  const activeParticipant = useMemo(() => {
    if (autoParticipant) return autoParticipant;
    if (!manualParticipantId) return null;
    return includedHousehold.find((p) => String(p.id) === manualParticipantId) ?? null;
  }, [autoParticipant, includedHousehold, manualParticipantId]);

  const participantId = activeParticipant?.id ? String(activeParticipant.id) : null;
  const occasionId = String(overview.id ?? '');
  const shortlist = useMemo(() => overview.shortlist ?? [], [overview.shortlist]);
  const voteDishes: HostingVoteDish[] = useMemo(
    () =>
      shortlist.map((d) => ({
        recipeId: String(d.recipeId ?? ''),
        title: d.title ?? '',
        heroUrl: d.heroUrl ?? null,
      })),
    [shortlist]
  );

  const [votes, setVotes] = useState<Record<string, 'like' | 'pass'>>({});
  const [loadedKey, setLoadedKey] = useState<string>('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [inReview, setInReview] = useState(false);
  const [latestOverview, setLatestOverview] = useState<HostingOverviewDto | null>(null);
  const [expandedIngredients, setExpandedIngredients] = useState<Record<string, boolean>>({});
  const [retrySeq, setRetrySeq] = useState(0);

  const loadKey =
    isOpen && occasionId && participantId ? `${occasionId}:${participantId}:${retrySeq}` : '';

  useEffect(() => {
    if (!loadKey || !occasionId || !participantId) return;
    let active = true;
    getHouseholdParticipantVotes(occasionId, participantId)
      .then((res) => {
        if (!active) return;
        const nextVotes = res.votes ?? {};
        setVotes(nextVotes);
        setLoadError(null);
        setSaveError(null);
        const firstUnvoted = voteDishes.findIndex((d) => !nextVotes[d.recipeId]);
        if (firstUnvoted === -1 && voteDishes.length > 0) {
          setCurrentIndex(voteDishes.length);
          setInReview(true);
        } else {
          setCurrentIndex(Math.max(0, firstUnvoted));
          setInReview(false);
        }
        setLoadedKey(loadKey);
      })
      .catch(() => {
        if (!active) return;
        setLoadError(t('hostingHost.voteLoadError', 'Could not load your votes.', locale));
        setLoadedKey(loadKey);
      });
    return () => {
      active = false;
    };
  }, [loadKey, occasionId, participantId, voteDishes, locale]);

  if (!isOpen) return null;

  const occasionTitle = displayHostingTitle(overview.title, locale);
  const formattedDate = formatHostingShortDate(overview.supperDate, locale);
  const contextLabel = `${occasionTitle} · ${formattedDate}`;

  const handleClose = () => {
    if (latestOverview && onUpdated) {
      onUpdated(latestOverview);
    }
    onClose();
  };

  const handleVote = (recipeId: string, vote: 'like' | 'pass') => {
    if (!participantId || !occasionId) return;
    setVotes((prev) => ({ ...prev, [recipeId]: vote }));
    setSaveError(null);
    if (!inReview) {
      const nextIndex = currentIndex + 1;
      if (nextIndex >= voteDishes.length) {
        setCurrentIndex(voteDishes.length);
        setInReview(true);
      } else {
        setCurrentIndex(nextIndex);
      }
    }
    void castHouseholdVote(occasionId, {
      participantId,
      recipeId,
      vote,
    })
      .then((updated) => {
        setLatestOverview(updated);
      })
      .catch(() => {
        setSaveError(
          t('hostingHost.voteSaveError', 'Could not save your vote. Try again.', locale)
        );
      });
  };

  const pickerList = unvotedHousehold.length > 0 ? unvotedHousehold : includedHousehold;
  const isLoadingVotes = Boolean(participantId && loadKey && loadedKey !== loadKey);

  const showReviewFooter = Boolean(participantId && !isLoadingVotes && !loadError && inReview);
  const isVotingStep = Boolean(participantId && !isLoadingVotes && !loadError && !inReview);

  return (
    <HostingFullScreenShell
      title={contextLabel}
      onClose={handleClose}
      fillBody={isVotingStep}
      panelTestId="hosting-family-vote-sheet"
      headerTestId="hosting-family-vote-header"
      closeTestId="hosting-family-vote-close"
      footerTestId={showReviewFooter ? 'hosting-family-vote-footer' : undefined}
      zIndexClass="z-[85]"
      footer={
        showReviewFooter ? (
          <button
            type="button"
            onClick={handleClose}
            data-testid="hosting-family-vote-done"
            className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-garden-fill px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-garden-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            <Check size={16} aria-hidden="true" />
            <span>{t('hostingHost.done', 'Done', locale)}</span>
          </button>
        ) : undefined
      }
    >
      {!participantId ? (
        <div className="space-y-4">
          <h3 className="font-heading text-xl font-extrabold text-ink-body">
            {t('hostingHost.whosVotingHeading', "Who's voting?", locale)}
          </h3>
          <div className="space-y-2">
            {pickerList.map((member) => {
              const id = String(member.id ?? '');
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setManualParticipantId(id)}
                  className="flex min-h-12 w-full items-center justify-between rounded-2xl border border-chrome-line bg-white px-4 py-3 text-left text-sm font-bold text-ink-body transition-colors hover:border-garden-line hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <span className="min-w-0 break-words">{member.displayName}</span>
                </button>
              );
            })}
          </div>
        </div>
      ) : isLoadingVotes ? (
        <div className="py-8 text-center text-sm font-medium text-ink-muted">
          {t('common.loading', 'Loading…', locale)}
        </div>
      ) : loadError ? (
        <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
          <p role="alert" className="text-sm font-medium text-hearth-ink">
            {loadError}
          </p>
          <button
            type="button"
            onClick={() => setRetrySeq((s) => s + 1)}
            className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
          >
            {t('hostingHost.retry', 'Try again', locale)}
          </button>
        </div>
      ) : !inReview ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <HostingVoteCard
            dishes={voteDishes}
            currentIndex={currentIndex}
            onVote={handleVote}
            contextLabel={contextLabel}
            locale={locale}
            savingBanner={saveError !== null}
          />
        </div>
      ) : (
        <div className="space-y-4">
          <h3 className="font-heading text-xl font-extrabold text-ink-body">
            {t('hostingHost.reviewHeader', 'Your picks', locale)}
          </h3>

          {saveError && (
            <p
              role="alert"
              className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
            >
              {saveError}
            </p>
          )}

          <ul className="space-y-2.5">
            {shortlist.map((dish) => {
              const recipeId = String(dish.recipeId ?? '');
              const currentVote = votes[recipeId];
              const isLiked = currentVote === 'like';
              const ingredients = dish.ingredientLines ?? [];
              const expanded = Boolean(expandedIngredients[recipeId]);
              const nextChoice: 'like' | 'pass' = isLiked ? 'pass' : 'like';

              return (
                <li
                  key={recipeId}
                  data-testid={`hosting-family-review-${recipeId}`}
                  className="rounded-2xl border border-chrome-line bg-white p-3.5"
                >
                  <div className="flex items-center gap-3">
                    <RecipeThumb image={dish.heroUrl} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="break-words font-heading text-sm font-extrabold text-ink-body">
                        {dish.title}
                      </p>
                      <span
                        className={cn(
                          'mt-1 inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-bold',
                          isLiked
                            ? 'border-garden-line bg-sage-50 text-garden-ink'
                            : 'border-hearth-line bg-terracotta-50 text-hearth-ink'
                        )}
                      >
                        {isLiked ? (
                          <Heart size={12} aria-hidden="true" />
                        ) : (
                          <X size={12} aria-hidden="true" />
                        )}
                        <span>
                          {isLiked
                            ? t('hostingHost.likedLabel', 'Liked', locale)
                            : t('hostingHost.passedLabel', 'Passed', locale)}
                        </span>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleVote(recipeId, nextChoice)}
                      aria-label={
                        isLiked
                          ? t('hostingHost.switchToPass', 'Switch to Pass', locale)
                          : t('hostingHost.switchToLike', 'Switch to Like', locale)
                      }
                      className="flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-cream text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    >
                      {isLiked ? (
                        <X size={18} aria-hidden="true" />
                      ) : (
                        <Heart size={18} aria-hidden="true" />
                      )}
                    </button>
                  </div>

                  <div className="mt-2">
                    <button
                      type="button"
                      aria-expanded={expanded}
                      onClick={() =>
                        setExpandedIngredients((prev) => ({ ...prev, [recipeId]: !prev[recipeId] }))
                      }
                      className="inline-flex min-h-12 items-center gap-1.5 text-xs font-bold text-garden-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    >
                      <span>
                        {expanded
                          ? t('hostingHost.hideIngredients', 'Hide ingredients', locale)
                          : t('hostingHost.viewIngredients', 'View ingredients', locale)}
                      </span>
                      {expanded ? (
                        <ChevronUp size={14} aria-hidden="true" />
                      ) : (
                        <ChevronDown size={14} aria-hidden="true" />
                      )}
                    </button>

                    {expanded && (
                      <div className="mt-1.5 rounded-xl bg-cream px-3 py-2 text-xs text-ink-body">
                        {ingredients.length > 0 ? (
                          <ul className="list-disc space-y-1 pl-4">
                            {ingredients.map((line, idx) => (
                              <li key={`${recipeId}-ing-${idx}`} className="break-words">
                                {line}
                              </li>
                            ))}
                          </ul>
                        ) : (
                          <p className="text-ink-muted">
                            {t('hostingHost.noIngredients', 'No ingredients listed', locale)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </HostingFullScreenShell>
  );
}
