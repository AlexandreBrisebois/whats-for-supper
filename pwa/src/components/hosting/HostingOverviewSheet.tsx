'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarDays, Link2, Pencil, Plus, Sparkles, UtensilsCrossed } from 'lucide-react';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { HostingFullScreenShell } from './HostingFullScreenShell';
import {
  addHostingParticipant,
  changeHostingDish,
  displayHostingTitle,
  formatHostingShortDate,
  getHostingOverview,
  subscribeHostingUpdated,
  type HostingOverviewDto,
  type HostingParticipantDto,
} from '@/lib/api/hosting';
import { civilDate } from '@/lib/deployment-calendar';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { HostingCancelConfirmDialog } from './HostingCancelConfirmDialog';
import { HostingChooseWinnerDialog } from './HostingChooseWinnerDialog';
import {
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from './HostingDietaryRestrictionsField';
import { HostingFamilyVoteSheet } from './HostingFamilyVoteSheet';
import { HostingFindDateSheet } from './HostingFindDateSheet';
import { buildHostingAddDishUrl } from './HostingSetupSheet';

export interface HostingOverviewSheetProps {
  isOpen: boolean;
  occasionId: string;
  initialOverview?: HostingOverviewDto | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
  onClose: () => void;
  onInvite: (participant: HostingParticipantDto, overview: HostingOverviewDto) => void;
  onEdit?: (overview: HostingOverviewDto) => void;
  onChangeDish?: (overview: HostingOverviewDto) => void;
  onFindNewDate?: (overview: HostingOverviewDto) => void;
  onCancelled?: () => void;
}

const STATUS_RANK: Record<string, number> = {
  notYet: 0,
  opened: 1,
  voted: 2,
};

function formatVoteCounts(likes: number, passes: number): string {
  const likesLabel =
    likes === 1
      ? t('hostingHost.likeCountOne', '1 Like')
      : tWithVars('hostingHost.likesCount', '{{count}} Likes', { count: likes });
  const passesLabel =
    passes === 1
      ? t('hostingHost.passCountOne', '1 Pass')
      : tWithVars('hostingHost.passesCount', '{{count}} Passes', { count: passes });
  return `${likesLabel} · ${passesLabel}`;
}

export function HostingOverviewSheet({
  isOpen,
  occasionId,
  initialOverview = null,
  weekOffset,
  referenceWeekStartDate,
  onClose,
  onInvite,
  onEdit,
  onFindNewDate,
  onCancelled,
}: HostingOverviewSheetProps) {
  const router = useRouter();
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);
  const activeMemberId = selectedFamilyMemberId ?? getFamilyMemberIdCookie();
  const [reloadSeq, setReloadSeq] = useState(0);
  const [voteSheetOpen, setVoteSheetOpen] = useState(false);
  const [findDateOpen, setFindDateOpen] = useState(false);
  const [chooseTarget, setChooseTarget] = useState<{
    recipeId: string;
    title: string;
    heroUrl?: string | null;
  } | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [lateGuestOpen, setLateGuestOpen] = useState(false);
  const [lateGuestName, setLateGuestName] = useState('');
  const [lateGuestDietary, setLateGuestDietary] = useState('');
  const [lateGuestError, setLateGuestError] = useState<string | null>(null);
  const [lateGuestDietaryError, setLateGuestDietaryError] = useState<string | null>(null);
  const [lateGuestSubmitting, setLateGuestSubmitting] = useState(false);
  const [changingDish, setChangingDish] = useState(false);
  const [changingDishId, setChangingDishId] = useState<string | null>(null);
  const [changeDishError, setChangeDishError] = useState<string | null>(null);
  const [fetched, setFetched] = useState<{
    occasionId: string;
    overview: HostingOverviewDto | null;
    error: string | null;
    settledKey: string;
  }>({
    occasionId: '',
    overview: null,
    error: null,
    settledKey: '',
  });

  const expectedKey = isOpen && occasionId ? `${occasionId}:${reloadSeq}` : '';

  const loadOverview = useCallback(
    async (silent = false, key = expectedKey) => {
      if (!occasionId) return;
      try {
        const next = await getHostingOverview(occasionId);
        setFetched({ occasionId, overview: next, error: null, settledKey: key });
      } catch {
        if (!silent) {
          setFetched((current) => ({
            occasionId,
            overview: current.occasionId === occasionId ? current.overview : null,
            error: t('hostingHost.overviewLoadError', 'Could not load this occasion.'),
            settledKey: key,
          }));
        }
      }
    },
    [occasionId, expectedKey]
  );

  const hasInitialMatch = initialOverview?.id === occasionId;

  useEffect(() => {
    if (!isOpen || !occasionId || (hasInitialMatch && reloadSeq === 0)) return;
    let active = true;
    const key = expectedKey;
    void getHostingOverview(occasionId)
      .then((next) => {
        if (!active) return;
        setFetched({ occasionId, overview: next, error: null, settledKey: key });
      })
      .catch(() => {
        if (!active) return;
        setFetched((current) => ({
          occasionId,
          overview: current.occasionId === occasionId ? current.overview : null,
          error: t('hostingHost.overviewLoadError', 'Could not load this occasion.'),
          settledKey: key,
        }));
      });

    return () => {
      active = false;
    };
  }, [isOpen, occasionId, hasInitialMatch, reloadSeq, expectedKey]);

  useEffect(() => {
    if (!isOpen || !occasionId) return;
    return subscribeHostingUpdated((event) => {
      if (String(event.occasionId) === String(occasionId)) {
        void loadOverview(true);
      }
    });
  }, [isOpen, occasionId, loadOverview]);

  const fetchedMatch = fetched.occasionId === occasionId ? fetched.overview : null;
  const overview =
    fetchedMatch &&
    (!hasInitialMatch || (fetchedMatch.version ?? 0) >= (initialOverview.version ?? 0))
      ? fetchedMatch
      : hasInitialMatch
        ? initialOverview
        : null;
  const loadError = fetched.occasionId === occasionId ? fetched.error : null;
  const loading = Boolean(isOpen && occasionId && !overview && fetched.settledKey !== expectedKey);

  const includedParticipants = useMemo(() => {
    const all = overview?.participants ?? [];
    return all
      .filter((p) => p.included !== false)
      .slice()
      .sort((a, b) => {
        const rankA = STATUS_RANK[a.status ?? 'notYet'] ?? 0;
        const rankB = STATUS_RANK[b.status ?? 'notYet'] ?? 0;
        return rankA - rankB;
      });
  }, [overview?.participants]);

  const householdNamesLower = useMemo(() => {
    const names = new Set<string>();
    for (const p of overview?.participants ?? []) {
      if (p.kind === 'household' && p.displayName) {
        names.add(p.displayName.trim().toLowerCase());
      }
    }
    return names;
  }, [overview?.participants]);

  if (!isOpen) return null;

  const title = displayHostingTitle(overview?.title);
  const dateLabel = formatHostingShortDate(overview?.supperDate);
  const eyebrow = dateLabel ? `${title} · ${dateLabel}` : title;

  const shortlist = overview?.shortlist ?? [];
  const shortlistByRecipe = new Map(shortlist.map((item) => [String(item.recipeId), item]));
  const tallyByRecipe = new Map(
    (overview?.tally ?? []).map((item) => [String(item.recipeId), item])
  );
  const seenDishIds = new Set<string>();
  const orderedDishes: Array<{
    recipeId: string;
    title: string;
    heroUrl?: string | null;
    likes: number;
    passes: number;
  }> = [];
  for (const item of overview?.tally ?? []) {
    const id = String(item.recipeId ?? '');
    if (!id || seenDishIds.has(id)) continue;
    seenDishIds.add(id);
    const short = shortlistByRecipe.get(id);
    orderedDishes.push({
      recipeId: id,
      title: item.title ?? short?.title ?? '',
      heroUrl: short?.heroUrl ?? null,
      likes: item.likes ?? 0,
      passes: item.passes ?? 0,
    });
  }
  for (const item of shortlist) {
    const id = String(item.recipeId ?? '');
    if (!id || seenDishIds.has(id)) continue;
    seenDishIds.add(id);
    const counts = tallyByRecipe.get(id);
    orderedDishes.push({
      recipeId: id,
      title: item.title ?? counts?.title ?? '',
      heroUrl: item.heroUrl ?? null,
      likes: counts?.likes ?? 0,
      passes: counts?.passes ?? 0,
    });
  }

  const isChosen = overview?.status === 'chosen';
  const chosenRecipeId = overview?.chosenRecipeId ? String(overview.chosenRecipeId) : null;
  const canShare = Boolean(overview?.canShare) && (isChosen || shortlist.length >= 2);
  const votersCount = includedParticipants.length;
  const votedCount = includedParticipants.filter((p) => p.status === 'voted').length;
  const notVotedCount = votersCount - votedCount;
  const portions = overview?.portions ?? overview?.headcount ?? Math.max(1, votersCount);

  const includedHousehold = includedParticipants.filter((p) => p.kind === 'household');
  const activeHouseholdParticipant = activeMemberId
    ? includedHousehold.find((p) => p.familyMemberId === activeMemberId)
    : null;
  const canFamilyVote =
    !isChosen &&
    overview?.status === 'open' &&
    shortlist.length > 0 &&
    (activeHouseholdParticipant
      ? activeHouseholdParticipant.status !== 'voted'
      : includedHousehold.some((p) => p.status !== 'voted'));

  const dietaryEntries = includedParticipants
    .map((p) => ({
      id: String(p.id ?? ''),
      name: p.displayName ?? '',
      note: p.dietaryRestrictions?.trim() ?? '',
    }))
    .filter((entry) => entry.note.length > 0);

  const handleOpenAddDish = () => {
    router.push(
      buildHostingAddDishUrl({
        occasionId,
        returnTo: 'overview',
        weekOffset,
        referenceWeekStartDate,
      })
    );
  };

  const applyUpdatedOverview = (nextOverview: HostingOverviewDto) => {
    setFetched({
      occasionId,
      overview: nextOverview,
      error: null,
      settledKey: expectedKey,
    });
  };

  const handleAddLateGuest = async () => {
    if (lateGuestSubmitting || !occasionId) return;
    const trimmed = lateGuestName.trim();
    if (trimmed.length === 0 || trimmed.length > 60) {
      setLateGuestError(t('hostingHost.guestNameInvalid', 'Enter a name (1-60 characters)'));
      return;
    }
    const existingLower = new Set(
      (overview?.participants ?? [])
        .filter((p) => p.included !== false)
        .map((p) => (p.displayName ?? '').trim().toLowerCase())
    );
    if (existingLower.has(trimmed.toLowerCase())) {
      setLateGuestError(
        tWithVars('hostingHost.guestNameDuplicate', '{{name}} is already on the list', {
          name: trimmed,
        })
      );
      return;
    }
    if (!isDietaryRestrictionsValid(lateGuestDietary)) {
      setLateGuestDietaryError(
        t('hostingHost.dietaryTooLong', 'Keep dietary restrictions under 200 characters')
      );
      return;
    }
    setLateGuestError(null);
    setLateGuestDietaryError(null);
    setLateGuestSubmitting(true);
    try {
      const updated = await addHostingParticipant(occasionId, {
        name: trimmed,
        dietaryRestrictions: normalizeDietaryRestrictions(lateGuestDietary),
      });
      applyUpdatedOverview(updated);
      await syncHostingWeek([updated.supperDate], occasionId);
      setLateGuestName('');
      setLateGuestDietary('');
      setLateGuestOpen(false);
    } catch {
      setLateGuestError(
        t('hostingHost.guestModifyError', 'Could not update guest list. Try again.')
      );
    } finally {
      setLateGuestSubmitting(false);
    }
  };

  const handleInlineChangeDish = async (recipeId: string) => {
    if (!occasionId || changingDishId) return;
    setChangingDishId(recipeId);
    setChangeDishError(null);
    try {
      const updated = await changeHostingDish(occasionId, { recipeId });
      applyUpdatedOverview(updated);
      await syncHostingWeek([updated.supperDate], occasionId);
      setChangingDish(false);
    } catch {
      setChangeDishError(t('hostingHost.changeDishError', 'Could not change the dish. Try again.'));
    } finally {
      setChangingDishId(null);
    }
  };

  return (
    <>
      <HostingFullScreenShell
        title={isChosen ? t('discovery.menuIsIn', "Menu's in!") : eyebrow}
        subtitle={isChosen ? eyebrow : undefined}
        onClose={onClose}
        childOverlayOpen={Boolean(
          findDateOpen || voteSheetOpen || chooseTarget || cancelDialogOpen
        )}
        panelTestId="hosting-overview-sheet"
        headerTestId="hosting-overview-header"
        closeTestId="hosting-overview-close"
        zIndexClass="z-[80]"
      >
        {loading ? (
          <div className="py-8 text-center text-sm font-medium text-ink-muted">
            {t('common.loading', 'Loading…')}
          </div>
        ) : loadError || !overview ? (
          <div className="space-y-3 rounded-2xl border border-hearth-line bg-terracotta-50 p-4">
            <p role="alert" className="text-sm font-medium text-hearth-ink">
              {loadError ?? t('hostingHost.overviewLoadError', 'Could not load this occasion.')}
            </p>
            <button
              type="button"
              onClick={() => setReloadSeq((seq) => seq + 1)}
              className="inline-flex min-h-12 items-center justify-center rounded-2xl bg-hearth-fill px-4 text-sm font-bold text-white"
            >
              {t('hostingHost.retry', 'Try again')}
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <h3 className="font-heading text-xl font-extrabold leading-tight text-ink-body">
                {portions === 1
                  ? tWithVars(
                      'hostingHost.votedProgressSingle',
                      '{{voted}} of {{voters}} voted · 1 portion',
                      { voted: votedCount, voters: votersCount }
                    )
                  : tWithVars(
                      'hostingHost.votedProgress',
                      '{{voted}} of {{voters}} voted · {{portions}} portions',
                      { voted: votedCount, voters: votersCount, portions }
                    )}
              </h3>
              {!isChosen && votedCount === 0 && (
                <p className="mt-1 text-xs font-medium text-ink-muted">
                  {t('hostingHost.waitingForVotes', 'Waiting for votes — share invite links below')}
                </p>
              )}
              {canFamilyVote && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => setVoteSheetOpen(true)}
                    data-testid="hosting-overview-vote-cta"
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl bg-garden-fill px-4 py-2.5 text-sm font-bold text-white shadow-sm transition-colors hover:bg-garden-fill-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <Sparkles size={16} aria-hidden="true" />
                    <span>{t('hostingHost.voteToHelpPick', 'Vote to help pick the menu')}</span>
                  </button>
                </div>
              )}
            </div>

            <hr className="border-0 border-t border-chrome-line" />

            <div>
              <h4 className="font-heading text-sm font-extrabold text-ink-body">
                {t('hostingHost.dishesSection', 'Menu ideas')}
              </h4>
              <div className="mt-2 space-y-2">
                {orderedDishes.map((dish) => {
                  const isWinner = isChosen && chosenRecipeId === dish.recipeId;

                  return (
                    <div
                      key={dish.recipeId}
                      data-testid={`hosting-tally-row-${dish.recipeId}`}
                      className={cn(
                        'flex items-center gap-3 rounded-2xl border bg-white px-3.5 py-2.5',
                        isWinner ? 'border-garden-line bg-sage-50/40' : 'border-chrome-line'
                      )}
                    >
                      <RecipeThumb image={dish.heroUrl} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="break-words font-heading text-sm font-extrabold text-ink-body">
                            {dish.title}
                          </p>
                          {isWinner && (
                            <span className="inline-flex items-center rounded-full border border-garden-line bg-sage-50 px-2 py-0.5 text-xs font-bold text-garden-ink">
                              {t('hostingHost.winnerChosenBadge', 'Chosen')}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-medium text-ink-muted">
                          {formatVoteCounts(dish.likes, dish.passes)}
                        </p>
                      </div>

                      {(overview.status === 'open' || (isChosen && changingDish && !isWinner)) && (
                        <button
                          type="button"
                          disabled={changingDishId !== null}
                          onClick={() => {
                            if (isChosen && changingDish) {
                              void handleInlineChangeDish(dish.recipeId);
                            } else {
                              setChooseTarget({
                                recipeId: dish.recipeId,
                                title: dish.title,
                                heroUrl: dish.heroUrl,
                              });
                            }
                          }}
                          data-testid={
                            isChosen && changingDish
                              ? `hosting-overview-change-dish-option-${dish.recipeId}`
                              : `hosting-choose-${dish.recipeId}`
                          }
                          className="inline-flex min-h-12 shrink-0 items-center justify-center rounded-2xl border border-garden-line bg-sage-50 px-3.5 text-xs font-bold text-garden-ink transition-colors hover:bg-sage-100 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                        >
                          {t('hostingHost.chooseDish', 'Choose')}
                        </button>
                      )}
                    </div>
                  );
                })}

                {overview.status === 'open' && !canShare && (
                  <p
                    data-testid="hosting-share-gate-hint"
                    className="text-xs font-semibold text-hearth-ink"
                  >
                    {t(
                      'hostingHost.needTwoDishesHint',
                      'Add at least 2 menu ideas to share invites'
                    )}
                  </p>
                )}

                {overview.status !== 'cancelled' && (
                  <button
                    type="button"
                    onClick={handleOpenAddDish}
                    data-testid="hosting-overview-add-dish"
                    className={cn(
                      'flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                      canShare || isChosen
                        ? 'border border-hearth-line bg-white text-hearth-ink hover:bg-terracotta-50'
                        : 'bg-hearth-fill text-white shadow-sm hover:bg-hearth-fill-hover'
                    )}
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t('hostingHost.addDish', 'Add a menu idea')}</span>
                  </button>
                )}

                {isChosen &&
                  changingDish &&
                  orderedDishes.filter((d) => d.recipeId !== chosenRecipeId).length === 0 && (
                    <p className="text-xs font-medium text-ink-muted">
                      {t(
                        'hostingHost.changeDishNoAlternatives',
                        'No other dishes in this occasion'
                      )}
                    </p>
                  )}

                {isChosen && changeDishError && (
                  <p
                    role="alert"
                    className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
                  >
                    {changeDishError}
                  </p>
                )}

                {isChosen && (
                  <button
                    type="button"
                    onClick={() => {
                      setChangeDishError(null);
                      setChangingDish((prev) => !prev);
                    }}
                    data-testid="hosting-overview-change-dish"
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <UtensilsCrossed size={16} aria-hidden="true" />
                    <span>
                      {changingDish
                        ? t('hostingHost.cancel', 'Cancel')
                        : t('hostingHost.changeDish', 'Change dish')}
                    </span>
                  </button>
                )}
              </div>
            </div>

            <div data-testid="hosting-at-the-table">
              <h4 className="font-heading text-sm font-extrabold text-ink-body">
                {tWithVars('hostingHost.atTheTable', 'At the table ({{count}})', {
                  count: votersCount,
                })}
              </h4>
              {votersCount > 0 && !isChosen && (
                <p className="mt-0.5 text-xs font-medium text-garden-ink">
                  {notVotedCount === 0
                    ? t('hostingHost.everyoneVotedHint', 'Everyone has voted — ready to choose')
                    : notVotedCount === 1
                      ? t('hostingHost.notVotedHintOne', "1 hasn't voted yet — share their link")
                      : tWithVars(
                          'hostingHost.notVotedHint',
                          "{{count}} haven't voted yet — share their links",
                          { count: notVotedCount }
                        )}
                </p>
              )}

              <ul className="mt-2 divide-y divide-chrome-line overflow-hidden rounded-2xl border border-chrome-line bg-white">
                {includedParticipants.map((participant) => {
                  const pid = String(participant.id ?? '');
                  const rawName = participant.displayName ?? '';
                  const hasCollision =
                    participant.kind === 'guest' &&
                    householdNamesLower.has(rawName.trim().toLowerCase());
                  const shownName = hasCollision
                    ? tWithVars('hostingHost.guestCollisionTag', '{{name}} (guest)', {
                        name: rawName,
                      })
                    : rawName;
                  const isVoted = participant.status === 'voted';
                  const statusLabel = isVoted
                    ? t('hostingHost.statusVoted', 'Voted')
                    : participant.status === 'opened'
                      ? t('hostingHost.statusOpened', 'Opened')
                      : t('hostingHost.statusNotYet', 'Not yet');

                  return (
                    <li
                      key={pid}
                      data-testid={`hosting-participant-row-${pid}`}
                      className="flex min-h-14 items-center justify-between gap-2 px-3.5 py-2"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-sm font-bold text-ink-body">
                          {shownName}
                          {participant.kind === 'household' && (
                            <span className="font-medium text-ink-muted">
                              {' '}
                              · {t('hostingHost.familyTag', 'Family')}
                            </span>
                          )}
                        </p>
                        {participant.addedByName && (
                          <p className="text-xs font-medium text-ink-muted">
                            {tWithVars('hostingHost.plusOneVia', '+1 via {{name}}', {
                              name: participant.addedByName,
                            })}
                          </p>
                        )}
                      </div>

                      <span
                        className={cn(
                          'shrink-0 text-xs font-bold',
                          isVoted ? 'text-garden-ink' : 'text-ink-muted'
                        )}
                      >
                        {statusLabel}
                      </span>

                      <button
                        type="button"
                        disabled={!canShare}
                        onClick={() => onInvite(participant, overview)}
                        aria-label={tWithVars('hostingHost.inviteAction', 'Invite {{name}}', {
                          name: rawName,
                        })}
                        data-testid={`hosting-invite-button-${pid}`}
                        className={cn(
                          'flex h-12 w-12 min-h-12 min-w-12 shrink-0 items-center justify-center rounded-full border transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body',
                          !canShare
                            ? 'cursor-not-allowed border-chrome-line bg-charcoal-200 text-ink-muted opacity-60'
                            : isVoted
                              ? 'border-chrome-line bg-white text-icon-affordance hover:bg-charcoal-50'
                              : 'border-garden-line bg-sage-50 text-garden-ink hover:bg-sage-100'
                        )}
                      >
                        <Link2 size={18} aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
              {isChosen && (
                <div className="mt-2.5">
                  {!lateGuestOpen ? (
                    <button
                      type="button"
                      onClick={() => {
                        setLateGuestError(null);
                        setLateGuestDietaryError(null);
                        setLateGuestOpen(true);
                      }}
                      data-testid="hosting-late-guest-toggle"
                      className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                    >
                      <Plus size={16} aria-hidden="true" />
                      <span>{t('hostingHost.addLateGuest', 'Add a late guest')}</span>
                    </button>
                  ) : (
                    <div
                      data-testid="hosting-late-guest-form"
                      className="space-y-3 rounded-2xl border border-chrome-line bg-white p-3.5"
                    >
                      <div className="flex flex-col gap-2 sm:flex-row">
                        <input
                          type="text"
                          value={lateGuestName}
                          onChange={(e) => {
                            setLateGuestName(e.target.value);
                            if (lateGuestError) setLateGuestError(null);
                          }}
                          placeholder={t('hostingHost.guestNamePlaceholder', 'Guest name')}
                          aria-label={t('hostingHost.guestNamePlaceholder', 'Guest name')}
                          className="min-h-12 flex-1 rounded-xl border border-chrome-line bg-white px-3 text-sm text-ink-body placeholder:text-ink-muted focus:border-hearth-fill focus:outline-none"
                        />
                      </div>
                      {lateGuestError && (
                        <p role="alert" className="text-xs font-semibold text-hearth-ink">
                          {lateGuestError}
                        </p>
                      )}
                      <HostingDietaryRestrictionsField
                        value={lateGuestDietary}
                        onChange={(nextValue) => {
                          setLateGuestDietary(nextValue);
                          if (lateGuestDietaryError) setLateGuestDietaryError(null);
                        }}
                        error={lateGuestDietaryError}
                        testId="hosting-late-guest-dietary"
                      />
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={lateGuestSubmitting}
                          onClick={() => void handleAddLateGuest()}
                          data-testid="hosting-late-guest-submit"
                          className="flex min-h-12 flex-1 items-center justify-center rounded-xl bg-hearth-fill px-4 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover disabled:opacity-60"
                        >
                          {lateGuestSubmitting
                            ? t('hostingHost.lateGuestAdding', 'Adding…')
                            : t('hostingHost.addGuest', 'Add')}
                        </button>
                        <button
                          type="button"
                          disabled={lateGuestSubmitting}
                          onClick={() => {
                            setLateGuestOpen(false);
                            setLateGuestError(null);
                            setLateGuestDietaryError(null);
                          }}
                          className="flex min-h-12 items-center justify-center rounded-xl border border-chrome-line bg-white px-4 text-sm font-bold text-ink-body"
                        >
                          {t('hostingHost.cancel', 'Cancel')}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div data-testid="hosting-dietary-section">
              <h4 className="font-heading text-sm font-extrabold text-ink-body">
                {t('hostingHost.dietaryRestrictionsSection', 'Dietary restrictions')}
              </h4>
              {dietaryEntries.length === 0 ? (
                <p className="mt-1.5 text-xs font-medium text-ink-muted">
                  {t('hostingHost.noDietaryShared', 'No dietary restrictions shared yet')}
                </p>
              ) : (
                <ul className="mt-2 space-y-1.5 rounded-2xl border border-chrome-line bg-white p-3.5 text-sm text-ink-body">
                  {dietaryEntries.map((entry) => (
                    <li key={entry.id} className="break-words font-medium">
                      {tWithVars('hostingHost.dietaryRow', '{{name}} — {{note}}', {
                        name: entry.name,
                        note: entry.note,
                      })}
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="space-y-2 pt-1">
              {onEdit && (
                <button
                  type="button"
                  onClick={() => onEdit(overview)}
                  data-testid="hosting-overview-edit"
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-ochre-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <Pencil size={16} aria-hidden="true" />
                  <span>{t('hostingHost.edit', 'Edit')}</span>
                </button>
              )}
              {overview.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    if (onFindNewDate) {
                      onFindNewDate(overview);
                    } else {
                      setFindDateOpen(true);
                    }
                  }}
                  data-testid="hosting-overview-find-date"
                  className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <CalendarDays size={16} aria-hidden="true" />
                  <span>{t('hostingHost.findNewDate', 'Find a new date')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setCancelDialogOpen(true)}
                data-testid="hosting-overview-cancel"
                className="flex min-h-12 w-full items-center justify-center rounded-2xl border border-hearth-line bg-white px-4 py-2.5 text-sm font-bold text-hearth-ink transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingHost.cancelHosting', 'Cancel hosting')}
              </button>
            </div>
          </div>
        )}
      </HostingFullScreenShell>

      {overview && findDateOpen && !onFindNewDate && (
        <HostingFindDateSheet
          isOpen
          occasionId={String(overview.id ?? occasionId)}
          occasionTitle={overview.title}
          currentDate={civilDate(overview.supperDate) ?? ''}
          weekOffset={weekOffset}
          referenceWeekStartDate={referenceWeekStartDate}
          onClose={() => setFindDateOpen(false)}
          onMoved={(result) => {
            setFindDateOpen(false);
            applyUpdatedOverview(result.overview);
          }}
        />
      )}

      {overview && voteSheetOpen && (
        <HostingFamilyVoteSheet
          isOpen
          overview={overview}
          onClose={() => setVoteSheetOpen(false)}
          onUpdated={(updated) => {
            applyUpdatedOverview(updated);
          }}
        />
      )}

      {overview && chooseTarget && (
        <HostingChooseWinnerDialog
          isOpen
          overview={overview}
          dish={chooseTarget}
          onClose={() => setChooseTarget(null)}
          onSuccess={(updated) => {
            setChooseTarget(null);
            applyUpdatedOverview(updated);
          }}
          onConflictRefresh={async () => {
            await loadOverview(true);
            await syncHostingWeek([overview.supperDate], occasionId);
          }}
        />
      )}

      {overview && cancelDialogOpen && (
        <HostingCancelConfirmDialog
          isOpen
          overview={overview}
          onClose={() => setCancelDialogOpen(false)}
          onCancelled={() => {
            setCancelDialogOpen(false);
            if (onCancelled) {
              onCancelled();
            } else {
              onClose();
            }
          }}
          onConflictRefresh={async () => {
            await loadOverview(true);
            await syncHostingWeek([overview.supperDate], occasionId);
          }}
        />
      )}
    </>
  );
}
