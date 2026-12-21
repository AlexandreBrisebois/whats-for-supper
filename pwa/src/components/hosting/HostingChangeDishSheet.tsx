'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { PivotSheetShell } from '@/components/ui/PivotSheetShell';
import { changeHostingDish, getHostingOverview, type HostingOverviewDto } from '@/lib/api/hosting';
import { syncHostingWeek } from '@/lib/planner/syncHostingWeek';
import { t } from '@/locales';

export interface HostingChangeDishSheetProps {
  occasionId: string;
  occasionTitle: string;
  currentRecipeId?: string | null;
  testIdPrefix?: string;
  zIndexClass?: string;
  onClose: () => void;
  onChanged: (overview: HostingOverviewDto) => void;
}

export function HostingChangeDishSheet({
  occasionId,
  occasionTitle,
  currentRecipeId,
  testIdPrefix = 'hosting-change-dish',
  zIndexClass = 'z-[90]',
  onClose,
  onChanged,
}: HostingChangeDishSheetProps) {
  const { locale } = useLocale();
  const [options, setOptions] = useState<
    Array<{ recipeId: string; title: string; heroUrl?: string | null }>
  >([]);
  const requestKey = `${occasionId}:${currentRecipeId ?? ''}`;
  const [settledKey, setSettledKey] = useState('');
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = settledKey !== requestKey;

  useEffect(() => {
    let active = true;
    const key = requestKey;
    void getHostingOverview(occasionId)
      .then((overview) => {
        if (!active) return;
        const activeId =
          currentRecipeId ?? (overview.chosenRecipeId ? String(overview.chosenRecipeId) : null);
        const items = (overview.shortlist ?? [])
          .map((item) => ({
            recipeId: String(item.recipeId ?? ''),
            title: item.title ?? t('recipes.unknownRecipe', 'Unknown Recipe', locale),
            heroUrl: item.heroUrl ?? null,
          }))
          .filter((item) => Boolean(item.recipeId) && item.recipeId !== activeId);
        setOptions(items);
        setError(null);
        setSettledKey(key);
      })
      .catch(() => {
        if (!active) return;
        setError(t('hostingHost.changeDishError', 'Could not change the dish. Try again.', locale));
        setSettledKey(key);
      });
    return () => {
      active = false;
    };
  }, [occasionId, currentRecipeId, requestKey, locale]);

  const handleSelect = async (recipeId: string) => {
    if (submittingId) return;
    setSubmittingId(recipeId);
    setError(null);
    try {
      const updated = await changeHostingDish(occasionId, { recipeId });
      await syncHostingWeek([updated.supperDate], occasionId);
      onChanged(updated);
    } catch {
      setError(t('hostingHost.changeDishError', 'Could not change the dish. Try again.', locale));
    } finally {
      setSubmittingId(null);
    }
  };

  return (
    <PivotSheetShell
      eyebrow={occasionTitle}
      onClose={onClose}
      trapFocus
      panelTestId={`${testIdPrefix}-sheet`}
      backdropTestId={`${testIdPrefix}-backdrop`}
      closeTestId={`${testIdPrefix}-close`}
      zIndexClass={zIndexClass}
    >
      <div className="space-y-4">
        <h3 className="font-heading text-xl font-extrabold text-ink-body">
          {t('hostingHost.changeDishHeading', 'Change main dish', locale)}
        </h3>

        {error && (
          <p
            role="alert"
            className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
          >
            {error}
          </p>
        )}

        {loading ? (
          <p className="py-6 text-center text-sm font-medium text-ink-muted">
            {t('common.loading', 'Loading…', locale)}
          </p>
        ) : options.length === 0 ? (
          <p className="py-6 text-center text-sm font-medium text-ink-muted">
            {t('hostingHost.changeDishNoAlternatives', 'No other dishes in this occasion', locale)}
          </p>
        ) : (
          <ul className="space-y-2">
            {options.map((recipe) => (
              <li key={recipe.recipeId}>
                <button
                  type="button"
                  disabled={submittingId !== null}
                  onClick={() => void handleSelect(recipe.recipeId)}
                  data-testid={`${testIdPrefix}-option-${recipe.recipeId}`}
                  className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-chrome-line bg-white px-3.5 py-2.5 text-left transition-colors hover:border-garden-line hover:bg-sage-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <RecipeThumb image={recipe.heroUrl} size="sm" />
                  <span className="min-w-0 flex-1 break-words font-heading text-sm font-extrabold text-ink-body">
                    {recipe.title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </PivotSheetShell>
  );
}
