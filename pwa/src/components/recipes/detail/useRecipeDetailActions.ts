import { useEffect, useRef, useState } from 'react';
import {
  getRecipeShareBundle,
  downloadRecipeBundleFile,
  updateRecipe,
  deleteRecipe,
  uploadRecipeOriginal,
  uploadUserRecipeHero,
  aiFillRecipe,
  regenerateHero,
  reindexRecipe,
  type Recipe,
} from '@/lib/api/recipes';
import { useRecipeNotesStore, flushRecipeNotes } from '@/store/recipeNotesStore';
import { useHeroMediaStore } from '@/store/heroMediaStore';
import { useUiStore } from '@/store/uiStore';
import { useFamilyStore } from '@/store/familyStore';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { GoToListDto } from '@/lib/api/generated/models/index';

const GOTO_KEY = 'family_goto';

export interface UseRecipeDetailActionsOptions {
  recipeId: string;
  recipe: Recipe | null;
  onClose: () => void;
  onDeleted?: () => void;
  onUseForDay: (recipe: Recipe, specificDayIndex?: number) => Promise<void>;
}

export function useRecipeDetailActions({
  recipeId,
  recipe,
  onClose,
  onDeleted,
  onUseForDay,
}: UseRecipeDetailActionsOptions) {
  const { locale } = useLocale();
  const [rating, setRating] = useState(0);
  const [isDiscoverable, setIsDiscoverable] = useState(false);
  const [isUpdatingDiscovery, setIsUpdatingDiscovery] = useState(false);

  const [moveError, setMoveError] = useState<string | null>(null);
  const [isReindexing, setIsReindexing] = useState(false);
  const [reindexFeedback, setReindexFeedback] = useState<'queued' | 'error' | null>(null);

  const [failedHero, setFailedHero] = useState<string | null>(null);
  const [isRequestingHeroRefresh, setIsRequestingHeroRefresh] = useState(false);
  const [isUploadingUserHero, setIsUploadingUserHero] = useState(false);
  const [isAiFilling, setIsAiFilling] = useState(false);
  const [aiFillFeedback, setAiFillFeedback] = useState<'queued' | 'error' | null>(null);
  const [heroRegenerateErrorState, setHeroRegenerateErrorState] = useState<{
    recipeId: string;
    message: string;
  } | null>(null);
  const [isSavingGoto, setIsSavingGoto] = useState(false);
  const [showOriginals, setShowOriginals] = useState(false);
  const [showHeroPhoto, setShowHeroPhoto] = useState(false);
  const [isSharingRecipe, setIsSharingRecipe] = useState(false);
  const [shareError, setShareError] = useState<string | null>(null);
  const [showCooksMode, setShowCooksMode] = useState(false);

  const [isSavingAction, setIsSavingAction] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const actionPendingRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const userHeroFileInputRef = useRef<HTMLInputElement>(null);

  const notesDraft = useRecipeNotesStore((state) => state.drafts[recipeId]);
  const notes = notesDraft?.text ?? '';
  const notesSaved = notesDraft?.status === 'saved';

  const addToast = useUiStore((state) => state.addToast);
  const removeToast = useUiStore((state) => state.removeToast);
  const heroRevision = useHeroMediaStore((state) => state.revisions[recipeId.toLowerCase()]);
  const isHeroRefreshQueued = useHeroMediaStore((state) =>
    Boolean(state.queuedRefreshes[recipeId.toLowerCase()])
  );
  const markHeroRefreshQueued = useHeroMediaStore((state) => state.markRefreshQueued);
  const heroRegenerateError =
    heroRegenerateErrorState?.recipeId === recipeId ? heroRegenerateErrorState.message : null;
  const familySettings = useFamilyStore((state) => state.familySettings);
  const loadGoTo = useFamilyStore((state) => state.loadGoTo);
  const saveGoTo = useFamilyStore((state) => state.saveGoTo);

  const currentGotos = (familySettings[GOTO_KEY] as GoToListDto)?.items ?? [];
  const isCurrentGoto = currentGotos.some((g) => g.recipeId === recipe?.id);

  useEffect(() => {
    void loadGoTo();
  }, [loadGoTo]);

  useEffect(() => {
    return () => {
      void flushRecipeNotes(recipeId).then(() => {
        if (useRecipeNotesStore.getState().drafts[recipeId]?.status === 'error') {
          addToast({
            type: 'error',
            message: t(
              'recipes.notesCloseError',
              'Notes could not be saved. Reopen the recipe to retry; your draft is retained.',
              locale
            ),
          });
        }
      });
    };
  }, [recipeId, addToast, locale]);

  const syncRecipeMetadata = (source: Recipe) => {
    setRating(source.rating ?? 0);
    setIsDiscoverable(source.isDiscoverable ?? false);
  };

  const isActionPending = () => actionPendingRef.current;

  const closeDetail = () => {
    if (!actionPendingRef.current) onClose();
  };

  const handleRatingChange = async (nextRating: number) => {
    const newValue = rating === nextRating ? 0 : nextRating;
    setRating(newValue);
    if (!recipe) return;
    await updateRecipe(recipe.id, { rating: newValue });
  };

  const handleToggleDiscovery = async () => {
    if (!recipe) return;
    const next = !isDiscoverable;
    setIsDiscoverable(next);
    setIsUpdatingDiscovery(true);
    try {
      await updateRecipe(recipe.id, { isDiscoverable: next });
    } catch (error) {
      console.error('Failed to toggle discovery', error);
      addToast({
        message: next
          ? t(
              'recipes.discoveryEnableFailed',
              'Could not turn on Ask the Family. Check that Supper is selected in meal types, then try again.',
              locale
            )
          : t(
              'recipes.discoveryDisableFailed',
              'Could not turn off Ask the Family. Try again.',
              locale
            ),
        type: 'error',
      });
      setIsDiscoverable(!next);
    } finally {
      setIsUpdatingDiscovery(false);
    }
  };

  const handleUseRecipe = async () => {
    if (!recipe || actionPendingRef.current) return;
    actionPendingRef.current = true;
    setActionError(null);
    setIsSavingAction(true);
    try {
      await onUseForDay(recipe);
    } catch (error) {
      setActionError(
        error instanceof Error
          ? error.message
          : t('recipes.planFailed', 'Could not save this meal. Try again.', locale)
      );
    } finally {
      actionPendingRef.current = false;
      setIsSavingAction(false);
    }
  };

  const handleMoveToBin = async () => {
    if (!recipe) return;
    setMoveError(null);
    setIsSavingAction(true);
    try {
      await deleteRecipe(recipe.id);
      onDeleted?.();
      onClose();
    } catch (error) {
      console.error('Failed to move recipe to bin', error);
      const apiError = error as {
        responseStatusCode?: number;
        status?: number;
        messageEscaped?: string | null;
        message?: string | null;
      };
      const status = apiError?.responseStatusCode ?? apiError?.status;
      const conflictMessage =
        status === 409
          ? apiError.messageEscaped?.trim() ||
            (apiError.message?.trim() &&
            apiError.message.trim().toLowerCase() !== 'unexpected error'
              ? apiError.message.trim()
              : null)
          : null;
      setMoveError(
        conflictMessage ||
          t(
            'recipes.moveToBinError',
            'Could not move this recipe to the Recycle Bin. Try again.',
            locale
          )
      );
    } finally {
      setIsSavingAction(false);
    }
  };

  const handleReindexRecipe = async () => {
    if (!recipe || isReindexing) return;
    setIsReindexing(true);
    setReindexFeedback(null);
    try {
      await reindexRecipe(recipe.id);
      setReindexFeedback('queued');
    } catch {
      setReindexFeedback('error');
    } finally {
      setIsReindexing(false);
    }
  };

  const handleHeroCameraClick = () => {
    fileInputRef.current?.click();
  };

  const handleUserHeroClick = () => {
    userHeroFileInputRef.current?.click();
  };

  const handleUserHeroFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !recipe) return;
    setIsUploadingUserHero(true);
    try {
      const result = await uploadUserRecipeHero(recipe.id, file);
      setFailedHero(null);
      useHeroMediaStore.getState().applyHeroUpdated({
        recipeId: recipe.id,
        etag: result.etag,
        updatedAt: result.updatedAt,
      });
    } catch (error) {
      console.error('Failed to upload dish photo', error);
      addToast({
        type: 'error',
        message: t('recipes.uploadFailed', 'Failed to upload photo', locale),
      });
    } finally {
      setIsUploadingUserHero(false);
      if (userHeroFileInputRef.current) {
        userHeroFileInputRef.current.value = '';
      }
    }
  };

  const handleAiFillMissing = async () => {
    if (!recipe || isAiFilling) return;
    setIsAiFilling(true);
    setAiFillFeedback(null);
    try {
      await aiFillRecipe(recipe.id, 'fill_missing');
      setAiFillFeedback('queued');
    } catch {
      setAiFillFeedback('error');
    } finally {
      setIsAiFilling(false);
    }
  };

  const handleAiRereadOriginal = async () => {
    if (!recipe || isAiFilling) return;
    setIsAiFilling(true);
    setAiFillFeedback(null);
    try {
      await aiFillRecipe(recipe.id, 'reread_original');
      setAiFillFeedback('queued');
    } catch {
      setAiFillFeedback('error');
    } finally {
      setIsAiFilling(false);
    }
  };

  const handleHeroRegenerateClick = async () => {
    if (!recipe || isHeroRefreshQueued || isRequestingHeroRefresh) return;
    setIsRequestingHeroRefresh(true);
    setHeroRegenerateErrorState(null);
    try {
      await regenerateHero(recipe.id);
      markHeroRefreshQueued(recipe.id);
    } catch (error) {
      console.error('Failed to regenerate hero', error);
      setHeroRegenerateErrorState({
        recipeId: recipe.id,
        message: t('recipes.heroRefreshFailed', "Couldn't queue hero refresh. Try again.", locale),
      });
    } finally {
      setIsRequestingHeroRefresh(false);
    }
  };

  const handleSetGoto = async () => {
    if (!recipe || isSavingGoto) return;

    setIsSavingGoto(true);
    try {
      const newList = [...currentGotos];
      const index = newList.findIndex((g) => g.recipeId === recipe.id);

      if (index >= 0) {
        newList.splice(index, 1);
      } else {
        newList.push({
          recipeId: recipe.id,
          description: recipe.name!,
          imageUrl: recipe.imageUrl,
          status: recipe.isReady ? 'ready' : 'pending',
        });
      }

      await saveGoTo({ items: newList });
    } catch (error) {
      console.error('Failed to update GOTO recipe', error);
      addToast({
        type: 'error',
        message: t('recipes.gotoUpdateFailed', 'Could not update GOTO', locale),
      });
    } finally {
      setIsSavingGoto(false);
    }
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !recipe) return;

    try {
      await uploadRecipeOriginal(recipe.id, file);
      setHeroRegenerateErrorState(null);
      markHeroRefreshQueued(recipe.id);
    } catch (error) {
      console.error('Failed to upload photo', error);
      addToast({
        type: 'error',
        message: t('recipes.uploadFailed', 'Failed to upload photo', locale),
      });
    } finally {
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const handleShareRecipe = async () => {
    if (!recipe || isSharingRecipe) return;

    setIsSharingRecipe(true);
    setShareError(null);
    const toastId = addToast({
      type: 'loading',
      message: t('recipes.preparingShare', 'Preparing recipe…', locale),
      persistent: true,
    });

    try {
      const bundle = await getRecipeShareBundle(recipe.id);
      await downloadRecipeBundleFile(recipe.name, bundle);
    } catch (error) {
      const isAbortError = error instanceof DOMException && error.name === 'AbortError';
      if (!isAbortError) {
        console.error('Failed to share recipe', error);
        const message = error instanceof Error ? error.message : String(error);
        setShareError(
          tWithVars(
            'recipes.shareFailedWithDetail',
            'Could not share: {{message}}',
            { message },
            locale
          )
        );
      }
    } finally {
      removeToast(toastId);
      setIsSharingRecipe(false);
    }
  };

  return {
    rating,
    isDiscoverable,
    isUpdatingDiscovery,
    notesDraft,
    notes,
    notesSaved,
    moveError,
    setMoveError,
    isReindexing,
    reindexFeedback,
    failedHero,
    setFailedHero,
    heroRevision,
    isHeroRefreshQueued,
    isRequestingHeroRefresh,
    isUploadingUserHero,
    isAiFilling,
    aiFillFeedback,
    heroRegenerateError,
    isSavingGoto,
    isCurrentGoto,
    showOriginals,
    setShowOriginals,
    showHeroPhoto,
    setShowHeroPhoto,
    isSharingRecipe,
    shareError,
    showCooksMode,
    setShowCooksMode,
    isSavingAction,
    actionError,
    fileInputRef,
    userHeroFileInputRef,
    syncRecipeMetadata,
    isActionPending,
    closeDetail,
    handleRatingChange,
    handleToggleDiscovery,
    handleUseRecipe,
    handleMoveToBin,
    handleReindexRecipe,
    handleHeroCameraClick,
    handleUserHeroClick,
    handleUserHeroFileChange,
    handleHeroRegenerateClick,
    handleAiFillMissing,
    handleAiRereadOriginal,
    handleSetGoto,
    handleFileChange,
    handleShareRecipe,
  };
}
