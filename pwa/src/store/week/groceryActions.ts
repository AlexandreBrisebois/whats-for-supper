import { absoluteMonday } from '@/lib/deployment-calendar';
import { groceryPresentation, retainGroceryPresentation } from '@/lib/grocery/presentation';
import {
  groceryVersion,
  overlayGroceryIntents,
  retireGroceryIntents,
} from '@/lib/grocery/rowState';
import { getSchedule } from '@/lib/api/planner';
import { usePlannerStore } from '@/store/plannerStore';
import {
  isStaleRevision,
  nextRevision,
  extraIsEligibleForView,
  reconcileExtras,
} from './projections';
import type { WeekState, WeekStoreGet, WeekStoreSet } from './types';

export function createGroceryActions(
  set: WeekStoreSet,
  get: WeekStoreGet
): Pick<
  WeekState,
  | 'applyGrocerySnapshot'
  | 'refreshGroceries'
  | 'reclassifyGroceryItem'
  | 'upsertGroceryExtra'
  | 'removeGroceryExtra'
  | 'setGroceryExtraPending'
  | 'applyGroceryExtrasUpdate'
> {
  return {
    applyGrocerySnapshot(snapshot, authority) {
      const week = absoluteMonday(snapshot.weekStartDate);
      const version = groceryVersion(snapshot.groceryListVersion);
      if (!week || week !== get().weekStartDate) return false;
      if (version === null && snapshot.groceryListVersion !== null) return false;
      const previous =
        get().groceryVersionWeek === week ? groceryVersion(get().groceryListVersion) : null;
      const presentation = groceryPresentation(
        snapshot.presentationVersion,
        snapshot.presentationEpoch
      );
      if (!presentation) return false;
      const current = get();
      const priorPresentation =
        current.groceryPresentationEpoch !== null
          ? groceryPresentation(
              current.groceryPresentationVersion ?? undefined,
              current.groceryPresentationEpoch ?? undefined
            )
          : null;
      const changedEpoch =
        priorPresentation !== null && priorPresentation.epoch !== presentation.epoch;
      if (
        changedEpoch &&
        (!authority || authority.expectedPresentationEpoch !== current.groceryPresentationEpoch)
      )
        return false;
      if (!changedEpoch && previous !== null && (version === null || version < previous))
        return false;
      const stalePresentation =
        priorPresentation !== null &&
        !changedEpoch &&
        presentation.version < priorPresentation.version;
      if (stalePresentation && previous === version) return false;
      const raw = snapshot.groceryState as { additionalData?: unknown } | undefined;
      const checks = (raw?.additionalData ?? raw) as Record<string, boolean> | undefined;
      if (
        !checks ||
        typeof checks !== 'object' ||
        Object.values(checks).some((value) => typeof value !== 'boolean')
      )
        return false;
      if (
        version === null &&
        ((snapshot.groceryItems?.length ?? 0) !== 0 || Object.keys(checks).length !== 0)
      )
        return false;
      const known = get().authoritativeGroceryChecks;
      if (
        !changedEpoch &&
        previous !== null &&
        previous === version &&
        (Object.keys(checks).length !== Object.keys(known).length ||
          Object.entries(checks).some(([id, checked]) => known[id] !== checked))
      )
        return false;
      const isPureSameVersionEcho =
        !changedEpoch &&
        previous !== null &&
        previous === version &&
        !stalePresentation &&
        (priorPresentation === null || presentation.version === priorPresentation.version) &&
        snapshot.groceryRefresh === undefined &&
        current.groceryItems.length === (snapshot.groceryItems?.length ?? 0);
      if (isPureSameVersionEcho) {
        const nextChecks = overlayGroceryIntents(week, checks);
        const currentChecks = usePlannerStore.getState().groceryState;
        const checksDiffer =
          Object.keys(nextChecks).length !== Object.keys(currentChecks).length ||
          Object.entries(nextChecks).some(([id, checked]) => currentChecks[id] !== checked);
        if (checksDiffer) {
          usePlannerStore.getState().setGroceryState(nextChecks);
        }
        return true;
      }
      if (changedEpoch) retireGroceryIntents();
      set({
        groceryItems: stalePresentation
          ? retainGroceryPresentation(snapshot.groceryItems ?? [], current.groceryItems)
          : (snapshot.groceryItems ?? []),
        groceryPresentationEpoch: stalePresentation
          ? current.groceryPresentationEpoch
          : presentation.epoch,
        groceryPresentationVersion: stalePresentation
          ? current.groceryPresentationVersion
          : presentation.version.toString(),
        groceryListVersion: snapshot.groceryListVersion ?? null,
        groceryVersionWeek: week,
        authoritativeGroceryChecks: checks,
        ...(snapshot.groceryRefresh !== undefined
          ? { groceryRefresh: snapshot.groceryRefresh }
          : {}),
      });
      usePlannerStore.getState().setGroceryState(overlayGroceryIntents(week, checks));
      return true;
    },
    async refreshGroceries() {
      const {
        weekOffset,
        weekStartDate,
        calendar,
        groceryRefresh,
        groceryExtras,
        pendingGroceryExtraIds,
      } = get();
      const expectedPresentationEpoch = get().groceryPresentationEpoch;
      const reference = calendar?.referenceWeekStartDate;
      if (!weekStartDate || !reference) return;
      try {
        const snapshot = await getSchedule(weekOffset, reference);
        const current = get();
        if (
          !snapshot ||
          isStaleRevision(snapshot.revision, current.acceptedRevision) ||
          current.weekOffset !== weekOffset ||
          current.weekStartDate !== weekStartDate ||
          current.calendar?.referenceWeekStartDate !== reference ||
          current.groceryRefresh !== groceryRefresh ||
          current.groceryExtras !== groceryExtras ||
          current.pendingGroceryExtraIds !== pendingGroceryExtraIds
        )
          return;
        if (absoluteMonday(snapshot.weekStartDate) !== weekStartDate) return;
        set({
          acceptedRevision: nextRevision(snapshot.revision, current.acceptedRevision),
          groceryExtras: reconcileExtras(
            current.groceryExtras,
            snapshot.groceryExtras ?? [],
            current.pendingGroceryExtraIds,
            weekStartDate,
            current.calendar?.currentWeekStartDate ?? null
          ),
        });
        get().applyGrocerySnapshot(snapshot, { expectedPresentationEpoch });
      } catch {}
    },
    reclassifyGroceryItem(normalizedKey, section) {
      set((state) => ({
        groceryItems: state.groceryItems.map((item) =>
          item.normalizedKey === normalizedKey && item.section !== section
            ? { ...item, section }
            : item
        ),
      }));
    },

    upsertGroceryExtra(extra) {
      if (!extra.id) return;
      set((state) => {
        if (
          !extraIsEligibleForView(
            extra,
            state.weekStartDate,
            state.calendar?.currentWeekStartDate ?? null
          )
        )
          return state;
        const existing = state.groceryExtras.find((item) => item.id === extra.id);
        if ((existing?.version ?? -1) > (extra.version ?? -1)) return state;
        return {
          groceryExtras: existing
            ? state.groceryExtras.map((item) => (item.id === extra.id ? extra : item))
            : [...state.groceryExtras, extra],
        };
      });
    },

    removeGroceryExtra(id) {
      set((state) => ({ groceryExtras: state.groceryExtras.filter((item) => item.id !== id) }));
    },

    setGroceryExtraPending(id, pending) {
      set((state) => {
        const next = new Set(state.pendingGroceryExtraIds);
        if (pending) next.add(id);
        else next.delete(id);
        return { pendingGroceryExtraIds: next };
      });
    },

    applyGroceryExtrasUpdate(occurrenceWeek, extras) {
      const state = get();
      const selected = absoluteMonday(state.weekStartDate);
      const current = absoluteMonday(state.calendar?.currentWeekStartDate);
      if (!selected || !current || !absoluteMonday(occurrenceWeek)) {
        void state.sync();
        return;
      }
      const eligible = occurrenceWeek === current && selected >= current;
      if (!eligible) return;
      if (
        extras.some(
          (extra) =>
            !extra.id ||
            !absoluteMonday(String(extra.occurrenceWeekStartDate ?? '')) ||
            absoluteMonday(String(extra.occurrenceWeekStartDate ?? '')) !== occurrenceWeek
        )
      ) {
        void state.sync();
        return;
      }
      set((latest) => ({
        groceryExtras: reconcileExtras(
          latest.groceryExtras,
          extras,
          latest.pendingGroceryExtraIds,
          selected,
          current
        ),
      }));
    },
  };
}
