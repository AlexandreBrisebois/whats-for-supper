import { useRef, useState } from 'react';
import {
  ingredientDraft,
  prepareIngredientDrafts,
  type IngredientDraft,
} from '@/lib/recipes/ingredient-draft';
import type { EditorFields } from '@/lib/recipes/editor-draft';
import { originalInstructions, structuredInstructionInput } from '@/lib/recipes/instruction-draft';
import { updateRecipe, type Recipe } from '@/lib/api/recipes';
import { minutesToIsoDuration, parseRecipeTimeMinutes } from '@/lib/duration';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import {
  MEAL_TYPE_OPTIONS,
  resolveMealTypes,
  useRecipeDraftReconciliation,
  type ReconcileContext,
} from './useRecipeDraftReconciliation';
import type {
  UpdateRecipeDto_focuses,
  UpdateRecipeDto_mealTypes,
} from '@/lib/api/generated/models/index';

export { MEAL_TYPE_OPTIONS, resolveMealTypes, type ReconcileContext };

export const FOCUS_OPTIONS: UpdateRecipeDto_focuses[] = [
  'beef',
  'poultry',
  'pork',
  'fish',
  'pasta',
];

export const NON_VEGETARIAN_FOCUSES = new Set<UpdateRecipeDto_focuses>([
  'beef',
  'poultry',
  'pork',
  'fish',
]);

function normalizeFocusList(
  values: readonly UpdateRecipeDto_focuses[] | null | undefined,
  isVegetarian = false
): UpdateRecipeDto_focuses[] {
  if (!values) return [];
  const selected = new Set(values);
  return FOCUS_OPTIONS.filter(
    (focus) => selected.has(focus) && (!isVegetarian || !NON_VEGETARIAN_FOCUSES.has(focus))
  );
}

export interface UseRecipeInlineEditorOptions {
  recipeId: string;
  recipe: Recipe | null;
  isEditing: boolean;
  setIsEditing: React.Dispatch<React.SetStateAction<boolean>>;
  installRecipeSnapshot: (source: Recipe) => void;
  resetProjection: () => void;
}

