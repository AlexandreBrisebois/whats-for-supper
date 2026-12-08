import { useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { resolveRecipeImportIssue, saveRecipeImportIssue } from '@/lib/api/recipes';
import type { Recipe, RecipeImportIssueDraft, RecipeImportIssueReason } from '@/lib/api/recipes';
import type { QuantityGenerationControls, QuantityNoticeState } from './types';

export interface UseCooksModeImportIssuesOptions {
  recipeId: string;
  contentKey: string;
  recipeDetails: Recipe | null;
  setRecipeDetails: Dispatch<SetStateAction<Recipe | null>>;
  setQuantityNotice: Dispatch<SetStateAction<QuantityNoticeState | null>>;
  setReimportAcknowledgement: Dispatch<SetStateAction<boolean>>;
  generationControls: QuantityGenerationControls;
}

/** Manages recipe detail/original modals and import-issue reporting/resolution. */
export function useCooksModeImportIssues({
  recipeId,
  contentKey,
  recipeDetails,
  setRecipeDetails,
  setQuantityNotice,
  setReimportAcknowledgement,
  generationControls,
}: UseCooksModeImportIssuesOptions) {
  const [showDetailId, setShowDetailId] = useState<string | null>(null);
  const [showOriginals, setShowOriginals] = useState(false);
  const [reportPending, setReportPending] = useState(false);
  const [reportContext, setReportContext] = useState<RecipeImportIssueReason | null>(null);

  const [prevRecipeId, setPrevRecipeId] = useState(recipeId);
  if (recipeId !== prevRecipeId) {
    setPrevRecipeId(recipeId);
    setReportPending(false);
  }

  const activeRef = useRef(true);
  const recipeIdRef = useRef(recipeId);
  const requestGenRef = useRef(0);

  useEffect(() => {
    activeRef.current = true;
    recipeIdRef.current = recipeId;
    const reqGen = requestGenRef;
    return () => {
      activeRef.current = false;
      reqGen.current++;
    };
  }, [recipeId]);

  const applyReportRecipe = (updated: Recipe) => {
    // A report owns quality metadata, not the active content snapshot.
    setRecipeDetails(
      (current) =>
        current && {
          ...current,
          importIssue: updated.importIssue,
          canReimport: updated.canReimport,
          isReady: updated.isReady,
        }
    );
    const displayedRevision =
      generationControls.getAppliedProjection()?.contentRevision ?? recipeDetails?.contentRevision;
    if (updated.contentRevision && updated.contentRevision !== displayedRevision) {
      // Retire reads started before this content hint, including a pending refresh.
      generationControls.bumpGeneration();
      setQuantityNotice({ key: contentKey, error: false, available: true });
    }
  };

  const handleSaveImportIssue = async (draft: RecipeImportIssueDraft) => {
    if (!recipeDetails) return;
    const targetRecipeId = recipeDetails.id;
    const requestGen = ++requestGenRef.current;
    setReportPending(true);
    try {
      const submission = await saveRecipeImportIssue(targetRecipeId, draft);
      if (
        !activeRef.current ||
        recipeIdRef.current !== targetRecipeId ||
        requestGen !== requestGenRef.current
      ) {
        return;
      }
      applyReportRecipe(submission.recipe);
      if (submission.reimportLaunchFailed) throw new Error('Re-import launch failed');
      setReportContext(null);
      setReimportAcknowledgement(submission.reimportStarted);
    } finally {
      if (
        activeRef.current &&
        recipeIdRef.current === targetRecipeId &&
        requestGen === requestGenRef.current
      ) {
        setReportPending(false);
      }
    }
  };

  const handleResolveImportIssue = async () => {
    if (!recipeDetails) return;
    const targetRecipeId = recipeDetails.id;
    const requestGen = ++requestGenRef.current;
    setReportPending(true);
    try {
      const updated = await resolveRecipeImportIssue(targetRecipeId);
      if (
        !activeRef.current ||
        recipeIdRef.current !== targetRecipeId ||
        requestGen !== requestGenRef.current
      ) {
        return;
      }
      applyReportRecipe(updated);
      setReportContext(null);
    } finally {
      if (
        activeRef.current &&
        recipeIdRef.current === targetRecipeId &&
        requestGen === requestGenRef.current
      ) {
        setReportPending(false);
      }
    }
  };

  return {
    showDetailId,
    setShowDetailId,
    showOriginals,
    setShowOriginals,
    reportPending,
    reportContext,
    setReportContext,
    handleSaveImportIssue,
    handleResolveImportIssue,
  };
}
