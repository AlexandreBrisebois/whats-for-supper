'use client';

import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import { apiClient } from '@/lib/api/api-client';
import type { CaptureActivityItem, CaptureActivityStage } from '@/lib/api/captures';
import type { FeatureFlag, FeatureFlagMode } from '@/lib/api/featureFlags';
import { normalizeGroceryItems } from '@/lib/api/grocery-quantities';
import { normalizeSupperPreparation } from '@/lib/api/supper-servings';
import { normalizeSupperPlan, resolveDayPlan } from '@/lib/planner/supperPlan';
import type {
  CaptureActivityItemDto,
  FamilyMemberDto,
  FeatureFlagDto,
  ScheduleDays,
} from '@/lib/api/generated/models';
import { calendarTime, readCalendar, type CalendarContext } from '@/lib/deployment-calendar';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useFeatureFlagStore } from '@/store/featureFlagStore';
import { useWeekStore } from '@/store/weekStore';
import type { FamilyMember } from '@/types/domain';

export type ShellBootstrapStatus = 'idle' | 'loading' | 'ready' | 'error';

interface ShellBootstrapState {
  status: ShellBootstrapStatus;
  demoMode: boolean | null;
  settled: boolean;
  error: string | null;
}

export const useShellBootstrapStore = create<ShellBootstrapState>(() => ({
  status: 'idle',
  demoMode: null,
  settled: false,
  error: null,
}));

let inflightBootstrap: Promise<void> | null = null;

export function resetShellBootstrapForTests(): void {
  inflightBootstrap = null;
  useShellBootstrapStore.setState({
    status: 'idle',
    demoMode: null,
    settled: false,
    error: null,
  });
}

function normalizeFamilyMembers(members: FamilyMemberDto[] | null | undefined): FamilyMember[] {
  return (members ?? []).map((m) => ({
    id: m.id ? String(m.id) : '',
    name: m.name ?? '',
    browseViewMode: m.browseViewMode === 'list' ? 'list' : 'stack',
    browseSortMode: m.browseSortMode === 'smart' ? 'smart' : 'alphabetical',
    cookingViewMode:
      m.cookingViewMode === 'step-by-step' || m.cookingViewMode === 'all-steps'
        ? m.cookingViewMode
        : null,
    preferredLanguage: m.preferredLanguage ?? '',
    contrastMode:
      m.contrastMode === 'standard' || m.contrastMode === 'high' ? m.contrastMode : null,
  }));
}

function normalizeFeatureFlags(flags: FeatureFlagDto[] | null | undefined): FeatureFlag[] {
  return (flags ?? []).map((flag) => ({
    key: flag.key ?? '',
    enabled: flag.enabled ?? false,
    mode: (flag.mode ?? 'off') as FeatureFlagMode,
    memberEnabled: flag.memberEnabled ?? undefined,
    displayName: flag.displayName ?? undefined,
    description: flag.description ?? undefined,
  }));
}

function normalizeCaptureActivity(
  items: CaptureActivityItemDto[] | null | undefined
): CaptureActivityItem[] {
  return (items ?? []).map((item) => {
    const a = item as unknown as Record<string, unknown>;
    return {
      id: (a.id as string) || '',
      workflowInstanceId: (a.workflowInstanceId as string | null) ?? null,
      recipeId: (a.recipeId as string | null) ?? null,
      stage: ((a.stage as string) || 'preparing') as CaptureActivityStage,
      title: (a.title as string) || '',
      sourceWorkflowId: (a.sourceWorkflowId as string | null) ?? null,
      sourceType: (a.sourceType as string | null) ?? null,
      stepName: (a.stepName as string | null) ?? null,
      stepLabel: (a.stepLabel as string | null) ?? null,
      previewText: (a.previewText as string | null) ?? null,
      friendlyReason: (a.friendlyReason as string | null) ?? null,
      retryCount: (a.retryCount as number) ?? 0,
      isReady: Boolean(a.isReady),
      isSuspectedDuplicate: Boolean(a.isSuspectedDuplicate),
      updatedAt:
        a.updatedAt instanceof Date ? a.updatedAt.toISOString() : (a.updatedAt as string) || '',
    };
  });
}

