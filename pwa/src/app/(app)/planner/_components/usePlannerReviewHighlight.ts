'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReadonlyURLSearchParams } from 'next/navigation';

interface UsePlannerReviewHighlightParams {
  currentWeekOffset: number;
  referenceWeekStartDate: string | undefined;
  weekCalendarReference: string | undefined;
  reviewDayParam: string | null;
  reviewSuccessParam: string | null;
  isLoading: boolean;
  scheduleLength: number;
  searchParams: ReadonlyURLSearchParams;
}

export function usePlannerReviewHighlight({
  currentWeekOffset,
  referenceWeekStartDate,
  weekCalendarReference,
  reviewDayParam,
  reviewSuccessParam,
  isLoading,
  scheduleLength,
  searchParams,
}: UsePlannerReviewHighlightParams) {
  const [reviewDay, setReviewDay] = useState<number | null>(null);
  const [reviewSeq, setReviewSeq] = useState(0);
  const [reviewFadedSeq, setReviewFadedSeq] = useState<number | null>(null);
  const consumedReviewTarget = useRef<string | null>(null);
  const clearConsumedReviewTarget = useCallback(() => {
    consumedReviewTarget.current = null;
  }, []);
  const reviewContext = `${currentWeekOffset}/${referenceWeekStartDate ?? ''}/${reviewDayParam ?? ''}/${reviewSuccessParam ?? ''}`;
  const [previousReviewContext, setPreviousReviewContext] = useState(reviewContext);
  if (previousReviewContext !== reviewContext) {
    setPreviousReviewContext(reviewContext);
    setReviewDay(null);
  }

  useEffect(() => {
    consumedReviewTarget.current = null;
  }, [reviewContext]);

  useEffect(() => {
    if (reviewDay === null) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const fade = reduced ? undefined : window.setTimeout(() => setReviewFadedSeq(reviewSeq), 2500);
    const clear = window.setTimeout(() => setReviewDay(null), 3000);
    return () => {
      if (fade !== undefined) window.clearTimeout(fade);
      window.clearTimeout(clear);
    };
  }, [reviewDay, reviewSeq]);

  useEffect(() => {
    if (reviewSuccessParam || reviewDayParam === null || !/^\d+$/.test(reviewDayParam)) return;
    const parsedDay = Number.parseInt(reviewDayParam, 10);
    if (!Number.isInteger(parsedDay) || parsedDay < 0 || parsedDay > 6) return;
    if (isLoading || scheduleLength !== 7) return;
    const weekOffsetParam = searchParams.get('weekOffset');
    const requestedOffset = weekOffsetParam === null ? 0 : Number.parseInt(weekOffsetParam, 10);
    if (Number.isFinite(requestedOffset) && requestedOffset !== currentWeekOffset) return;
    if (
      referenceWeekStartDate &&
      weekCalendarReference &&
      weekCalendarReference !== referenceWeekStartDate
    )
      return;
    const reviewKey = `${currentWeekOffset}/${referenceWeekStartDate ?? weekCalendarReference ?? ''}/${parsedDay}`;
    if (consumedReviewTarget.current === reviewKey) return;
    const card = document.getElementById(`day-card-${parsedDay}`);
    if (!card) return;
    consumedReviewTarget.current = reviewKey;
    // Focus and ring highlight synchronize after the matching week renders.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setReviewDay(parsedDay);
    setReviewSeq((seq) => seq + 1);
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    card.scrollIntoView?.({
      behavior: reduced ? 'auto' : 'smooth',
      block: 'center',
    });
    card.focus?.();
  }, [
    reviewSuccessParam,
    reviewDayParam,
    isLoading,
    scheduleLength,
    searchParams,
    currentWeekOffset,
    referenceWeekStartDate,
    weekCalendarReference,
  ]);

  return {
    reviewDay,
    reviewFading: reviewDay !== null && reviewFadedSeq === reviewSeq,
    clearConsumedReviewTarget,
  };
}
