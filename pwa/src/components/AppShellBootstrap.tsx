'use client';

import { useLayoutEffect } from 'react';
import { create } from 'zustand';
import { apiClient } from '@/lib/api/api-client';
import type { CaptureActivityItem, CaptureActivityStage } from '@/lib/api/captures';
import type { FeatureFlag, FeatureFlagMode } from '@/lib/api/featureFlags';
import { normalizeGroceryItems } from '@/lib/api/grocery-quantities';
import { normalizeScheduleRecipe } from '@/lib/api/planner';
import { normalizeSupperPreparation } from '@/lib/api/supper-servings';
import type {
  CaptureActivityItemDto,
  FamilyMemberDto,
  FeatureFlagDto,
  ScheduleDays,
} from '@/lib/api/generated/models';
import {
  anchorCalendar,
  calendarTime,
  readCalendar,
  type CalendarContext,
} from '@/lib/deployment-calendar';
import { useCaptureStore } from '@/store/captureStore';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { useFeatureFlagStore } from '@/store/featureFlagStore';
import { useTodayStore } from '@/store/todayStore';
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
  if (!today) return false;
  if (normalizeScheduleRecipe(today.recipe) != null || today.status === 2) return false;
  if (today.status === 3) {
    return today.nonCooking?.kind === 'mystery';
  }
  return today.occurrenceId == null;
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
  if (!useTodayStore.getState().calendar) {
    useTodayStore.setState({ isLoading: true });
  }
  if (useWeekStore.getState().weekOffset === 0 && !useWeekStore.getState().weekStartDate) {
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

      if (context && normalizedWeek) {
        const todayEntry = normalizedWeek.days?.find((day) => String(day.date) === context.today);
        if (!normalizedWeek.days || normalizedWeek.days.length === 0 || todayEntry !== undefined) {
          const recipe = normalizeScheduleRecipe(todayEntry?.recipe);
          const todayStatus: 0 | 2 | 3 =
            todayEntry?.status === 2 ? 2 : todayEntry?.status === 3 ? 3 : 0;
          const nonCooking = todayStatus === 3 ? (todayEntry?.nonCooking ?? null) : null;
          const occurrenceId = (todayEntry?.occurrenceId as string | null | undefined) ?? null;
          const preparation = todayEntry?.preparation ?? null;

          useTodayStore
            .getState()
            .init(recipe, todayStatus, nonCooking, context, occurrenceId, preparation);
          useTodayStore.setState({
            calendarAnchor: anchorCalendar(context, started, received),
            lastSyncedAt: calendarTime.instant(),
            isLoading: false,
          });
        } else {
          useTodayStore.setState({ isLoading: false });
        }
      } else {
        useTodayStore.setState({ isLoading: false });
      }

      if (normalizedWeek && useWeekStore.getState().weekOffset === 0) {
        useWeekStore.getState().applySnapshot(normalizedWeek);
      }
      useWeekStore.setState({ isLoading: false });

      useShellBootstrapStore.setState({
        status: 'ready',
        demoMode: typeof data.demoMode === 'boolean' ? data.demoMode : null,
        settled: true,
        error: null,
      });
    } catch (err) {
      useFamilyStore.getState().endBootstrapError();
      useTodayStore.setState({ isLoading: false });
      useWeekStore.setState({ isLoading: false });
      useShellBootstrapStore.setState({
        status: 'error',
        settled: true,
        error: err instanceof Error ? err.message : 'Bootstrap failed',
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