function shouldExpectBootstrapActiveGoto(
  week: ScheduleDays | null | undefined,
  context: CalendarContext | null
): boolean {
  if (!week || !context) return false;
  const today = week.days?.find((day) => String(day.date) === context.today);
  if (!today || today.status === 2) return false;
  const plan = resolveDayPlan(today);
  switch (plan.kind) {
    case 'mystery':
      return true;
    case 'empty':
      return !today.occurrenceId;
    case 'meal':
    case 'notCooking':
    case 'hosting':
      return false;
  }
}

export function runShellBootstrap(): Promise<void> {
  if (useShellBootstrapStore.getState().status === 'ready') {
    return Promise.resolve();
  }
  if (inflightBootstrap) {
    return inflightBootstrap;
  }

  useShellBootstrapStore.setState({ status: 'loading', error: null });
  useFamilyStore.getState().beginBootstrap();
  if (
    !useWeekStore.getState().calendar ||
    (useWeekStore.getState().weekOffset === 0 && !useWeekStore.getState().weekStartDate)
  ) {
    useWeekStore.setState({ isLoading: true });
  }

  const started = calendarTime.elapsed();

  let pending!: Promise<void>;
  pending = (async () => {
    try {
      const response = await apiClient.api.bootstrap.get();
      const received = calendarTime.elapsed();
      const data = response?.data;
      if (!data) {
        throw new Error('Bootstrap payload unavailable');
      }

      const currentMemberId = data.currentMemberId ? String(data.currentMemberId) : null;
      const members = normalizeFamilyMembers(data.familyMembers);
      const flags = normalizeFeatureFlags(data.featureFlags);
      const activity = normalizeCaptureActivity(data.captureActivity);

      const rawWeek = data.currentWeek;
      const normalizedWeek: ScheduleDays | undefined = rawWeek
        ? {
            ...rawWeek,
            groceryItems: normalizeGroceryItems(rawWeek.groceryItems),
            days: rawWeek.days?.map((day) => ({
              ...day,
              ...(day.plan !== undefined ? { plan: normalizeSupperPlan(day.plan) } : {}),
              preparation: normalizeSupperPreparation(day.preparation),
            })),
          }
        : undefined;

      const context = readCalendar(normalizedWeek?.calendar);
      const activeGotoChecked =
        Boolean(currentMemberId) && shouldExpectBootstrapActiveGoto(normalizedWeek, context);
      const normalizedActiveGoto =
        data.activeGoto && (data.activeGoto.recipeId || data.activeGoto.status)
          ? data.activeGoto
          : null;

      useFamilyStore.getState().hydrateFromBootstrap({
        currentMemberId,
        familyMembers: members,
        activeGoto: normalizedActiveGoto,
        activeGotoChecked,
      });
      useFeatureFlagStore.getState().hydrate(currentMemberId, flags);

      if (data.votingSession) {
        useDiscoveryStore.getState().applySession(data.votingSession, true);
      }

      useCaptureStore.getState().applyActivityItems(activity);

      if (normalizedWeek) {
        useWeekStore.getState().hydrateFromBootstrap(normalizedWeek, started, received);
      } else {
        useWeekStore.setState({ isLoading: false });
      }

      useShellBootstrapStore.setState({
        status: 'ready',
        demoMode: typeof data.demoMode === 'boolean' ? data.demoMode : null,
        settled: true,
        error: null,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Bootstrap failed';
      useFamilyStore.getState().endBootstrapError(message);
      useWeekStore.setState({ isLoading: false });
      useShellBootstrapStore.setState({
        status: 'error',
        settled: true,
        error: message,
      });
    } finally {
      if (inflightBootstrap === pending) {
        inflightBootstrap = null;
      }
    }
  })();

  inflightBootstrap = pending;
  return pending;
}

export function AppShellBootstrap() {
  useLayoutEffect(() => {
    void runShellBootstrap();
  }, []);

  return null;
}
