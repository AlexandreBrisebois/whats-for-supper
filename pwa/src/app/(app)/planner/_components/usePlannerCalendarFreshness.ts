'use client';

import { useEffect, useState } from 'react';
import { calendarAnchorIsFresh, calendarTime, readCalendar } from '@/lib/deployment-calendar';
import { useShellBootstrapStore } from '@/components/AppShellBootstrap';
import { useWeekStore } from '@/store/weekStore';

export function usePlannerCalendarFreshness() {
  const bootstrapStatus = useShellBootstrapStore((s) => s.status);
  const calendar = useWeekStore((s) => s.calendar);
  const calendarAnchor = useWeekStore((s) => s.calendarAnchor);
  const calendarVersion = useWeekStore((s) => s.calendarVersion);
  const ensureCalendar = useWeekStore((s) => s.ensureCalendar);
  const [, expireCalendar] = useState(0);
  const authoritativeToday = calendarAnchorIsFresh(calendarAnchor)
    ? (readCalendar(calendar)?.today ?? null)
    : null;

  useEffect(() => {
    if (bootstrapStatus === 'loading' || useShellBootstrapStore.getState().status === 'loading') {
      return;
    }
    const refresh = () => {
      void ensureCalendar().catch(() => {});
    };
    if (!calendar || !calendarAnchor || !calendarAnchorIsFresh(calendarAnchor)) {
      refresh();
      return;
    }
    // One timer for the shared monotonic anchor. Replacements retire the old timer;
    // a failed refresh leaves retained meals usable with neutral date presentation.
    const remaining =
      calendarAnchor.expiresAfterMs - (calendarTime.elapsed() - calendarAnchor.receivedAtElapsed);
    const timer = window.setTimeout(
      () => {
        expireCalendar((revision) => revision + 1);
        refresh();
      },
      Math.max(0, Math.ceil(remaining))
    );
    return () => window.clearTimeout(timer);
  }, [bootstrapStatus, calendar, calendarAnchor, calendarVersion, ensureCalendar]);

  return {
    bootstrapStatus,
    calendar,
    calendarVersion,
    authoritativeToday,
  };
}
