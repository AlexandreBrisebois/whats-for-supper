'use client';

import { ChevronRight } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { cn } from '@/lib/utils';
import type { UILocalScheduleDay } from '@/store/weekStore';

interface PlannerDayDateColumnProps {
  day: UILocalScheduleDay;
  isToday: boolean;
  effectiveDropTarget: boolean;
}

export function PlannerDayDateColumn({
  day,
  isToday,
  effectiveDropTarget,
}: PlannerDayDateColumnProps) {
  const { locale } = useLocale();
  const dateObj = day.date ? new Date(day.date) : null;
  const intlLocale = locale === 'fr' ? 'fr-CA' : 'en-CA';

  return (
    <div
      data-testid="planner-date"
      aria-current={isToday ? 'date' : undefined}
      data-drop-target={effectiveDropTarget}
      className={cn(
        'relative flex flex-col items-center justify-center w-10 shrink-0 rounded-xl',
        effectiveDropTarget && 'bg-sage/20 outline outline-2 outline-sage-700'
      )}
    >
      {effectiveDropTarget && (
        <ChevronRight
          data-testid="planner-drop-arrow"
          aria-hidden="true"
          size={8}
          strokeWidth={3}
          className="absolute -right-2 top-1/2 -translate-y-1/2 text-garden-ink"
        />
      )}
      <div
        data-testid="planner-date-marker"
        className="w-full flex flex-col items-center justify-center rounded-xl py-2"
      >
        <span className="max-w-full break-all text-center text-xs font-semibold tracking-normal text-ink-muted leading-none mb-1">
          {dateObj
            ? new Intl.DateTimeFormat(intlLocale, {
                weekday: 'short',
                timeZone: 'UTC',
              }).format(dateObj)
            : day.day}
        </span>
        <span className="max-w-full break-all text-center text-lg font-heading font-extrabold text-ink-body leading-none">
          {dateObj ? dateObj.getUTCDate() : ''}
        </span>
        <span className="max-w-full break-all text-center text-xs font-semibold tracking-normal text-ink-muted leading-none mt-1">
          {dateObj
            ? dateObj.toLocaleDateString(intlLocale, {
                month: 'short',
                timeZone: 'UTC',
              })
            : ''}
        </span>
      </div>
    </div>
  );
}
