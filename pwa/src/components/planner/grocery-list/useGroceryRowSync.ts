import { useEffect, useMemo, useRef, useState } from 'react';
import { DateOnly } from '@microsoft/kiota-abstractions';
import { getSchedule } from '@/lib/api/planner';
import { normalizeGroceryItems } from '@/lib/api/grocery-quantities';
import { useSchedule } from '@/lib/api/schedule';
import { refreshSupperGroceries } from '@/lib/api/supper-servings';
import { demoSession } from '@/lib/api/demo-session';
import type {
  GroceryLineItemDto,
  GroceryMutationConflict,
  GroceryMutationResult,
} from '@/lib/api/generated/models';
import {
  classifyRecipeRowConflict,
  type GroceryRowErrorKind,
} from '@/lib/grocery/conflictReconciliation';
import {
  beginGroceryIntent,
  currentGroceryVersion,
  enqueueGroceryIntent,
  finishGroceryIntent,
  isLatestGroceryIntent,
  overlayGroceryIntents,
  rememberGroceryVersion,
} from '@/lib/grocery/rowState';
import { absoluteMonday } from '@/lib/deployment-calendar';
import { useDiscoveryStore } from '@/store/discoveryStore';
import { useFamilyStore } from '@/store/familyStore';
import { usePlannerStore } from '@/store/plannerStore';
import { useWeekStore } from '@/store/weekStore';
import { usePortionsSummaryNotice } from './usePortionsSummaryNotice';

interface UseGroceryRowSyncOptions {
  weekOffset: number;
  weekStartDate: string | null;
  referenceWeekStartDate: string | undefined;
  isEmbedded?: boolean;
}

interface RowErrorEntry {
  kind: GroceryRowErrorKind;
  rowVersion: string | null;
  checked: boolean | undefined;
}

function readChecksRecord(raw: unknown): Record<string, boolean> | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  if ('additionalData' in raw) {
    const inner = (raw as { additionalData?: unknown }).additionalData;
    if (inner && typeof inner === 'object') return inner as Record<string, boolean>;
  }
  return raw as Record<string, boolean>;
}

