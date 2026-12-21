'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import { useDemoMode } from './DemoModeProvider';

export function DemoAiActionGate({
  children,
  className = '',
}: {
  children: ReactNode;
  className?: string;
}) {
  const { locale } = useLocale();
  const { mode, loading, error, retry } = useDemoMode();
  if (mode === false) return <>{children}</>;
  return (
    <section
      className={`rounded-2xl border border-chrome-line bg-cream p-4 text-ink-body ${className}`}
      data-testid="demo-ai-unavailable"
      aria-busy={loading}
    >
      <p role="status" className="text-sm leading-relaxed">
        {mode === true
          ? t(
              'demoContext.aiUnavailable',
              'AI recipe import and generation are turned off in this demo. Explore the recipes we’ve prepared for you instead.',
              locale
            )
          : error
            ? t(
                'demoContext.statusFailed',
                'We could not check whether AI recipe import is available. Retry or explore the prepared recipes.',
                locale
              )
            : t('demoContext.checking', 'Checking whether AI recipe import is available…', locale)}
      </p>
      <div className="mt-3 flex flex-wrap gap-3">
        {error && (
          <button
            type="button"
            onClick={retry}
            className="min-h-12 rounded-xl border border-chrome-line bg-white px-4 text-sm font-semibold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
          >
            {t('common.retry', 'Retry', locale)}
          </button>
        )}
        <Link
          href="/recipes"
          className="inline-flex min-h-12 items-center justify-center rounded-xl border border-chrome-line bg-white px-4 text-sm font-semibold text-ink-body transition-colors hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {t('demoContext.browse', 'Explore prepared recipes', locale)}
        </Link>
      </div>
    </section>
  );
}
