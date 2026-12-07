'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReadonlyURLSearchParams, useRouter } from 'next/navigation';
import type { DetailSource } from '@/lib/planner/plannerOverlay';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { readPlanningResult } from '@/lib/planner/planningResult';
import { headlineDish, resolveDayPlan } from '@/lib/planner/supperPlan';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useWeekStore, type UILocalScheduleDay } from '@/store/weekStore';
import { usePlannerCalendarFreshness } from './usePlannerCalendarFreshness';
import { usePlannerDeepLinkEntries } from './usePlannerDeepLinkEntries';
import { usePlannerReviewHighlight } from './usePlannerReviewHighlight';

interface UsePlannerCalendarAndQueryParams {
  currentWeekOffset: number;
  setWeekOffset: (offset: number) => void;
  setActiveTab: (tab: 'planner' | 'grocery') => void;
  schedule: UILocalScheduleDay[];
  weekCalendarReference: string | undefined;
  isLoading: boolean;
  status: 0 | 1 | 2;
  weekStartDate: string | null;
  votingRoundId: string | null;
  planDate: string | null;
  referenceWeekStartDate: string | undefined;
  searchParams: ReadonlyURLSearchParams;
  router: ReturnType<typeof useRouter>;
  openPivot: (dayIndex: number) => void;
  openDetail: (recipeId: string, source: DetailSource | null) => void;
  openPortions: () => Promise<unknown>;
  requestPortionsDeparture: (onDepart: () => void) => void;
}

export function usePlannerCalendarAndQuery({
  currentWeekOffset,
  setWeekOffset,
  setActiveTab,
  schedule,
  weekCalendarReference,
  isLoading,
  status,
  weekStartDate,
  votingRoundId,
  planDate,
  referenceWeekStartDate,
  searchParams,
  router,
  openPivot,
  openDetail,
  openPortions,
  requestPortionsDeparture,
}: UsePlannerCalendarAndQueryParams) {
  const { bootstrapStatus, calendar, calendarVersion, authoritativeToday } =
    usePlannerCalendarFreshness();

  const { session: votingSession } = useDiscoveryStore();
  const isVotingOpen = status === 1;
  // Only confirmed household convergence for the loaded round and week; never inferred
  // from this member having no cards left.
  const isConvergedWeek =
    isVotingOpen &&
    votingSession?.phase === 'converged' &&
    Boolean(votingRoundId && votingSession.roundId === votingRoundId) &&
    absoluteMonday(votingSession.weekStartDate) === weekStartDate;
  const promotionCutoffToday = authoritativeToday ?? calendar?.today ?? null;
  const hasPendingSuggestions = schedule.some((day) => {
    const plan = day.plan ?? resolveDayPlan(day);
    return (
      plan.kind === 'meal' &&
      day._isPending &&
      Boolean(headlineDish(plan)?.recipe?.id) &&
      (!promotionCutoffToday || !day.date || day.date >= promotionCutoffToday)
    );
  });

  usePlannerDeepLinkEntries({
    currentWeekOffset,
    setActiveTab,
    schedule,
    isLoading,
    planDate,
    referenceWeekStartDate,
    searchParams,
    openPivot,
    openDetail,
    openPortions,
  });

  const [prevOffset, setPrevOffset] = useState(currentWeekOffset);
  const reviewDayParam = searchParams.get('dayIndex');
  const reviewSuccessParam = searchParams.get('success');
  const lastSuccessParamRef = useRef<string | null>(reviewSuccessParam);
  const hasInitializedWeekRef = useRef(false);

  useEffect(() => {
    const weekOffsetParam = searchParams.get('weekOffset');
    const parsed = weekOffsetParam === null ? 0 : Number.parseInt(weekOffsetParam, 10);
    if (!Number.isFinite(parsed)) return;
    if (parsed === currentWeekOffset) return;

    setWeekOffset(parsed);
  }, [searchParams, currentWeekOffset, setWeekOffset]);

  useEffect(() => {
    const planningResult = readPlanningResult();
    const confirmationOwnsRead = Boolean(
      reviewSuccessParam &&
      planningResult &&
      planningResult.weekOffset === currentWeekOffset &&
      String(planningResult.dayIndex) === reviewDayParam &&
      planningResult.referenceWeekStartDate === referenceWeekStartDate
    );
    const successChanged =
      Boolean(reviewSuccessParam) &&
      hasInitializedWeekRef.current &&
      lastSuccessParamRef.current !== reviewSuccessParam &&
      !confirmationOwnsRead;
    lastSuccessParamRef.current = reviewSuccessParam;
    hasInitializedWeekRef.current = true;

    if (currentWeekOffset === 0 && !successChanged) {
      if (bootstrapStatus === 'loading' || useShellBootstrapStore.getState().status === 'loading') {
        return;
      }
      const weekState = useWeekStore.getState();
      const hasFreshWeekZero =
        weekState.weekOffset === 0 &&
        typeof weekState.lastSyncedAt === 'number' &&
        weekState.schedule.length > 0 &&
        (!referenceWeekStartDate ||
          weekState.calendar?.referenceWeekStartDate === referenceWeekStartDate);
      if (hasFreshWeekZero) {
        return;
      }
    }

    useWeekStore.getState().init(currentWeekOffset, referenceWeekStartDate);
  }, [
    bootstrapStatus,
    currentWeekOffset,
    referenceWeekStartDate,
    reviewSuccessParam,
    reviewDayParam,
  ]);

  // Update prevOffset during render for animation direction (not in effect to avoid lint warning)
  if (currentWeekOffset !== prevOffset) {
    setPrevOffset(currentWeekOffset);
  }

  const { reviewDay, reviewFading, clearConsumedReviewTarget } = usePlannerReviewHighlight({
    currentWeekOffset,
    referenceWeekStartDate,
    weekCalendarReference,
    reviewDayParam,
    reviewSuccessParam,
    isLoading,
    scheduleLength: schedule.length,
    searchParams,
  });

  const navigateToWeekOffset = (nextWeekOffset: number) => {
    const params = new URLSearchParams(searchParams.toString());
    if (nextWeekOffset === 0) {
      params.delete('weekOffset');
    } else {
      params.set('weekOffset', nextWeekOffset.toString());
    }
    const query = params.toString();
    requestPortionsDeparture(() => router.replace(query ? `/planner?${query}` : '/planner'));
  };

  const handlePrevWeek = () => navigateToWeekOffset(currentWeekOffset - 1);
  const handleNextWeek = () => navigateToWeekOffset(currentWeekOffset + 1);

  const weekIsPast = useMemo(() => {
    const lastDay = schedule.length >= 7 ? schedule[6] : undefined;
    if (!lastDay) return false;
    return (lastDay.date ?? '') < (useWeekStore.getState().calendar?.today ?? '');
  }, [schedule]);
  const canOpenVoting = !weekIsPast && (status === 0 || status === 2);

  return {
    authoritativeToday,
    calendarVersion,
    isVotingOpen,
    isConvergedWeek,
    hasPendingSuggestions,
    canOpenVoting,
    prevOffset,
    reviewDay,
    reviewFading,
    clearConsumedReviewTarget,
    navigateToWeekOffset,
    handlePrevWeek,
    handleNextWeek,
  };
}
