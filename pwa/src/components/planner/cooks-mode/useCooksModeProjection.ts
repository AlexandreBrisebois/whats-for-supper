import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { getIngredientProjection, getRecipe } from '@/lib/api/recipes';
import type { IngredientContext, Recipe } from '@/lib/api/recipes';
import {
  buildPlainIngredientKey,
  buildProjectedIngredientKey,
} from '@/lib/cooking/ingredientChecklist';
import { ingredientProjectionText } from '@/lib/ingredient-presentation';
import {
  parseRecipeSteps,
  projectedCookingSteps,
  projectionHasScaledStepSpans,
  type CookingStep,
} from '@/lib/cooking/stepParser';
import type { IngredientProjection } from '@/lib/api/generated/models';
import type {
  CookingIngredientItem,
  ProjectionReadState,
  QuantityGenerationControls,
  QuantityNoticeState,
} from './types';
import { useProjectionInvalidationProbe } from './useProjectionInvalidationProbe';

function correlateUndatedIngredientSteps(recipe: Recipe | null): Map<string, number[]> {
  const consuming = new Map<string, Set<number>>();
  const mentions = new Map<string, Set<number>>();
  if (!recipe?.instructionSections) return new Map();

  let stepNumber = 0;
  for (const section of recipe.instructionSections) {
    for (const step of section.steps ?? []) {
      stepNumber += 1;
      for (const binding of step.bindings ?? []) {
        const lineId = binding.ingredientLineId ? String(binding.ingredientLineId) : '';
        if (!lineId) continue;
        const target =
          String(binding.role ?? '').toLowerCase() === 'mention' ? mentions : consuming;
        let bucket = target.get(lineId);
        if (!bucket) {
          bucket = new Set<number>();
          target.set(lineId, bucket);
        }
        bucket.add(stepNumber);
      }
    }
  }

  const result = new Map<string, number[]>();
  for (const line of recipe.ingredientLines ?? []) {
    const lineId = line.id ? String(line.id) : '';
    if (!lineId) continue;
    const chosen = consuming.get(lineId) ?? mentions.get(lineId);
    result.set(lineId, chosen ? [...chosen].sort((a, b) => a - b) : []);
  }
  return result;
}

export interface UseCooksModeProjectionOptions {
  recipeId: string;
  ingredientContext?: IngredientContext;
  initialRecipe?: Recipe | null;
  initialProjection?: IngredientProjection;
  gathered: Record<string, boolean>;
  rawStepProgress: number;
  isEditing: boolean;
  showOriginalAmounts?: boolean;
}