export function useRecipeInlineEditor({
  recipeId,
  recipe,
  isEditing,
  setIsEditing,
  installRecipeSnapshot,
  resetProjection,
}: UseRecipeInlineEditorOptions) {
  const { locale } = useLocale();
  const saveVisitRef = useRef(0);

  const [draftServings, setDraftServings] = useState('');
  const [draftName, setDraftName] = useState('');
  const [draftDescription, setDraftDescription] = useState('');
  const [draftInstructions, setDraftInstructions] = useState<unknown[] | undefined>(undefined);
  const [ingredientDrafts, setIngredientDrafts] = useState<IngredientDraft[]>([]);
  const [draftCuisineType, setDraftCuisineType] = useState('');
  const [draftTotalTime, setDraftTotalTime] = useState('');
  const [draftMealTypes, setDraftMealTypes] = useState<UpdateRecipeDto_mealTypes[]>([]);
  const [draftFocuses, setDraftFocuses] = useState<UpdateRecipeDto_focuses[]>([]);
  const [draftIsVegetarian, setDraftIsVegetarian] = useState(false);

  const [isSavingRecipe, setIsSavingRecipe] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const editorValues: EditorFields = {
    name: draftName,
    description: draftDescription,
    servings: draftServings,
    totalTime: draftTotalTime,
    cuisineType: draftCuisineType,
    mealTypes: draftMealTypes,
    focuses: draftFocuses,
    ingredientDrafts,
    instructions: draftInstructions,
  };

  const installEditorFields = (fields: EditorFields) => {
    setDraftName(fields.name);
    setDraftDescription(fields.description);
    setDraftServings(fields.servings);
    setDraftTotalTime(fields.totalTime ?? '');
    setDraftCuisineType(fields.cuisineType);
    setDraftMealTypes(fields.mealTypes);
    setDraftFocuses(normalizeFocusList(fields.focuses));
    setIngredientDrafts(fields.ingredientDrafts);
    setDraftInstructions(fields.instructions);
  };

  const reconciliation = useRecipeDraftReconciliation({
    recipeId,
    recipe,
    isEditing,
    setIsEditing,
    editorValues,
    installEditorFields,
    saveVisitRef,
    setEditError,
  });

  const preparedDrafts = prepareIngredientDrafts(ingredientDrafts);

  const beginRecipeLoadCycle = () => {
    saveVisitRef.current += 1;
    reconciliation.bumpReconcileGeneration();
    setIsEditing(false);
    setIsSavingRecipe(false);
    setEditError(null);
  };

  const endRecipeLoadCycle = () => {
    saveVisitRef.current += 1;
  };

  const resetDrafts = (source: Recipe) => {
    reconciliation.resetReconciliationSession(source);
    setDraftServings(source.servings == null ? '' : String(source.servings));
    setIngredientDrafts((source.ingredientLines ?? []).map(ingredientDraft));
    const initialInstructions = originalInstructions(source);
    setDraftInstructions(initialInstructions.length > 0 ? initialInstructions : undefined);
    setDraftName(source.name);
    setDraftDescription(source.description ?? '');
    setDraftCuisineType(source.cuisineType ?? '');
    setDraftMealTypes(resolveMealTypes(source));
    setDraftFocuses(normalizeFocusList(source.focuses, Boolean(source.isVegetarian)));
    setDraftIsVegetarian(Boolean(source.isVegetarian));
    setEditError(null);
  };

  const handleCancelEdit = () => {
    reconciliation.discardStoredDraft();
    if (recipe) {
      const source = reconciliation.currentSavedRecipe ?? recipe;
      if (reconciliation.currentSavedRecipe) {
        installRecipeSnapshot(source);
        resetProjection();
      }
      resetDrafts(source);
    }
    setIsEditing(false);
  };

  const servingsInvalid =
    (draftServings !== '' || recipe?.servings != null) &&
    (!/^[0-9]+$/.test(draftServings) ||
      Number(draftServings) < 1 ||
      Number(draftServings) > 2147483647);
  const parsedDraftServings =
    /^[0-9]+$/.test(draftServings) &&
    Number(draftServings) >= 1 &&
    Number(draftServings) <= 2147483647
      ? Number(draftServings)
      : null;
  const trimmedTotalTime = draftTotalTime.trim();
  const totalTimeInvalid =
    trimmedTotalTime !== '' &&
    (!/^[0-9]+$/.test(trimmedTotalTime) ||
      Number(trimmedTotalTime) < 1 ||
      Number(trimmedTotalTime) > 10080);
  const parsedDraftTotalTimeMinutes =
    trimmedTotalTime !== '' && !totalTimeInvalid ? Number(trimmedTotalTime) : null;

  const hasCurrentContent =
    recipe?.contentSchemaVersion === 2 || recipe?.contentSchemaVersion === 3;

  const handleSaveRecipeFields = async () => {
    if (
      !recipe ||
      servingsInvalid ||
      totalTimeInvalid ||
      reconciliation.saveNeedsRead ||
      preparedDrafts.invalid ||
      (hasCurrentContent && !reconciliation.draftRevision)
    )
      return;
    const savingVisit = saveVisitRef.current;
    const servingsUpdate =
      !hasCurrentContent || draftServings === '' ? {} : { servings: Number(draftServings) };
    const initialTotalMinutes = parseRecipeTimeMinutes(recipe.totalTime);
    const initialTotalTime =
      initialTotalMinutes === null ? null : minutesToIsoDuration(initialTotalMinutes);
    const nextTotalTime =
      parsedDraftTotalTimeMinutes === null
        ? null
        : minutesToIsoDuration(parsedDraftTotalTimeMinutes);
    const totalTimeChanged = nextTotalTime !== initialTotalTime;
    const totalTimeUpdate = totalTimeChanged ? { totalTime: nextTotalTime } : {};

    const nextCuisine = draftCuisineType.trim();
    const cuisineUpdate = nextCuisine === (recipe.cuisineType ?? '') ? undefined : nextCuisine;

    const initialFocuses = normalizeFocusList(recipe.focuses);
    const nextFocuses = normalizeFocusList(draftFocuses, draftIsVegetarian);
    const focusesChanged = JSON.stringify(nextFocuses) !== JSON.stringify(initialFocuses);
    const focusesUpdate = focusesChanged ? { focuses: nextFocuses } : {};

    const nextRecipe: Recipe = {
      ...recipe,
      ...servingsUpdate,
      ...(totalTimeChanged ? { totalTime: nextTotalTime ?? '' } : {}),
      name: draftName.trim(),
      description: draftDescription.trim(),
      mealTypes: draftMealTypes,
      ...(focusesChanged ? { focuses: nextFocuses } : {}),
      isVegetarian: draftIsVegetarian,
    };

    setIsSavingRecipe(true);
    setEditError(null);
    try {
      const saved = await updateRecipe(recipe.id, {
        ...servingsUpdate,
        ...totalTimeUpdate,
        name: nextRecipe.name,
        description: nextRecipe.description,
        ...(hasCurrentContent
          ? {
              ingredientLines: preparedDrafts.lines,
              expectedContentRevision: reconciliation.draftRevision ?? undefined,
              ...(draftInstructions === undefined
                ? {}
                : { instructionSections: structuredInstructionInput(draftInstructions) }),
            }
          : {}),
        ...(cuisineUpdate === undefined ? {} : { cuisineType: cuisineUpdate }),
        mealTypes: nextRecipe.mealTypes ?? [],
        ...focusesUpdate,
        isVegetarian: draftIsVegetarian,
      });
      if (saveVisitRef.current !== savingVisit) return;
      if (!saved) throw new Error('Authoritative saved recipe is absent.');
      installRecipeSnapshot(saved);
      reconciliation.bumpReconcileGeneration();
      reconciliation.discardStoredDraft();
      setIsEditing(false);
      resetProjection();
    } catch (error) {
      console.error('Failed to update recipe fields', error);
      if (saveVisitRef.current !== savingVisit) return;
      setEditError(t('recipes.editFailed', 'Could not save changes. Try again.', locale));
      reconciliation.requireReconcileAfterFailedSave();
    } finally {
      if (saveVisitRef.current === savingVisit) setIsSavingRecipe(false);
    }
  };

  return {
    draftName,
    setDraftName,
    draftDescription,
    setDraftDescription,
    draftServings,
    setDraftServings,
    draftTotalTime,
    setDraftTotalTime,
    draftCuisineType,
    setDraftCuisineType,
    draftMealTypes,
    setDraftMealTypes,
    draftFocuses,
    setDraftFocuses,
    toggleFocus: (focus: UpdateRecipeDto_focuses) => {
      if (draftIsVegetarian && NON_VEGETARIAN_FOCUSES.has(focus)) return;
      setDraftFocuses((current) =>
        normalizeFocusList(
          current.includes(focus) ? current.filter((item) => item !== focus) : [...current, focus],
          draftIsVegetarian
        )
      );
    },
    draftIsVegetarian,
    setDraftIsVegetarian,
    toggleVegetarian: () => {
      setDraftIsVegetarian((prev) => {
        const next = !prev;
        if (next) {
          setDraftFocuses((current) => normalizeFocusList(current, true));
        }
        return next;
      });
    },
    ingredientDrafts,
    setIngredientDrafts,
    draftInstructions,
    setDraftInstructions,
    draftRevision: reconciliation.draftRevision,
    preparedDrafts,
    servingsInvalid,
    parsedDraftServings,
    totalTimeInvalid,
    parsedDraftTotalTimeMinutes,
    saveNeedsRead: reconciliation.saveNeedsRead,
    isSavingRecipe,
    editError,
    draftStorageIssue: reconciliation.draftStorageIssue,
    draftRecovered: reconciliation.draftRecovered,
    reconcileReadError: reconciliation.reconcileReadError,
    reconcileContext: reconciliation.reconcileContext,
    conflictFields: reconciliation.conflictFields,
    reconcileChoices: reconciliation.reconcileChoices,
    editorSession: reconciliation.editorSession,
    beginRecipeLoadCycle,
    endRecipeLoadCycle,
    hydrateLoadedRecipeDraft: reconciliation.hydrateLoadedRecipeDraft,
    resetDrafts,
    handleCancelEdit,
    handleSaveRecipeFields,
    loadSavedBaselineForReconcile: reconciliation.loadSavedBaselineForReconcile,
    chooseReconcileField: reconciliation.chooseReconcileField,
  };
}
