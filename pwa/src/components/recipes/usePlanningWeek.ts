import { useEffect, useState } from 'react';
import type { ScheduleDayDto } from '@/lib/api/generated/models';
import { getSchedule } from '@/lib/api/planner';
import { addCivilDays, assertValidScheduleWeek } from '@/lib/deployment-calendar';
import { useLocale } from '@/components/common/LocaleProvider';

type WeekResult = {
  week: number;
  reference: string;
  today?: string;
  days?: ScheduleDayDto[];
  error?: boolean;
};

export function usePlanningWeek(reference: string, weekOffset: number) {
  const { locale } = useLocale();
  const [week, setWeek] = useState(weekOffset);
  const [prevWeekOffset, setPrevWeekOffset] = useState(weekOffset);
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<WeekResult | null>(null);

  if (prevWeekOffset !== weekOffset) {
    setPrevWeekOffset(weekOffset);
    setWeek(weekOffset);
  }

  useEffect(() => {
    let active = true;
    void getSchedule(week, reference)
      .then((schedule) => {
        const { calendar, days } = assertValidScheduleWeek(schedule, week, reference);
        if (active) setResult({ week, reference, today: calendar.today, days });
      })
      .catch(() => {
        if (active) setResult({ week, reference, error: true });
      });
    return () => {
      active = false;
    };
  }, [week, reference, attempt]);

  const current = result?.week === week && result.reference === reference ? result : null;
  const startStr = addCivilDays(reference, week * 7);
  const endStr = startStr ? addCivilDays(startStr, 6) : null;
  const weekRange =
    startStr && endStr
      ? new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CA' : 'en-CA', {
          month: 'short',
          day: 'numeric',
          timeZone: 'UTC',
        }).formatRange(new Date(`${startStr}T00:00:00Z`), new Date(`${endStr}T00:00:00Z`))
      : '';

  return {
    week,
    setWeek,
    retry: () => setAttempt((prev) => prev + 1),
    current,
    weekRange,
  };
}
