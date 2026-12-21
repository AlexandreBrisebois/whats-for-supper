'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getApiErrorStatus, getHostingOverview, type HostingOverviewDto } from '@/lib/api/hosting';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import {
  absoluteMonday,
  loadDeploymentCalendar,
  type CalendarContext,
} from '@/lib/deployment-calendar';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { buildRecipesEntryContext, plannerDayName } from './recipesSearchHelpers';

export type HostingLoadState = 'idle' | 'loading' | 'ready' | 'locked' | 'notFound' | 'error';

export function useRecipesUrlPlanningContext(searchParams: Pick<URLSearchParams, 'get' | 'has'>) {
  const { locale } = useLocale();
  const addToDay = searchParams.get('addToDay');
  const weekOffset = searchParams.get('weekOffset');
  const addDishIntent = searchParams.get('intent') === 'addDish';
  const hostingOccasion = searchParams.get('hostingOccasion');
  const isHostingAddDish = Boolean(hostingOccasion && addDishIntent);
  const hostingReturnTo: 'setup' | 'overview' =
    searchParams.get('returnTo') === 'overview' ? 'overview' : 'setup';
  const hasPlanningTarget = !isHostingAddDish && (addToDay !== null || weekOffset !== null);
  const entryContext = buildRecipesEntryContext(searchParams);
  const entryContextKey = JSON.stringify(entryContext);

  const [hostingLoadAttempt, setHostingLoadAttempt] = useState(0);
  const expectedHostingKey =
    isHostingAddDish && hostingOccasion ? `${hostingOccasion}:${hostingLoadAttempt}` : '';
  const [hostingState, setHostingState] = useState<{
    occasionId: string | null;
    key: string;
    overview: HostingOverviewDto | null;
    loadState: HostingLoadState;
  }>({
    occasionId: null,
    key: '',
    overview: null,
    loadState: 'idle',
  });

  useEffect(() => {
    if (!isHostingAddDish || !hostingOccasion) return;
    let active = true;
    const key = expectedHostingKey;
    void getHostingOverview(hostingOccasion)
      .then((overview) => {
        if (!active) return;
        setHostingState({
          occasionId: hostingOccasion,
          key,
          overview,
          loadState:
            overview.status === 'open' || overview.status === 'chosen' ? 'ready' : 'locked',
        });
      })
      .catch((error) => {
        if (!active) return;
        const status = getApiErrorStatus(error);
        setHostingState((current) => ({
          occasionId: hostingOccasion,
          key,
          overview:
            status === 404
              ? null
              : current.occasionId === hostingOccasion
                ? current.overview
                : null,
          loadState: status === 404 ? 'notFound' : status === 409 ? 'locked' : 'error',
        }));
      });
    return () => {
      active = false;
    };
  }, [isHostingAddDish, hostingOccasion, expectedHostingKey]);

  const hostingOverview =
    isHostingAddDish && hostingOccasion && hostingState.occasionId === hostingOccasion
      ? hostingState.overview
      : null;
  const hostingLoadState: HostingLoadState = !isHostingAddDish
    ? 'idle'
    : hostingState.key === expectedHostingKey
      ? hostingState.loadState
      : 'loading';

  const setHostingOverview = useCallback(
    (overview: HostingOverviewDto | null) => {
      setHostingState((current) => ({ ...current, occasionId: hostingOccasion, overview }));
    },
    [hostingOccasion]
  );

  const setHostingLoadState = useCallback((loadState: HostingLoadState) => {
    setHostingState((current) => ({ ...current, loadState }));
  }, []);

  const retryHostingOverview = useCallback(() => {
    setHostingLoadAttempt((attempt) => attempt + 1);
  }, []);

  const [planningCalendar, setPlanningCalendar] = useState<CalendarContext | null>(null);
  const [planningCalendarError, setPlanningCalendarError] = useState(false);

  const targetDay = addToDay?.trim() ? Number(addToDay) : NaN;
  const targetWeek = weekOffset?.trim() ? Number(weekOffset) : NaN;
  const suppliedReference = searchParams.get('referenceWeekStartDate');
  const targetReference = suppliedReference ?? planningCalendar?.referenceWeekStartDate;
  const validTarget =
    Number.isInteger(targetDay) &&
    targetDay >= 0 &&
    targetDay <= 6 &&
    Number.isSafeInteger(targetWeek) &&
    (suppliedReference === null || absoluteMonday(suppliedReference) !== null);
  const targetInstant =
    targetReference && absoluteMonday(targetReference)
      ? Date.parse(`${targetReference}T00:00:00Z`) + (targetWeek * 7 + targetDay) * 86400000
      : NaN;
  const targetDate = new Date(targetInstant);
  const urlPlanningDayLabel = hasPlanningTarget
    ? validTarget &&
      Number.isFinite(targetInstant) &&
      targetDate.getUTCFullYear() >= 1 &&
      targetDate.getUTCFullYear() <= 9999
      ? formatSupperPlanDate(targetDate.toISOString().slice(0, 10), locale)
      : (plannerDayName(addToDay, locale) ?? t('recipes.chooseDay', 'Choose a day', locale))
    : null;

  useEffect(() => {
    if (addToDay === null || weekOffset === null) return;
    let active = true;
    void loadDeploymentCalendar()
      .then((calendar) => {
        if (active) {
          setPlanningCalendar(calendar);
          setPlanningCalendarError(false);
        }
      })
      .catch(() => {
        if (active) setPlanningCalendarError(true);
      });
    return () => {
      active = false;
    };
  }, [addToDay, weekOffset]);

  const retryPlanningCalendar = useCallback(() => {
    void loadDeploymentCalendar()
      .then((calendar) => {
        setPlanningCalendar(calendar);
        setPlanningCalendarError(false);
      })
      .catch(() => {});
  }, [setPlanningCalendar, setPlanningCalendarError]);

  const openRecipeId = searchParams.get('open');
  const sourceGroceryOffset = searchParams.get('sourceGroceryWeekOffset');
  const sourceGroceryReference = searchParams.get('sourceGroceryReferenceWeekStartDate');
  const parsedSourceGroceryOffset =
    sourceGroceryOffset === null ? NaN : Number(sourceGroceryOffset);
  const sourceGroceryReturn =
    sourceGroceryOffset !== null &&
    /^-?\d+$/.test(sourceGroceryOffset) &&
    Number.isSafeInteger(parsedSourceGroceryOffset) &&
    Math.abs(parsedSourceGroceryOffset) <= 520 &&
    sourceGroceryReference !== null &&
    absoluteMonday(sourceGroceryReference) !== null
      ? `/planner?${new URLSearchParams({ weekOffset: String(parsedSourceGroceryOffset), referenceWeekStartDate: sourceGroceryReference })}`
      : null;
  const grocerySourceEntry = searchParams.has('reviewAmounts')
    ? JSON.stringify([openRecipeId, sourceGroceryOffset, sourceGroceryReference])
    : null;

  const [sourcePlanningEntry, setSourcePlanningEntry] = useState<string | null>(null);
  const [detailRecipeId, setDetailRecipeId] = useState<string | null>(() => openRecipeId);
  const detailReturnFocusRef = useRef<HTMLElement | null>(null);
  const originalSourceReview = Boolean(
    grocerySourceEntry &&
    detailRecipeId === openRecipeId &&
    sourcePlanningEntry !== grocerySourceEntry
  );

  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => setDetailRecipeId(openRecipeId), [openRecipeId]);

  const handleCardTap = useCallback(
    (recipeId: string) => {
      setDetailRecipeId(recipeId);
    },
    [setDetailRecipeId]
  );

  const handleStackCardTap = useCallback(
    (recipeId: string) => {
      detailReturnFocusRef.current = document.querySelector<HTMLElement>(
        '[data-testid="stack-card-front"]'
      );
      setDetailRecipeId(recipeId);
    },
    [setDetailRecipeId]
  );

  const restoreDetailReturnFocus = useCallback(() => {
    const target = detailReturnFocusRef.current;
    detailReturnFocusRef.current = null;
    requestAnimationFrame(() => {
      const active = document.activeElement;
      if (
        target?.isConnected &&
        (!active || active === document.body || active === target || !active.isConnected)
      )
        target.focus();
    });
  }, []);

  return {
    addToDay,
    weekOffset,
    addDishIntent,
    hostingOccasion,
    isHostingAddDish,
    hostingReturnTo,
    hostingOverview,
    setHostingOverview,
    hostingLoadState,
    setHostingLoadState,
    retryHostingOverview,
    hasPlanningTarget,
    entryContext,
    entryContextKey,
    planningCalendar,
    setPlanningCalendar,
    planningCalendarError,
    retryPlanningCalendar,
    targetDay,
    targetWeek,
    suppliedReference,
    validTarget,
    urlPlanningDayLabel,
    openRecipeId,
    sourceGroceryReturn,
    grocerySourceEntry,
    sourcePlanningEntry,
    setSourcePlanningEntry,
    detailRecipeId,
    setDetailRecipeId,
    originalSourceReview,
    handleCardTap,
    handleStackCardTap,
    restoreDetailReturnFocus,
  };
}
