import { useEffect, useRef, useState } from 'react';
import {
  saveRecipeImportIssue,
  resolveRecipeImportIssue,
  type RecipeImportIssueDraft,
  type Recipe,
} from '@/lib/api/recipes';
import { useUiStore } from '@/store/uiStore';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

export interface UseRecipeImportIssueControllerOptions {
  recipeId: string;
  recipe: Recipe | null;
  initialReviewDuplicate: boolean;
  setRecipe: React.Dispatch<React.SetStateAction<Recipe | null>>;
}

export function useRecipeImportIssueController({
  recipe,
  initialReviewDuplicate,
  setRecipe,
}: UseRecipeImportIssueControllerOptions) {
  const { locale } = useLocale();
  const [showImportIssueSheet, setShowImportIssueSheet] = useState(false);
  const [showPairedDuplicateSheet, setShowPairedDuplicateSheet] = useState(false);
  const autoOpenedDuplicateForRef = useRef<string | null>(null);
  const addToast = useUiStore((state) => state.addToast);

  const suspectedDuplicateId =
    recipe?.importIssue?.reasons.includes('duplicate') &&
    recipe.importIssue.suspectedDuplicateRecipeId
      ? recipe.importIssue.suspectedDuplicateRecipeId
      : null;

  useEffect(() => {
    if (
      initialReviewDuplicate &&
      recipe &&
      suspectedDuplicateId &&
      autoOpenedDuplicateForRef.current !== recipe.id
    ) {
      autoOpenedDuplicateForRef.current = recipe.id;
      setShowPairedDuplicateSheet(true);
    }
  }, [initialReviewDuplicate, recipe, suspectedDuplicateId]);

  const openIssueReview = () => {
    if (suspectedDuplicateId) {
      setShowPairedDuplicateSheet(true);
      return;
    }
    setShowImportIssueSheet(true);
  };

  const closeImportIssue = () => setShowImportIssueSheet(false);

  const handleSaveImportIssue = async (draft: RecipeImportIssueDraft) => {
    if (!recipe) return;
    const submission = await saveRecipeImportIssue(recipe.id, draft);
    setRecipe(submission.recipe);
    if (submission.reimportLaunchFailed) {
      throw new Error('Re-import launch failed');
    }
    setShowImportIssueSheet(false);
    if (submission.reimportStarted) {
      addToast({
        type: 'success',
        message: t('recipes.reimportingInBackground', 'Reimporting in background', locale),
      });
      return;
    }
    if (submission.recipe.importIssue?.reimportFailureMessage) {
      addToast({
        type: 'success',
        message: t(
          'recipes.savedForReviewHint',
          'Saved for review. Add new detail if you want us to try re-importing again.',
          locale
        ),
      });
    }
  };

  const handleResolveImportIssue = async () => {
    if (!recipe) return;
    const updated = await resolveRecipeImportIssue(recipe.id);
    setRecipe(updated);
    setShowImportIssueSheet(false);
  };

  return {
    showImportIssueSheet,
    setShowImportIssueSheet,
    showPairedDuplicateSheet,
    setShowPairedDuplicateSheet,
    suspectedDuplicateId,
    openIssueReview,
    closeImportIssue,
    handleSaveImportIssue,
    handleResolveImportIssue,
  };
}
