'use client';

import { X } from 'lucide-react';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface CaptureHeaderProps {
  title: string;
  subtitle?: string;
  headingTestId?: string;
  savedCount?: number;
  onCancel: () => void;
  cancelDisabled?: boolean;
}

export function CaptureHeader({
  title,
  subtitle,
  headingTestId,
  savedCount = 0,
  onCancel,
  cancelDisabled = false,
}: CaptureHeaderProps) {
  const { locale } = useLocale();
  const savedLabel =
    savedCount === 1
      ? t('capture.savedCountOne', '1 saved', locale)
      : tWithVars('capture.savedCount', '{{count}} saved', { count: savedCount }, locale);

  return (
    <header className="flex items-start justify-between gap-3 pt-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <h1
            data-testid={headingTestId}
            className="font-heading text-2xl sm:text-3xl font-bold tracking-tight text-ink-body"
          >
            {title}
          </h1>
          {savedCount > 0 && (
            <span
              data-testid="capture-saved-count"
              className="inline-flex min-h-7 items-center rounded-full border border-garden-line bg-sage-50 px-3 py-0.5 text-xs font-bold text-garden-ink whitespace-nowrap"
            >
              {savedLabel}
            </span>
          )}
        </div>
        {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
      </div>
      <button
        type="button"
        data-testid="capture-cancel-btn"
        aria-label={t('capture.cancelCapture', 'Cancel capture', locale)}
        disabled={cancelDisabled}
        onClick={onCancel}
        className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-muted transition-colors hover:bg-terracotta-50 hover:text-hearth-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body disabled:cursor-not-allowed disabled:opacity-50"
      >
        <X size={20} aria-hidden="true" />
      </button>
    </header>
  );
}
