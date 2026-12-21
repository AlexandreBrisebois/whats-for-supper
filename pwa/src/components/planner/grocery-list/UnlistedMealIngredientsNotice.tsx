'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { PencilLine, Utensils } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { useWeekStore } from '@/store/weekStore';
import { t, tWithVars, type Locale } from '@/locales';

export interface UnlistedMealItem {
  id: string;
  name: string;
}

function collectUnlistedMeals(
  schedule: ReturnType<typeof useWeekStore.getState>['schedule'],
  locale: Locale
): UnlistedMealItem[] {
  const seen = new Set<string>();
  const result: UnlistedMealItem[] = [];

  const consider = (id?: string | null, name?: string | null, ingredients?: string[] | null) => {
    if (!id || seen.has(id)) return;
    if ((ingredients?.length ?? 0) > 0) return;
    seen.add(id);
    result.push({
      id,
      name: name?.trim() || t('cook.untitledRecipe', 'Untitled Recipe', locale),
    });
  };

  for (const day of schedule ?? []) {
    const dishes = day.plan?.kind === 'meal' ? day.plan.dishes : undefined;
    if (dishes && dishes.length > 0) {
      for (const dish of dishes) {
        consider(dish.recipe.id, dish.recipe.name, dish.recipe.ingredients);
      }
      continue;
    }
    if (day.recipe) {
      consider(day.recipe.id, day.recipe.name, day.recipe.ingredients);
    }
  }

  return result;
}

export function UnlistedMealIngredientsNotice() {
  const { locale } = useLocale();
  const schedule = useWeekStore((state) => state.schedule);

  const meals = useMemo(() => collectUnlistedMeals(schedule, locale), [schedule, locale]);

  if (meals.length === 0) return null;

  return (
    <section
      role="status"
      data-testid="unlisted-meal-ingredients-notice"
      aria-label={t('grocery.unlistedMeals.title', 'Meals without listed ingredients', locale)}
      className="mb-6 min-w-0 rounded-2xl border border-chrome-line bg-white p-4 text-ink-body shadow-sm"
    >
      <div className="flex items-start gap-3">
        <Utensils size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-ink-muted" />
        <div className="min-w-0 flex-1 space-y-2">
          <p className="text-sm font-bold text-ink-body">
            {meals.length === 1
              ? t(
                  'grocery.unlistedMeals.oneTitle',
                  '1 planned meal has no ingredients listed yet',
                  locale
                )
              : tWithVars(
                  'grocery.unlistedMeals.manyTitle',
                  '{{count}} planned meals have no ingredients listed yet',
                  { count: meals.length },
                  locale
                )}
          </p>
          <p className="text-xs leading-relaxed text-ink-muted">
            {t(
              'grocery.unlistedMeals.subtitle',
              'Add ingredients to include them on your shopping list.',
              locale
            )}
          </p>
          <ul className="flex flex-col gap-2 pt-1">
            {meals.map((meal) => (
              <li
                key={meal.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-chrome-line bg-cream-100 px-3 py-2"
              >
                <span className="min-w-0 flex-1 break-words [overflow-wrap:anywhere] text-sm font-semibold text-ink-body">
                  {meal.name}
                </span>
                <Link
                  href={`/recipes?open=${encodeURIComponent(meal.id)}`}
                  data-testid={`unlisted-meal-edit-${meal.id}`}
                  className="inline-flex min-h-12 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-chrome-line bg-white px-3 py-2 text-xs font-semibold text-ink-body transition-colors hover:bg-cream focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                >
                  <PencilLine size={14} aria-hidden="true" className="shrink-0" />
                  <span className="min-w-0 break-words">
                    {t('grocery.unlistedMeals.addIngredients', 'Add ingredients', locale)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  );
}
