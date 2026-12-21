import { useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  changeHostingDish,
  displayHostingTitle,
  formatHostingShortDate,
  getHostingOverview,
  subscribeHostingUpdated,
  type HostingOverviewDto,
} from '@/lib/api/hosting';
import { getFamilyMemberIdCookie } from '@/lib/identity/cookie';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t } from '@/locales';
import { useFamilyStore } from '@/store/familyStore';
import { buildHostingAddDishUrl } from '../HostingSetupSheet';
import type { ChooseTargetDish, OrderedHostingDish } from './types';

const STATUS_RANK: Record<string, number> = {
  notYet: 0,
  opened: 1,
  voted: 2,
};

interface UseHostingOverviewControllerParams {
  isOpen: boolean;
  occasionId: string;
  initialOverview?: HostingOverviewDto | null;
  weekOffset: number;
  referenceWeekStartDate?: string | null;
}

export function useHostingOverviewController({
  isOpen,
  occasionId,
  initialOverview = null,
  weekOffset,
  referenceWeekStartDate,
}: UseHostingOverviewControllerParams) {
  const { locale } = useLocale();
  const router = useRouter();
  const selectedFamilyMemberId = useFamilyStore((s) => s.selectedFamilyMemberId);
  const activeMemberId = selectedFamilyMemberId ?? getFamilyMemberIdCookie();
  const [reloadSeq, setReloadSeq] = useState(0);
  const [voteSheetOpen, setVoteSheetOpen] = useState(false);
  const [findDateOpen, setFindDateOpen] = useState(false);
  const [chooseTarget, setChooseTarget] = useState<ChooseTargetDish | null>(null);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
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
            error: t('hostingHost.overviewLoadError', 'Could not load this occasion.', locale),
            settledKey: key,
          }));
        }
      }
    },
    [occasionId, expectedKey, locale]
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
          error: t('hostingHost.overviewLoadError', 'Could not load this occasion.', locale),
          settledKey: key,
        }));
      });

    return () => {
      active = false;
    };
  }, [isOpen, occasionId, hasInitialMatch, reloadSeq, expectedKey, locale]);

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

  const title = displayHostingTitle(overview?.title, locale);
  const dateLabel = formatHostingShortDate(overview?.supperDate, locale);
  const eyebrow = dateLabel ? `${title} · ${dateLabel}` : title;

  const shortlist = overview?.shortlist ?? [];
  const shortlistByRecipe = new Map(shortlist.map((item) => [String(item.recipeId), item]));
  const tallyByRecipe = new Map(
    (overview?.tally ?? []).map((item) => [String(item.recipeId), item])
  );
  const seenDishIds = new Set<string>();
  const orderedDishes: OrderedHostingDish[] = [];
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
      setChangeDishError(
        t('hostingHost.changeDishError', 'Could not change the dish. Try again.', locale)
      );
    } finally {
      setChangingDishId(null);
    }
  };

  const handleToggleChangeDish = () => {
    setChangeDishError(null);
    setChangingDish((prev) => !prev);
  };

  return {
    overview,
    loadError,
    loading,
    eyebrow,
    orderedDishes,
    isChosen,
    chosenRecipeId,
    canShare,
    votersCount,
    votedCount,
    notVotedCount,
    portions,
    canFamilyVote,
    includedParticipants,
    householdNamesLower,
    dietaryEntries,
    voteSheetOpen,
    setVoteSheetOpen,
    findDateOpen,
    setFindDateOpen,
    chooseTarget,
    setChooseTarget,
    cancelDialogOpen,
    setCancelDialogOpen,
    changingDish,
    changingDishId,
    changeDishError,
    loadOverview,
    applyUpdatedOverview,
    handleRetry: () => setReloadSeq((seq) => seq + 1),
    handleOpenAddDish,
    handleInlineChangeDish,
    handleToggleChangeDish,
  };
}