export function useGroceryRowSync({
  weekOffset,
  weekStartDate,
  referenceWeekStartDate,
  isEmbedded,
}: UseGroceryRowSyncOptions) {
  const { groceryState, setGroceryItemToggle } = usePlannerStore();
  const { toggleGroceryItem } = useSchedule();
  const servingRefresh = useWeekStore((s) => s.groceryRefresh);
  const storeWeekOffset = useWeekStore((state) => state.weekOffset);
  const isConnected = useDiscoveryStore((s) => s.isConnected);
  const authoritativeGroceryChecks = useWeekStore((s) => s.authoritativeGroceryChecks) ?? {};
  const groceryItems = useWeekStore((s) => s.groceryItems) ?? [];

  const [refreshError, setRefreshError] = useState(false);
  const [errorState, setErrorState] = useState<{
    week: string | null;
    entries: Map<string, RowErrorEntry>;
  }>({
    week: weekStartDate,
    entries: new Map(),
  });
  const errorItems = useMemo(() => {
    if (errorState.week !== weekStartDate) return new Map<string, GroceryRowErrorKind>();
    const next = new Map<string, GroceryRowErrorKind>();
    for (const [id, entry] of errorState.entries) {
      const matchingRow = groceryItems.find((row) => row.rowId === id);
      if (authoritativeGroceryChecks[id] !== entry.checked) continue;
      if (matchingRow !== undefined && (matchingRow.rowVersion ?? null) !== entry.rowVersion) {
        continue;
      }
      if (groceryItems.length > 0 && matchingRow === undefined) continue;
      next.set(id, entry.kind);
    }
    return next;
  }, [errorState, weekStartDate, authoritativeGroceryChecks, groceryItems]);
  const mountedRef = useRef(true);

  const dismissPortionsSummary = usePortionsSummaryNotice({
    weekOffset,
    weekStartDate,
    storeWeekOffset,
    summary: servingRefresh?.resetSummaryVersion,
  });

  useEffect(() => {
    void useWeekStore.getState().refreshGroceries();
  }, [weekOffset, weekStartDate, referenceWeekStartDate]);

  useEffect(() => {
    const intervalMs = !isConnected ? 12_000 : !isEmbedded ? 30_000 : null;
    if (!intervalMs || !weekStartDate || !referenceWeekStartDate) return;
    const timer = setInterval(() => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'visible' &&
        !demoSession.resetRequired
      ) {
        void useWeekStore.getState().refreshGroceries();
      }
    }, intervalMs);
    return () => clearInterval(timer);
  }, [isConnected, isEmbedded, weekOffset, weekStartDate, referenceWeekStartDate]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const retryPortions = async () => {
    setRefreshError(false);
    const week = useWeekStore.getState().schedule[0]?.date;
    const member = useFamilyStore.getState().selectedFamilyMemberId;
    const initialRefresh = useWeekStore.getState().groceryRefresh;
    const generation = demoSession.generation;
    if (!week) return;
    const ownsReply = () => {
      const current = useWeekStore.getState();
      const freshness = current.groceryRefresh;
      const sameWork =
        freshness === initialRefresh ||
        Boolean(
          initialRefresh?.version &&
          freshness?.version === initialRefresh.version &&
          freshness.status === initialRefresh.status &&
          freshness.appliedVersion === initialRefresh.appliedVersion &&
          freshness.resetSummaryVersion === initialRefresh.resetSummaryVersion &&
          freshness.workflowId === initialRefresh.workflowId
        );
      return (
        current.schedule[0]?.date === week &&
        sameWork &&
        useFamilyStore.getState().selectedFamilyMemberId === member &&
        demoSession.generation === generation &&
        !demoSession.resetRequired
      );
    };
    try {
      await refreshSupperGroceries(week);
      if (ownsReply())
        useWeekStore.setState((state) => ({
          groceryRefresh: { ...state.groceryRefresh, status: 'updating' },
        }));
    } catch {
      if (mountedRef.current && ownsReply()) setRefreshError(true);
    }
  };

  const handleToggle = async (item: GroceryLineItemDto) => {
    dismissPortionsSummary();
    const captured = useWeekStore.getState();
    const week = absoluteMonday(item.weekStartDate) ?? captured.weekStartDate;
    const reference = captured.calendar?.referenceWeekStartDate;
    const id = item.rowId;
    if (!id || !week || !reference || !item.rowVersion) return;
    const tappedItem =
      (captured.weekStartDate === week
        ? captured.groceryItems.find((candidate) => candidate.rowId === id)
        : undefined) ?? item;
    const intended = !usePlannerStore.getState().groceryState[id];
    const intentEpoch = captured.groceryPresentationEpoch;
    const currentEpoch = () => useWeekStore.getState().groceryPresentationEpoch === intentEpoch;
    const token = beginGroceryIntent(week, id, intended);
    if (mountedRef.current) {
      setErrorState((previous) => {
        if (previous.week === weekStartDate && !previous.entries.has(id)) return previous;
        const next = previous.week === weekStartDate ? new Map(previous.entries) : new Map();
        next.delete(id);
        return { week: weekStartDate, entries: next };
      });
    }
    setGroceryItemToggle(id, intended);
    const reconcile = () => {
      const state = useWeekStore.getState();
      if (state.weekStartDate === week && state.groceryVersionWeek === week)
        usePlannerStore
          .getState()
          .setGroceryState(overlayGroceryIntents(week, state.authoritativeGroceryChecks));
    };
    const recordRowError = (
      kind: GroceryRowErrorKind,
      rowVersion: string | null,
      checked: boolean | undefined
    ) => {
      if (
        mountedRef.current &&
        useWeekStore.getState().weekStartDate === week &&
        isLatestGroceryIntent(week, id, token)
      ) {
        setErrorState((previous) => {
          const next = previous.week === weekStartDate ? new Map(previous.entries) : new Map();
          next.set(id, { kind, rowVersion, checked });
          return { week: weekStartDate, entries: next };
        });
      }
    };
    const applyOutcome = (outcome: GroceryMutationResult) => {
      if (!outcome?.rowVersion || !outcome.listVersion || !outcome.rows || !outcome.checks)
        throw new Error('Missing authoritative grocery outcome.');
      rememberGroceryVersion(week, id, outcome.rowVersion);
      useWeekStore.getState().applyGrocerySnapshot({
        weekStartDate: outcome.weekStartDate,
        groceryListVersion: outcome.listVersion,
        presentationVersion: outcome.presentationVersion ?? undefined,
        presentationEpoch: outcome.presentationEpoch ?? undefined,
        groceryItems: outcome.rows,
        groceryState: outcome.checks,
      });
    };
    const resolveFailure = async (
      error: unknown
    ): Promise<{
      isGroceryConflict: boolean;
      hasAuthoritative: boolean;
      authoritativeRow: GroceryLineItemDto | undefined;
      authoritativeChecked: boolean | undefined;
    }> => {
      const conflict = error as GroceryMutationConflict | null | undefined;
      const isGroceryConflict = conflict?.code === 'grocery_conflict';
      const conflictCurrent = isGroceryConflict ? conflict?.current : null;
      if (isGroceryConflict && conflictCurrent) {
        const normalizedRows = normalizeGroceryItems(conflictCurrent.rows) ?? [];
        const authoritativeRow = normalizedRows.find((candidate) => candidate.rowId === id);
        if (authoritativeRow?.rowVersion) {
          rememberGroceryVersion(week, id, authoritativeRow.rowVersion);
        } else if (conflictCurrent.rowVersion) {
          rememberGroceryVersion(week, id, conflictCurrent.rowVersion);
        }
        useWeekStore.getState().applyGrocerySnapshot({
          weekStartDate: conflictCurrent.weekStartDate,
          groceryListVersion: conflictCurrent.listVersion,
          presentationVersion: conflictCurrent.presentationVersion ?? undefined,
          presentationEpoch: conflictCurrent.presentationEpoch ?? undefined,
          groceryItems: normalizedRows,
          groceryState: conflictCurrent.checks,
        });
        const checks = readChecksRecord(conflictCurrent.checks);
        return {
          isGroceryConflict: true,
          hasAuthoritative: true,
          authoritativeRow,
          authoritativeChecked: checks?.[id],
        };
      }
      if (isGroceryConflict && conflict?.absent) {
        return {
          isGroceryConflict: true,
          hasAuthoritative: true,
          authoritativeRow: undefined,
          authoritativeChecked: undefined,
        };
      }
      try {
        const expectedPresentationEpoch = useWeekStore.getState().groceryPresentationEpoch;
        const snapshot = await getSchedule(weekOffset, reference, true);
        if (!currentEpoch()) {
          return {
            isGroceryConflict,
            hasAuthoritative: false,
            authoritativeRow: undefined,
            authoritativeChecked: undefined,
          };
        }
        if (
          snapshot &&
          useWeekStore.getState().applyGrocerySnapshot(snapshot, { expectedPresentationEpoch }) &&
          currentEpoch()
        ) {
          const authoritativeRow = snapshot.groceryItems?.find(
            (candidate) => candidate.rowId === id
          );
          if (authoritativeRow?.rowVersion)
            rememberGroceryVersion(week, id, authoritativeRow.rowVersion);
          const checks = readChecksRecord(snapshot.groceryState);
          return {
            isGroceryConflict,
            hasAuthoritative: true,
            authoritativeRow,
            authoritativeChecked: checks?.[id],
          };
        }
      } catch {}
      return {
        isGroceryConflict,
        hasAuthoritative: false,
        authoritativeRow: undefined,
        authoritativeChecked: undefined,
      };
    };
    try {
      await enqueueGroceryIntent(week, id, async () => {
        if (!currentEpoch()) return;
        const current = useWeekStore.getState();
        const row =
          current.weekStartDate === week
            ? current.groceryItems.find((candidate) => candidate.rowId === id)
            : undefined;
        try {
          const outcome = await toggleGroceryItem(
            weekOffset,
            {
              rowId: id,
              weekStartDate: DateOnly.parse(week)!,
              checked: intended,
              expectedPresentationEpoch: intentEpoch,
              expectedRowVersion: currentGroceryVersion(
                week,
                id,
                row?.rowVersion ?? item.rowVersion!
              ),
              clientMutationId: crypto.randomUUID(),
            },
            reference
          );
          if (!currentEpoch()) return;
          applyOutcome(outcome);
        } catch (error) {
          if (!currentEpoch()) return;
          const resolved = await resolveFailure(error);
          if (!currentEpoch()) return;
          if (!resolved.hasAuthoritative) {
            const latest = useWeekStore.getState();
            const latestRow =
              latest.weekStartDate === week
                ? latest.groceryItems.find((candidate) => candidate.rowId === id)
                : undefined;
            recordRowError(
              'save_error',
              latestRow?.rowVersion ?? null,
              latest.weekStartDate === week ? latest.authoritativeGroceryChecks[id] : undefined
            );
            throw error;
          }
          const classification = classifyRecipeRowConflict(
            tappedItem,
            resolved.authoritativeRow,
            resolved.authoritativeChecked,
            intended
          );
          if (classification === 'convergent' || classification === 'absent') return;
          if (classification === 'demand_changed') {
            recordRowError(
              'quantity_updated',
              resolved.authoritativeRow?.rowVersion ?? null,
              resolved.authoritativeChecked
            );
            return;
          }
          if (
            resolved.isGroceryConflict &&
            currentEpoch() &&
            isLatestGroceryIntent(week, id, token) &&
            resolved.authoritativeRow?.rowVersion
          ) {
            try {
              const retried = await toggleGroceryItem(
                weekOffset,
                {
                  rowId: id,
                  weekStartDate: DateOnly.parse(week)!,
                  checked: intended,
                  expectedPresentationEpoch: intentEpoch,
                  expectedRowVersion: resolved.authoritativeRow.rowVersion,
                  clientMutationId: crypto.randomUUID(),
                },
                reference
              );
              if (!currentEpoch()) return;
              applyOutcome(retried);
              return;
            } catch (retryError) {
              if (!currentEpoch()) return;
              const retryResolved = await resolveFailure(retryError);
              if (!currentEpoch()) return;
              if (retryResolved.hasAuthoritative) {
                const retryClassification = classifyRecipeRowConflict(
                  tappedItem,
                  retryResolved.authoritativeRow,
                  retryResolved.authoritativeChecked,
                  intended
                );
                if (retryClassification === 'convergent' || retryClassification === 'absent') {
                  return;
                }
                if (retryClassification === 'demand_changed') {
                  recordRowError(
                    'quantity_updated',
                    retryResolved.authoritativeRow?.rowVersion ?? null,
                    retryResolved.authoritativeChecked
                  );
                  return;
                }
                recordRowError(
                  'save_error',
                  retryResolved.authoritativeRow?.rowVersion ?? null,
                  retryResolved.authoritativeChecked
                );
                throw retryError;
              }
              const latest = useWeekStore.getState();
              const latestRow =
                latest.weekStartDate === week
                  ? latest.groceryItems.find((candidate) => candidate.rowId === id)
                  : undefined;
              recordRowError(
                'save_error',
                latestRow?.rowVersion ?? null,
                latest.weekStartDate === week ? latest.authoritativeGroceryChecks[id] : undefined
              );
              throw retryError;
            }
          }
          if (resolved.isGroceryConflict && !isLatestGroceryIntent(week, id, token)) {
            return;
          }
          recordRowError(
            'save_error',
            resolved.authoritativeRow?.rowVersion ?? null,
            resolved.authoritativeChecked
          );
          throw error;
        }
      });
    } catch (error) {
      console.error('Failed to save grocery state:', error);
    } finally {
      finishGroceryIntent(week, id, token);
      reconcile();
    }
  };

  return {
    groceryState,
    servingRefresh,
    refreshError,
    errorItems,
    dismissPortionsSummary,
    retryPortions,
    handleToggle,
  };
}
