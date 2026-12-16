'use client';

import { useEffect, useRef, useState } from 'react';
import { getIngredientProjection, type IngredientContext } from '@/lib/api/recipes';
import type { IngredientProjection } from '@/lib/api/generated/models';
import { subscribeIngredientProjectionInvalidation } from '@/lib/ingredient-projection-invalidation';

interface UseDishIngredientProjectionParams {
  recipeId: string;
  expanded: boolean;
  ingredientContext?: IngredientContext | null;
}

export function useDishIngredientProjection({
  recipeId,
  expanded,
  ingredientContext,
}: UseDishIngredientProjectionParams) {
  const contextKey = ingredientContext ? JSON.stringify([recipeId, ingredientContext]) : null;
  const [projectionRead, setProjectionRead] = useState<{
    key: string;
    data?: IngredientProjection;
    error?: boolean;
  } | null>(null);
  const reloadProjection = useRef<() => void>(() => {});
  const projection = projectionRead?.key === contextKey ? projectionRead?.data : undefined;
  const projectionError =
    ingredientContext === null || (projectionRead?.key === contextKey && projectionRead?.error);

  useEffect(() => {
    if (!expanded || !contextKey) return;
    let active = true;
    let generation = 0;
    const [id, context] = JSON.parse(contextKey);
    const load = (clearError = false) => {
      const request = ++generation;
      if (clearError) {
        setProjectionRead((prev) => (prev?.error ? null : prev));
      }
      void getIngredientProjection(id, context)
        .then((data) => {
          if (active && request === generation) setProjectionRead({ key: contextKey, data });
        })
        .catch(() => {
          if (active && request === generation) setProjectionRead({ key: contextKey, error: true });
        });
    };
    reloadProjection.current = () => load(true);
    load();
    const unsubscribe = subscribeIngredientProjectionInvalidation(context, () => load(false));
    return () => {
      active = false;
      generation++;
      reloadProjection.current = () => {};
      unsubscribe();
    };
  }, [expanded, contextKey]);

  return {
    projection,
    projectionError,
    resetProjection: () => setProjectionRead(null),
    reloadProjection,
  };
}
