'use client';

import { useEffect, useRef } from 'react';
import type { ReadonlyURLSearchParams } from 'next/navigation';
import type { DetailSource } from '@/lib/planner/plannerOverlay';
import { resolveDayPlan } from '@/lib/planner/supperPlan';
import type { UILocalScheduleDay } from '@/store/weekStore';

interface UsePlannerDeepLinkEntriesParams {
  currentWeekOffset: number;
  setActiveTab: (tab: 'planner' | 'grocery') => void;
  schedule: UILocalScheduleDay[];
  isLoading: boolean;
  planDate: string | null;
  referenceWeekStartDate: string | undefined;
  searchParams: ReadonlyURLSearchParams;
  openPivot: (dayIndex: number) => void;
  openDetail: (recipeId: string, source: DetailSource | null) => void;
  openPortions: () => Promise<unknown>;
}

export function usePlannerDeepLinkEntries({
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
}: UsePlannerDeepLinkEntriesParams) {
  const portionEntry = searchParams.get('portions') === 'true' ? searchParams.toString() : null;
  const enteredPortions = useRef<string | null>(null);
  useEffect(() => {
    if (!portionEntry) {
      enteredPortions.current = null;
      return;
    }
    if (enteredPortions.current === portionEntry || !schedule.some((day) => day.date === planDate))
      return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || enteredPortions.current === portionEntry) return;
      enteredPortions.current = portionEntry;
      void openPortions();
    });
    return () => {
      active = false;
    };
    // The captured query owns this single entry; ordinary editor state updates do not reopen it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [portionEntry, schedule, planDate]);

  const detailEntry = searchParams.get('detailRecipe');
  const enteredDetail = useRef<string | null>(null);
  useEffect(() => {
    if (!detailEntry) {
      enteredDetail.current = null;
      return;
    }
    if (enteredDetail.current === detailEntry || !planDate) return;
    const day = schedule.find((item) => item.date === planDate);
    if (!day) return;
    let active = true;
    void Promise.resolve().then(() => {
      if (!active || enteredDetail.current === detailEntry) return;
      enteredDetail.current = detailEntry;
      openDetail(detailEntry, {
        date: planDate,
        dayIndex: schedule.findIndex((item) => item.date === planDate),
        reference: referenceWeekStartDate ?? '',
        weekOffset: currentWeekOffset,
        occurrenceId: searchParams.get('detailOccurrence') ?? undefined,
        context: searchParams.get('detailContext') === 'proposed' ? 'proposed' : 'assigned',
      });
    });
    return () => {
      active = false;
    };
  }, [
    detailEntry,
    schedule,
    planDate,
    referenceWeekStartDate,
    currentWeekOffset,
    searchParams,
    openDetail,
  ]);

  const openedPlanDate = useRef<string | null>(null);
  useEffect(() => {
    if (!planDate) {
      openedPlanDate.current = null;
      return;
    }
    if (isLoading || currentWeekOffset !== 0 || openedPlanDate.current === planDate) return;
    const day = schedule.find((item) => item.date === planDate);
    const plan = day ? (day.plan ?? resolveDayPlan(day)) : null;
    if (!day || (plan?.kind !== 'notCooking' && plan?.kind !== 'mystery')) return;
    openedPlanDate.current = planDate;
    setActiveTab('planner');
    openPivot(schedule.indexOf(day));
  }, [planDate, isLoading, currentWeekOffset, schedule, setActiveTab, openPivot]);
}
