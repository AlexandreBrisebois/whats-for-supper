'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight, ClipboardCheck } from 'lucide-react';
import { searchRecipes } from '@/lib/api/recipes';
import { useLocale } from '@/components/common/LocaleProvider';
import { t, tWithVars } from '@/locales';

const READY_TO_REVIEW_CHECK_LIMIT = 10;

interface ReadyToReviewState {
  count: number;
  hasMore: boolean;
}

export function ReadyToReviewBadge() {
  const { locale } = useLocale();
  const [state, setState] = useState<ReadyToReviewState | null>(null);

  useEffect(() => {
    let cancelled = false;
    void searchRecipes({
      query: '',
      filters: { readyToReviewOnly: true },
      limit: READY_TO_REVIEW_CHECK_LIMIT,
    })
      .then((response) => {
        if (cancelled) return;
        const count = response.results.length;
        if (count === 0) {
          setState(null);
          return;
        }
        setState({
          count,
          hasMore: Boolean(response.nextCursor),
        });
      })
      .catch(() => {
        if (!cancelled) setState(null);
      });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!state || state.count === 0) return null;

  const label = state.hasMore
    ? t('home.readyToReview.manyPlus', '10+ recipes ready for review', locale)
    : state.count === 1
      ? t('home.readyToReview.one', '1 recipe ready for review', locale)
      : tWithVars(
          'home.readyToReview.many',
          '{{count}} recipes ready for review',
          { count: state.count },
          locale
        );

  return (
    <Link
      href="/recipes?readyToReviewOnly=true"
      data-testid="home-ready-to-review-badge"
      className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[2.5rem] border border-chrome-line bg-white px-5 py-3.5 text-left text-ink-body shadow-sm transition-colors hover:border-hearth-line focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
    >
      <span
        aria-hidden="true"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-garden-line bg-sage-50 text-garden-ink"
      >
        <ClipboardCheck size={16} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-sm font-bold leading-snug text-ink-body">
        {label}
      </span>
      <ChevronRight size={18} aria-hidden="true" className="shrink-0 text-icon-affordance" />
    </Link>
  );
}
