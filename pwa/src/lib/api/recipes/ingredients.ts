import { DateOnly } from '@microsoft/kiota-abstractions';
import { civilDate } from '@/lib/deployment-calendar';
import { apiClient } from '../api-client';
import type { IngredientPreview, IngredientProjection } from '../generated/models/index';
import { normalizeDishPreparationResult, normalizeSupperPreparation } from '../supper-servings';
import type { IngredientContext, PreviewPortions } from './types';

export async function getIngredientProjection(
  id: string,
  context: IngredientContext
): Promise<IngredientProjection> {
  const result = await apiClient.api.recipes.byId(id as any).ingredientProjection.get({
    queryParameters: {
      supperDate: DateOnly.parse(context.supperDate)!,
      context: context.context,
      ...(context.context === 'assigned' ? { occurrenceId: context.occurrenceId as any } : {}),
    },
  });
  if (
    !result?.version ||
    String(result.recipeId) !== id ||
    civilDate(result.supperDate) !== context.supperDate ||
    result.context !== context.context ||
    (context.context === 'assigned' && String(result.occurrenceId) !== context.occurrenceId) ||
    !Array.isArray(result.lines)
  )
    throw new Error('Could not confirm ingredients for this supper.');
  return {
    ...result,
    preparation: normalizeSupperPreparation(result.preparation),
    dishPreparation: normalizeDishPreparationResult(result.dishPreparation),
    instructionProjection: Array.isArray(result.instructionProjection?.sections)
      ? result.instructionProjection
      : null,
  };
}

export async function getIngredientPreview(
  id: string,
  target: PreviewPortions
): Promise<IngredientPreview> {
  const result = await apiClient.api.recipes
    .byId(id as any)
    .ingredientPreview.get({ queryParameters: { targetServings: target } });
  if (
    !result?.version ||
    String(result.recipeId) !== id ||
    result.targetServings !== target ||
    !Array.isArray(result.lines)
  )
    throw new Error('Could not confirm ingredient preview.');
  return result;
}
