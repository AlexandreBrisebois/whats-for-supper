'use client';

import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import type { CaptureActivityItem } from '@/lib/api/captures';
import { t } from '@/locales';

interface PreparingCapturesGroupProps {
  items: CaptureActivityItem[];
  resolveRecipeHref: (item: CaptureActivityItem) => string;
}

export function PreparingCapturesGroup({ items, resolveRecipeHref }: PreparingCapturesGroupProps) {
  const { locale } = useLocale();

  if (items.length === 0) return null;

  return (
    <section
      className="flex flex-col gap-2.5"
      aria-label={t('home.captureActivity.sectionPreparing', 'Preparing', locale)}
    >
      <h3 className="text-xs font-semibold text-ink-muted">
        {t('home.captureActivity.sectionPreparing', 'Preparing', locale)}
      </h3>
      <ul className="flex flex-col gap-2.5">
        {items.map((item) => {
          const localizedStep = item.stepName
            ? t(
                `home.captureActivity.steps.${item.stepName}`,
                item.stepLabel ||
                  t('home.captureActivity.stepLabelFallback', 'Preparing recipe', locale),
                locale
              )
            : item.stepLabel ||
              t('home.captureActivity.stepLabelFallback', 'Preparing recipe', locale);
          const title =
            item.title?.trim() ||
            t('home.captureActivity.untitledCapture', 'Untitled recipe', locale);

          return (
            <li
              key={item.id}
              data-testid={`activity-preparing-${item.id}`}
              className="rounded-2xl border border-chrome-line bg-white p-4 shadow-sm"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <p className="break-words [overflow-wrap:anywhere] font-heading text-sm font-bold text-ink-body">
                    {title}
                  </p>
                  <p className="mt-0.5 text-xs font-medium text-ink-muted">{localizedStep}</p>
                </div>
                {item.isReady && item.recipeId && (
                  <Link
                    href={resolveRecipeHref(item)}
                    data-testid={`activity-recipe-link-${item.recipeId}`}
                    className="inline-flex min-h-12 shrink-0 items-center gap-1 rounded-xl px-2 text-xs font-semibold text-garden-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <span>
                      {t('home.captureActivity.sectionSearchable', 'Ready to view', locale)}
                    </span>
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                )}
              </div>
              <div
                aria-hidden="true"
                className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-cream-100"
              >
                <div
                  className={`h-full rounded-full bg-hearth-fill animate-pulse motion-reduce:animate-none ${
                    item.isReady ? 'w-4/5' : 'w-1/2'
                  }`}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
