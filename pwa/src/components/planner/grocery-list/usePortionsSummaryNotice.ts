import { useCallback, useEffect, useRef } from 'react';
import { t } from '@/locales';
import { useUiStore } from '@/store/uiStore';

interface UsePortionsSummaryNoticeOptions {
  weekOffset: number;
  weekStartDate: string | null;
  storeWeekOffset: number;
  summary: string | null | undefined;
}

export function usePortionsSummaryNotice({
  weekOffset,
  weekStartDate,
  storeWeekOffset,
  summary,
}: UsePortionsSummaryNoticeOptions) {
  const noticeKey = weekStartDate ? `serving-grocery-summary:${weekStartDate}` : null;
  const announcedSummariesRef = useRef<Record<string, string>>({});
  const activeSummaryToastIdRef = useRef<string | null>(null);

  const dismissPortionsSummary = useCallback(() => {
    if (activeSummaryToastIdRef.current) {
      useUiStore.getState().removeToast(activeSummaryToastIdRef.current);
      activeSummaryToastIdRef.current = null;
    }
    if (!summary) return;
    announcedSummariesRef.current[weekStartDate ?? ''] = summary;
    if (noticeKey) {
      try {
        sessionStorage.setItem(noticeKey, summary);
      } catch {
        /* Preserve the local acknowledgement when storage is unavailable. */
      }
    }
  }, [summary, weekStartDate, noticeKey]);

  useEffect(() => {
    if (!summary || !weekStartDate || storeWeekOffset !== weekOffset) return;
    const weekKey = weekStartDate ?? '';
    let acknowledged: string | null = announcedSummariesRef.current[weekKey] ?? null;
    if (!acknowledged && noticeKey && typeof window !== 'undefined') {
      try {
        acknowledged = sessionStorage.getItem(noticeKey);
      } catch {
        /* Storage is optional; the list and local dismissal remain usable. */
      }
    }
    if (summary === acknowledged) return;
    if (activeSummaryToastIdRef.current) {
      useUiStore.getState().removeToast(activeSummaryToastIdRef.current);
    }
    activeSummaryToastIdRef.current = useUiStore.getState().addToast({
      type: 'success',
      message: t('portions.increased', 'Shopping list updated. Items needing more are unchecked.'),
    });
    announcedSummariesRef.current[weekKey] = summary;
    if (noticeKey) {
      try {
        sessionStorage.setItem(noticeKey, summary);
      } catch {
        /* Preserve the local acknowledgement when storage is unavailable. */
      }
    }
  }, [summary, weekStartDate, noticeKey, storeWeekOffset, weekOffset]);

  return dismissPortionsSummary;
}