export function useCooksModeProjection(
  instructionScrollRef: RefObject<HTMLDivElement | null>,
  {
    recipeId,
    ingredientContext,
    initialRecipe,
    initialProjection,
    gathered,
    rawStepProgress,
    isEditing,
    showOriginalAmounts = false,
  }: UseCooksModeProjectionOptions
) {
  const preloadedRecipe = initialRecipe?.id === recipeId ? initialRecipe : null;
  const [recipeDetails, setRecipeDetails] = useState<Recipe | null>(preloadedRecipe);
  const [parsedSteps, setParsedSteps] = useState<CookingStep[]>(() =>
    preloadedRecipe ? parseRecipeSteps(preloadedRecipe.recipeInstructions) : []
  );
  const [isLoading, setIsLoading] = useState(() => !preloadedRecipe);
  const [contentError, setContentError] = useState(false);
  const [readAttempt, setReadAttempt] = useState(0);
  const [reimportAcknowledgement, setReimportAcknowledgement] = useState(
    () => preloadedRecipe?.importIssue?.isReimporting === true
  );
  const seededRecipeIdRef = useRef<string | null>(preloadedRecipe ? recipeId : null);

  const [prevRecipeId, setPrevRecipeId] = useState(recipeId);
  if (recipeId !== prevRecipeId) {
    setPrevRecipeId(recipeId);
    setRecipeDetails(preloadedRecipe);
    setParsedSteps(preloadedRecipe ? parseRecipeSteps(preloadedRecipe.recipeInstructions) : []);
    setIsLoading(!preloadedRecipe);
    setContentError(false);
    setReimportAcknowledgement(preloadedRecipe?.importIssue?.isReimporting === true);
  }

  useEffect(() => {
    seededRecipeIdRef.current = preloadedRecipe ? recipeId : null;
  }, [recipeId, preloadedRecipe]);

  const contextKey = ingredientContext ? JSON.stringify([recipeId, ingredientContext]) : null;
  const contentKey = contextKey ?? JSON.stringify([recipeId, 'original']);

  const preloadedProjection =
    contextKey &&
    initialProjection &&
    (!initialProjection.recipeId || initialProjection.recipeId === recipeId) &&
    (!initialProjection.supperDate ||
      initialProjection.supperDate.toString() === ingredientContext?.supperDate)
      ? initialProjection
      : undefined;

  const [projectionRead, setProjectionRead] = useState<ProjectionReadState | null>(() =>
    contextKey && preloadedProjection ? { key: contextKey, data: preloadedProjection } : null
  );
  const seededProjectionKeyRef = useRef<string | null>(
    contextKey && preloadedProjection ? contextKey : null
  );
  const [projectionAttempt, setProjectionAttempt] = useState(0);
  const quantityRequest = useRef(0);

  useEffect(
    () => () => {
      quantityRequest.current++;
    },
    [contentKey]
  );

  const projection = projectionRead?.key === contextKey ? projectionRead?.data : undefined;
  const projectionError = Boolean(projectionRead?.key === contextKey && projectionRead?.error);

  useEffect(() => {
    if (!contextKey) return;
    if (projectionAttempt === 0 && seededProjectionKeyRef.current === contextKey) {
      seededProjectionKeyRef.current = null;
      return;
    }
    let active = true;
    const generation = ++quantityRequest.current;
    const [id, context] = JSON.parse(contextKey) as [string, IngredientContext];
    void getIngredientProjection(id, context)
      .then((data) => {
        if (active && generation === quantityRequest.current)
          setProjectionRead({ key: contextKey, data });
      })
      .catch(() => {
        if (active && generation === quantityRequest.current)
          setProjectionRead({ key: contextKey, error: true });
      });
    return () => {
      active = false;
    };
  }, [contextKey, projectionAttempt]);

  const [quantityNotice, setQuantityNotice] = useState<QuantityNoticeState | null>(null);
  const quantitiesAvailable = Boolean(
    quantityNotice?.key === contentKey && quantityNotice.available
  );
  const quantityRefreshError = Boolean(quantityNotice?.key === contentKey && quantityNotice.error);
  const [quantityRefreshing, setQuantityRefreshing] = useState(false);
  const quantityRefreshInFlight = useRef(false);
  const appliedProjection = useRef(projection);

  const baseProjectedSteps = projectedCookingSteps(projection);
  const rawProjectedSteps = baseProjectedSteps
    ? baseProjectedSteps.map((step, index) => {
        const parsedMatch =
          parsedSteps.find(
            (candidate) =>
              candidate.sourcePath?.[0] === step.sourcePath?.[0] &&
              candidate.sourcePath?.[1] === step.sourcePath?.[1]
          ) ?? (parsedSteps.length === baseProjectedSteps.length ? parsedSteps[index] : undefined);
        const parsedTitle = parsedMatch?.title?.trim();
        const hasCustomTitle =
          Boolean(parsedTitle) &&
          !/^(?:step|étape)\s+\d+$/i.test(parsedTitle!) &&
          parsedTitle !==
            (parsedMatch?.editableInstruction ?? parsedMatch?.instruction ?? '').trim();
        return hasCustomTitle ? { ...step, title: parsedTitle! } : step;
      })
    : null;
  const hasScaledStepSpans = projectionHasScaledStepSpans(projection);
  const scaled = Boolean(
    projection?.factor != null &&
    projection.factor !== 1 &&
    projection.lines?.some((line) => line.status === 'scaled')
  );
  const canToggleStepOriginalAmounts = Boolean(
    ingredientContext && projection && hasScaledStepSpans
  );
  const canToggleOriginalAmounts = Boolean(
    ingredientContext && projection && (scaled || hasScaledStepSpans)
  );
  const effectiveShowOriginal = showOriginalAmounts && canToggleOriginalAmounts;
  const projectedSteps = effectiveShowOriginal ? null : rawProjectedSteps;
  const steps = rawProjectedSteps
    ? effectiveShowOriginal
      ? rawProjectedSteps.map((step) => ({
          ...step,
          instruction: step.editableInstruction ?? step.instruction,
          activeSpans: step.originalSpans,
          marginalia: undefined,
        }))
      : rawProjectedSteps.map((step) => ({
          ...step,
          activeSpans: step.projectedSpans,
        }))
    : parsedSteps;
  const currentStep = Math.min(rawStepProgress, steps.length);

  useLayoutEffect(() => {
    appliedProjection.current = projection;
  }, [projection]);

  useProjectionInvalidationProbe(instructionScrollRef, {
    contextKey,
    projection,
    appliedProjection,
    quantityRequest,
    quantityRefreshInFlight,
    gathered,
    currentStep,
    isEditing,
    setProjectionRead,
    setQuantityNotice,
  });

  useEffect(() => {
    if (readAttempt === 0 && seededRecipeIdRef.current === recipeId) {
      seededRecipeIdRef.current = null;
      return;
    }
    let isActive = true;
    const fetchDetails = async () => {
      setIsLoading(true);
      setContentError(false);
      try {
        const details = await getRecipe(recipeId);
        if (!isActive) return;
        setRecipeDetails(details);
        setReimportAcknowledgement(details.importIssue?.isReimporting === true);
        setParsedSteps(parseRecipeSteps(details.recipeInstructions));
      } catch (error) {
        if (!isActive) return;
        console.error('[CooksMode] Failed to fetch recipe details:', error);
        setRecipeDetails(null);
        setParsedSteps([]);
        setContentError(true);
      } finally {
        if (isActive) setIsLoading(false);
      }
    };
    void fetchDetails();
    return () => {
      isActive = false;
    };
  }, [recipeId, readAttempt]);

  const refreshQuantities = async (onRefreshed?: () => void) => {
    if (quantityRefreshInFlight.current) return;
    quantityRefreshInFlight.current = true;
    const generation = ++quantityRequest.current;
    setQuantityRefreshing(true);
    try {
      if (contextKey) {
        const [id, context] = JSON.parse(contextKey) as [string, IngredientContext];
        const data = await getIngredientProjection(id, context);
        if (generation !== quantityRequest.current) return;
        setProjectionRead({ key: contextKey, data });
      } else {
        const details = await getRecipe(recipeId);
        if (generation !== quantityRequest.current) return;
        setRecipeDetails(details);
        setParsedSteps(parseRecipeSteps(details.recipeInstructions));
      }
      setQuantityNotice({ key: contentKey, error: false, available: false });
      onRefreshed?.();
    } catch {
      if (generation === quantityRequest.current)
        setQuantityNotice((previous) => ({
          key: contentKey,
          error: true,
          available: Boolean(previous?.key === contentKey && previous.available),
        }));
    } finally {
      quantityRefreshInFlight.current = false;
      setQuantityRefreshing(false);
    }
  };

  const undatedStepMap = ingredientContext ? null : correlateUndatedIngredientSteps(recipeDetails);
  const ingredients: CookingIngredientItem[] = ingredientContext
    ? (projection?.lines ?? []).map((line, index) => ({
        key: buildProjectedIngredientKey(index, line.originalText),
        text: effectiveShowOriginal ? (line.originalText ?? '') : ingredientProjectionText(line),
        sortName: (line.name ?? line.originalText ?? '').trim(),
        ingredientLineId: line.ingredientLineId ? String(line.ingredientLineId) : null,
        stepNumbers: (line.stepNumbers ?? []).filter(
          (num): num is number => typeof num === 'number' && Number.isInteger(num) && num > 0
        ),
      }))
    : (recipeDetails?.ingredients ?? []).map((text, index) => {
        const structuredLine =
          recipeDetails?.ingredientLines?.length === recipeDetails?.ingredients?.length
            ? recipeDetails?.ingredientLines?.[index]
            : undefined;
        const lineId = structuredLine?.id ? String(structuredLine.id) : null;
        return {
          key: buildPlainIngredientKey(index, text),
          text,
          sortName: (structuredLine?.shopping?.name ?? structuredLine?.description ?? text).trim(),
          ingredientLineId: lineId,
          stepNumbers: lineId ? (undatedStepMap?.get(lineId) ?? []) : [],
        };
      });

  const fallbackIngredients: CookingIngredientItem[] = (recipeDetails?.ingredients ?? []).map(
    (text, index) => ({
      key: `fallback:${index}:${text}`,
      text,
    })
  );

  const generationControls: QuantityGenerationControls = {
    nextGeneration: () => ++quantityRequest.current,
    currentGeneration: () => quantityRequest.current,
    bumpGeneration: () => {
      quantityRequest.current++;
    },
    getAppliedProjection: () => appliedProjection.current,
  };

  return {
    contextKey,
    contentKey,
    recipeDetails,
    setRecipeDetails,
    parsedSteps,
    setParsedSteps,
    isLoading,
    contentError,
    retryLoadContent: () => setReadAttempt((attempt) => attempt + 1),
    reimportAcknowledgement,
    setReimportAcknowledgement,
    projection,
    projectionError,
    retryProjection: () => setProjectionAttempt((value) => value + 1),
    setProjectionRead,
    setQuantityNotice,
    quantitiesAvailable,
    quantityRefreshError,
    quantityRefreshing,
    refreshQuantities,
    projectedSteps,
    hasScaledStepSpans,
    steps,
    currentStep,
    ingredients,
    fallbackIngredients,
    scaled,
    canToggleOriginalAmounts,
    canToggleStepOriginalAmounts,
    showOriginalAmounts: effectiveShowOriginal,
    generationControls,
  };
}
