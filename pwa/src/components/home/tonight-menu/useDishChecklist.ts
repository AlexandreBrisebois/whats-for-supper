'use client';

import { useMemo } from 'react';
import type { IngredientProjection } from '@/lib/api/generated/models';
import type { IngredientContext } from '@/lib/api/recipes';
import {
  buildCookProgressKey,
  buildPlainIngredientKey,
  buildProjectedIngredientKey,
  compareChecklistItems,
  countCheckedIngredients,
  type ChecklistItemLike,
} from '@/lib/cooking/ingredientChecklist';
import { ingredientProjectionText } from '@/lib/ingredient-presentation';
import { tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { usePlannerStore } from '@/store/plannerStore';

const EMPTY_GATHERED: Record<string, boolean> = {};

interface UseDishChecklistParams {
  recipeId: string;
  ingredientContext?: IngredientContext | null;
  projection?: IngredientProjection;
  undatedIngredients?: readonly string[];
}

export function useDishChecklist({
  recipeId,
  ingredientContext,
  projection,
  undatedIngredients = [],
}: UseDishChecklistParams) {
  const { locale } = useLocale();
  const datedReading = ingredientContext !== undefined;
  const progressKey = buildCookProgressKey(recipeId, ingredientContext);
  const gathered = usePlannerStore((state) => state.cookGathered[progressKey] ?? EMPTY_GATHERED);
  const toggleCookGathered = usePlannerStore((state) => state.toggleCookGathered);

  const items: ChecklistItemLike[] = useMemo(() => {
    const raw: ChecklistItemLike[] = datedReading
      ? (projection?.lines ?? []).map((line, index) => ({
          key: buildProjectedIngredientKey(index, line.originalText),
          text: ingredientProjectionText(line),
          sortName: (line.name ?? line.originalText ?? '').trim(),
        }))
      : undatedIngredients.map((text, index) => ({
          key: buildPlainIngredientKey(index, text),
          text,
          sortName: text,
        }));
    return [...raw].sort(compareChecklistItems);
  }, [datedReading, projection, undatedIngredients]);

  const hasLoadedTotal = !datedReading || Boolean(projection);
  const validKeys = hasLoadedTotal ? items.map((item) => item.key) : undefined;
  const checkedCount = countCheckedIngredients(gathered, validKeys);
  const totalCount = hasLoadedTotal ? items.length : null;

  let readyLabel: string | null = null;
  if (checkedCount > 0) {
    if (totalCount != null && totalCount > 0) {
      readyLabel =
        checkedCount === 1
          ? tWithVars(
              'home.ingredientsReadyRatioOne',
              '{{checked}}/{{total}} ready',
              {
                checked: checkedCount,
                total: totalCount,
              },
              locale
            )
          : tWithVars(
              'home.ingredientsReadyRatioMany',
              '{{checked}}/{{total}} ready',
              {
                checked: checkedCount,
                total: totalCount,
              },
              locale
            );
    } else {
      readyLabel =
        checkedCount === 1
          ? tWithVars(
              'home.ingredientsReadyOne',
              '{{checked}} ready',
              {
                checked: checkedCount,
              },
              locale
            )
          : tWithVars(
              'home.ingredientsReadyMany',
              '{{checked}} ready',
              {
                checked: checkedCount,
              },
              locale
            );
    }
  }

  return {
    items,
    gathered,
    readyLabel,
    onToggle: (ingredientKey: string) => toggleCookGathered(progressKey, ingredientKey),
  };
}
