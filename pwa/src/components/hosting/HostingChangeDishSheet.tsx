'use client';

import { useEffect, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { RecipeThumb } from '@/components/recipes/RecipeThumb';
import { PivotSheetShell } from '@/components/ui/PivotSheetShell';
import { changeHostingDish, getHostingOverview, type HostingOverviewDto } from '@/lib/api/hosting';
import { searchRecipes, type RecipeSearchResponse } from '@/lib/api/recipes';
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
  const [resolvedCurrentRecipeId, setResolvedCurrentRecipeId] = useState<string | null>(
    currentRecipeId ?? null
  );
  const requestKey = `${occasionId}:${currentRecipeId ?? ''}`;
  const [settledKey, setSettledKey] = useState('');
  const [expandedKey, setExpandedKey] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<RecipeSearchResponse['results']>([]);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [submittingId, setSubmittingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loading = settledKey !== requestKey;
  const searchExpanded = expandedKey === requestKey;
  const showLibrarySearch = !loading && (options.length === 0 || searchExpanded);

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
        setResolvedCurrentRecipeId(activeId);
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

  useEffect(() => {
    if (!showLibrarySearch) return;
    let active = true;
    const trimmedQuery = searchQuery.trim();
    const timer = setTimeout(() => {
      setSearchLoading(true);
      setSearchError(null);
      void searchRecipes({ query: trimmedQuery, limit: 12 })
        .then((response) => {
          if (!active) return;
          setSearchResults(response.results);
          setSearchLoading(false);
        })
        .catch(() => {
          if (!active) return;
          setSearchResults([]);
          setSearchError(
            t('hostingHost.changeDishSearchError', 'Could not load recipes. Try again.', locale)
          );
          setSearchLoading(false);
        });
    }, 200);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [showLibrarySearch, searchQuery, locale]);

  const excludedIds = new Set<string>(options.map((item) => item.recipeId));
  const activeRecipeId = currentRecipeId ?? resolvedCurrentRecipeId;
  if (activeRecipeId) {
    excludedIds.add(activeRecipeId);
  }
  const visibleLibraryResults = searchResults.filter((recipe) => !excludedIds.has(recipe.id));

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
        ) : (
          <>
            {options.length > 0 ? (
              <div className="space-y-2">
                <h4 className="font-heading text-sm font-extrabold text-ink-body">
                  {t('hostingHost.dishesSection', 'Menu ideas', locale)}
                </h4>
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

                {!searchExpanded && (
                  <button
                    type="button"
                    disabled={submittingId !== null}
                    onClick={() => setExpandedKey(requestKey)}
                    data-testid={`${testIdPrefix}-add-menu-idea`}
                    className="flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border border-chrome-line bg-white px-4 py-2.5 text-sm font-bold text-ink-body transition-colors hover:border-hearth-line hover:bg-terracotta-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <Plus size={16} aria-hidden="true" />
                    <span>{t('hostingHost.addDish', 'Add a menu idea', locale)}</span>
                  </button>
                )}
              </div>
            ) : (
              <p className="text-sm font-medium text-ink-muted">
                {t(
                  'hostingHost.changeDishNoAlternatives',
                  'No menu ideas in this occasion',
                  locale
                )}
              </p>
            )}

            {showLibrarySearch && (
              <div className="space-y-3 border-t border-chrome-line pt-3">
                <h4 className="font-heading text-sm font-extrabold text-ink-body">
                  {t('hostingHost.addDish', 'Add a menu idea', locale)}
                </h4>

                <div className="relative">
                  <Search
                    size={16}
                    aria-hidden="true"
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-ink-muted"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder={t(
                      'hostingHost.changeDishSearchPlaceholder',
                      'Search your recipes…',
                      locale
                    )}
                    aria-label={t(
                      'hostingHost.changeDishSearchPlaceholder',
                      'Search your recipes…',
                      locale
                    )}
                    data-testid={`${testIdPrefix}-search-input`}
                    className="min-h-12 w-full rounded-2xl border border-chrome-line bg-white py-2.5 pl-10 pr-3.5 text-sm font-medium text-ink-body placeholder:text-ink-muted focus:border-hearth-line focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  />
                </div>

                {searchError ? (
                  <p
                    role="alert"
                    className="rounded-xl border border-hearth-line bg-terracotta-50 px-3 py-2 text-xs font-semibold text-hearth-ink"
                  >
                    {searchError}
                  </p>
                ) : searchLoading ? (
                  <p className="py-4 text-center text-sm font-medium text-ink-muted">
                    {t('common.loading', 'Loading…', locale)}
                  </p>
                ) : visibleLibraryResults.length === 0 ? (
                  <p className="py-4 text-center text-sm font-medium text-ink-muted">
                    {t('hostingHost.changeDishSearchEmpty', 'No matching recipes', locale)}
                  </p>
                ) : (
                  <ul className="max-h-60 space-y-2 overflow-y-auto">
                    {visibleLibraryResults.map((recipe) => (
                      <li key={recipe.id}>
                        <button
                          type="button"
                          disabled={submittingId !== null}
                          onClick={() => void handleSelect(recipe.id)}
                          data-testid={`${testIdPrefix}-library-option-${recipe.id}`}
                          className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-chrome-line bg-white px-3.5 py-2 text-left transition-colors hover:border-garden-line hover:bg-sage-50 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                        >
                          <RecipeThumb image={recipe.imageUrl} size="sm" />
                          <span className="min-w-0 flex-1 break-words font-heading text-sm font-extrabold text-ink-body">
                            {recipe.name}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </PivotSheetShell>
  );
}
