'use client';

import { AlertCircle, Check, FileText, Loader2 } from 'lucide-react';
import type { RecipeShareBundleDto } from '@/lib/api/generated/models/index';
import { t, tWithVars, type Locale } from '@/locales';

export interface MultiBundleReviewItem {
  id: string;
  fileName: string;
  bundle: RecipeShareBundleDto | null;
  error: string | null;
  isDuplicate: boolean;
  selected: boolean;
  status: 'pending' | 'importing' | 'imported' | 'failed';
  importError?: string | null;
}

interface MultiBundleImportReviewProps {
  items: MultiBundleReviewItem[];
  isImporting: boolean;
  onToggleItem: (id: string) => void;
  onImportSelected: () => void;
  onCancel: () => void;
  locale: Locale;
}

export function MultiBundleImportReview({
  items,
  isImporting,
  onToggleItem,
  onImportSelected,
  onCancel,
  locale,
}: MultiBundleImportReviewProps) {
  const selectedCount = items.filter(
    (item) => item.selected && item.bundle && item.status !== 'imported'
  ).length;

  return (
    <div
      data-testid="multi-bundle-import-review"
      className="flex flex-col gap-4 rounded-3xl border border-chrome-line bg-white p-5 shadow-sm"
    >
      <div className="flex min-w-0 flex-col gap-1">
        <h2 className="font-heading text-xl font-bold text-ink-body">
          {t('capture.manual.batchReviewTitle', 'Review recipe files', locale)}
        </h2>
        <p className="text-sm text-ink-muted">
          {tWithVars(
            'capture.manual.batchReviewCount',
            '{{count}} file(s) ready to review.',
            { count: items.length },
            locale
          )}
        </p>
      </div>

      <ul className="flex flex-col gap-3">
        {items.map((item) => {
          const title = item.bundle?.recipe?.name || item.fileName;
          const ingredientsCount = item.bundle?.recipe?.ingredients?.length ?? 0;
          const stepsCount = item.bundle?.recipe?.instructions?.length ?? 0;
          const canSelect = Boolean(item.bundle) && item.status !== 'imported' && !isImporting;

          return (
            <li
              key={item.id}
              data-testid="multi-bundle-review-item"
              className="flex min-w-0 flex-col gap-2 rounded-2xl border border-chrome-line bg-cream/60 p-3.5"
            >
              <label className="flex min-h-12 min-w-0 cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={item.selected}
                  disabled={!canSelect}
                  onChange={() => onToggleItem(item.id)}
                  className="mt-1 h-5 w-5 shrink-0 rounded border-chrome-line accent-hearth-fill"
                />
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <FileText size={16} aria-hidden="true" className="shrink-0 text-ink-muted" />
                    <span className="min-w-0 break-words text-sm font-bold text-ink-body">
                      {title}
                    </span>
                    {item.isDuplicate && (
                      <span className="rounded-full border border-sunlight-line bg-ochre-50 px-2.5 py-0.5 text-xs font-semibold text-sunlight-ink">
                        {t('capture.manual.possibleDuplicate', 'Already in library', locale)}
                      </span>
                    )}
                    {item.status === 'imported' && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-garden-line bg-sage-50 px-2.5 py-0.5 text-xs font-semibold text-garden-ink">
                        <Check size={12} aria-hidden="true" />
                        {t('capture.recipeImported', 'Recipe imported', locale)}
                      </span>
                    )}
                    {item.status === 'importing' && (
                      <Loader2
                        size={14}
                        aria-hidden="true"
                        className="animate-spin motion-reduce:animate-none text-hearth-ink"
                      />
                    )}
                  </div>
                  {item.bundle && (
                    <p className="text-xs text-ink-muted">
                      {tWithVars(
                        'capture.manual.bundleMeta',
                        '{{ingredients}} ingredients · {{steps}} steps',
                        { ingredients: ingredientsCount, steps: stepsCount },
                        locale
                      )}
                    </p>
                  )}
                  {(item.error || item.importError) && (
                    <p
                      role="alert"
                      className="flex items-center gap-1.5 text-xs font-medium text-hearth-ink"
                    >
                      <AlertCircle size={14} aria-hidden="true" className="shrink-0" />
                      <span>{item.importError || item.error}</span>
                    </p>
                  )}
                </div>
              </label>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button
          type="button"
          data-testid="multi-bundle-import-submit"
          disabled={isImporting || selectedCount === 0}
          onClick={onImportSelected}
          className="inline-flex min-h-12 min-w-0 flex-1 items-center justify-center gap-2 rounded-full bg-hearth-fill px-5 py-3 text-sm font-bold text-white transition-colors hover:bg-hearth-fill-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {isImporting && (
            <Loader2
              size={16}
              aria-hidden="true"
              className="animate-spin motion-reduce:animate-none"
            />
          )}
          <span>
            {tWithVars(
              'capture.manual.importSelectedCount',
              'Import selected ({{count}})',
              { count: selectedCount },
              locale
            )}
          </span>
        </button>
        <button
          type="button"
          disabled={isImporting}
          onClick={onCancel}
          className="inline-flex min-h-12 min-w-0 items-center justify-center rounded-full border border-chrome-line bg-white px-5 py-3 text-sm font-semibold text-ink-body transition-colors hover:bg-cream disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          {t('common.cancel', 'Cancel', locale)}
        </button>
      </div>
    </div>
  );
}
