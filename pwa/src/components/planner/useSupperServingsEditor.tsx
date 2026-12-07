'use client';

import type { UILocalScheduleDay } from '@/store/weekStore';
import { useSupperServingsDraft } from './supper-servings/useSupperServingsDraft';
import { SupperServingsStrip } from './supper-servings/SupperServingsStrip';
import { SupperServingsRows } from './supper-servings/SupperServingsRows';

/** A local dated draft; server acknowledgement owns saved counts and grocery freshness. */
export function useSupperServingsEditor(
  weekOffset: number,
  reference: string | undefined,
  schedule: UILocalScheduleDay[],
  onFinish?: () => void,
  todayDate?: string | null
) {
  const {
    editing,
    state,
    resolvedToday,
    draft,
    legacyUsualReview,
    restored,
    reviewRequired,
    reviewLoaded,
    reviewReadError,
    departure,
    pending,
    error,
    usual,
    valid,
    open,
    save,
    review,
    saveRecoveredDraft,
    discardChanges,
    changeDayServings,
    requestDeparture,
  } = useSupperServingsDraft(weekOffset, reference, schedule, onFinish, todayDate);

  const strip = (
    <SupperServingsStrip
      editing={editing}
      saveDisabled={
        pending || !state || !valid || reviewRequired || legacyUsualReview !== undefined
      }
      onSave={() => void save()}
      onOpen={() => void open()}
    />
  );

  const rows = (
    <SupperServingsRows
      state={state}
      schedule={schedule}
      resolvedToday={resolvedToday}
      draft={draft}
      legacyUsualReview={legacyUsualReview}
      restored={restored}
      reviewRequired={reviewRequired}
      reviewLoaded={reviewLoaded}
      reviewReadError={reviewReadError}
      departure={departure}
      pending={pending}
      error={error}
      usual={usual}
      valid={valid}
      onRetryOpen={() => void open()}
      onRetryReview={() => void review()}
      onSaveRecoveredDraft={saveRecoveredDraft}
      onSaveDeparture={(next) => void save(next)}
      onDiscardChanges={discardChanges}
      onChangeDayServings={changeDayServings}
    />
  );

  return { editing, strip, rows, requestDeparture, open };
}
