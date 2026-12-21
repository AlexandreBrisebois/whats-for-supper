'use client';

import Link from 'next/link';
import { PauseCircle } from 'lucide-react';
import { ROUTES } from '@/lib/constants/routes';
import { t, type Locale } from '@/locales';

interface PausedAiCaptureNoticeProps {
  locale: Locale;
}

export function PausedAiCaptureNotice({ locale }: PausedAiCaptureNoticeProps) {
  return (
    <div
      role="status"
      data-testid="paused-ai-capture-notice"
      className="flex flex-col gap-3 rounded-2xl border border-sunlight-line bg-ochre-50 p-4 text-ink-body"
    >
      <div className="flex min-w-0 items-start gap-3">
        <PauseCircle size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-sunlight-ink" />
        <p className="min-w-0 flex-1 text-sm font-medium leading-relaxed">
          {t(
            'capture.manual.pausedNotice',
            'Smart recipe reading is paused right now. You can still write a recipe, save a website link, save a PDF card, or import recipe files.',
            locale
          )}
        </p>
      </div>
      <div>
        <Link
          href={ROUTES.PROFILE_SETTINGS}
          className="inline-flex min-h-12 min-w-0 items-center justify-center rounded-full border border-sunlight-line bg-white px-4 py-2 text-sm font-semibold text-sunlight-ink transition-colors hover:bg-ochre-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {t('capture.manual.reviewSettings', 'Review reading settings', locale)}
        </Link>
      </div>
    </div>
  );
}
