import { useRef, useEffect, useCallback, useId } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCapture } from '@/hooks/useCapture';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { useFamilyStore } from '@/store/familyStore';
import { useCaptureStore } from '@/store/captureStore';
import { useLocale } from '@/components/common/LocaleProvider';
import { ROUTES } from '@/lib/constants/routes';
import type { GoToListDto, GoToItem } from '@/lib/api/generated/models/index';
import { useDuplicateRecipeCheck } from './useDuplicateRecipeCheck';
import { usePhotoCaptureFlow } from './usePhotoCaptureFlow';
import { useBundleImportFlow } from './useBundleImportFlow';
import { useUrlCaptureFlow } from './useUrlCaptureFlow';
import { useDescribeCaptureFlow } from './useDescribeCaptureFlow';

export interface CaptureCompletionOptions {
  gotoDescription?: string;
  recipeId?: string | null;
  pendingName?: string;
  addPending?: boolean;
}

export interface MinimalCaptureProps {
  /** Restrict this surface to the existing local prepared-bundle operation. */
  preparedOnly?: boolean;
  /** When 'goto', wires the post-save saveSetting call */
  intent?: string;
  /** When 'describe', skips the camera box and opens the describe form directly */
  mode?: string;
  /** URL passed from server component searchParams (more reliable than useSearchParams for initial load) */
  initialUrl?: string;
  /** Title passed from server component searchParams */
  initialTitle?: string;
  /** Text passed from server component searchParams */
  initialText?: string;
  /** Return route passed from server component searchParams */
  initialReturnTo?: string;
}

export function resolveSafeReturnTo(raw: string | null | undefined): string {
  if (!raw) return ROUTES.HOME;
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return ROUTES.HOME;
  if (/[\r\n\t\0]/.test(trimmed) || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return ROUTES.HOME;
  }
  return trimmed;
}

function extractUrl(text: string | null): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s]+/);
  return match ? match[0] : null;
}

export function useMinimalCaptureController({
  preparedOnly = false,
  intent,
  mode,
  initialUrl,
  initialText,
  initialReturnTo,
}: MinimalCaptureProps) {
  const { locale } = useLocale();
  const photoNotesId = useId();
  const urlInputId = useId();
  const urlNotesId = useId();
  const describeNameId = useId();
  const describeNotesId = useId();
  const bundleNotesId = useId();
  const router = useRouter();
  const searchParams = useSearchParams();
  const familySettings = useFamilyStore((state) => state.familySettings);
  const loadGoTo = useFamilyStore((state) => state.loadGoTo);
  const saveGoTo = useFamilyStore((state) => state.saveGoTo);
  const {
    images,
    reset: resetCapture,
    addImage,
    removeImage,
    isSubmitting,
    submitRecipe,
    submitUrl,
    error,
    rating,
    setRating,
    notes,
    setNotes,
    selectedDishPhotoIndex,
    setSelectedDishPhotoIndex,
  } = useCapture();

  const bundlePickerRequested = useRef(false);

  const sharedUrl = initialUrl || searchParams.get('url');
  const sharedText = initialText || searchParams.get('text');
  const extractedUrl = sharedUrl || extractUrl(sharedText);
  const returnTarget = resolveSafeReturnTo(initialReturnTo ?? searchParams.get('returnTo'));

  const isGoto = intent === 'goto';
  const memberId = useFamilyStore((state) => state.selectedFamilyMemberId);
  const pdfSelection = usePdfCaptureStore((state) => state.selection);

  const navigateTo = useCallback(
    (target: string) => {
      router.push(target as any);
    },
    [router]
  );

  useEffect(() => {
    if (pdfSelection) resetCapture?.();
  }, [pdfSelection, resetCapture]);

  useEffect(() => {
    if (isGoto) {
      loadGoTo();
    }
  }, [isGoto, loadGoTo]);

  const appendGotoItem = useCallback(
    async (description: string, recipeId: string | undefined) => {
      if (!isGoto) return;
      const storeApi = typeof useFamilyStore.getState === 'function' ? useFamilyStore : null;
      if (storeApi) {
        await storeApi.getState().loadGoTo();
      } else {
        await loadGoTo();
      }
      const latestSettings = storeApi ? storeApi.getState().familySettings : familySettings;
      const currentGotos = (latestSettings['family_goto'] as GoToListDto)?.items ?? [];
      const newItem: GoToItem = {
        description,
        recipeId,
        status: 'pending',
      };
      const persistGoTo = storeApi ? storeApi.getState().saveGoTo : saveGoTo;
      await persistGoTo({ items: [...currentGotos, newItem] });
    },
    [familySettings, isGoto, loadGoTo, saveGoTo]
  );

  const onComplete = useCallback(
    async ({
      gotoDescription,
      recipeId,
      pendingName,
      addPending = false,
    }: CaptureCompletionOptions = {}) => {
      if (gotoDescription !== undefined) {
        await appendGotoItem(gotoDescription, recipeId ?? undefined);
      }
      if (addPending && recipeId) {
        useCaptureStore
          .getState()
          .addPending(pendingName ? { recipeId, name: pendingName } : { recipeId });
      }
      navigateTo(returnTarget);
    },
    [appendGotoItem, navigateTo, returnTarget]
  );

  const {
    urlInput,
    setUrlInput,
    showUrlReview,
    setShowUrlReview,
    isUrlCapturing,
    urlCaptureError,
    handleUrlCapture,
    resetUrlState,
  } = useUrlCaptureFlow({
    locale,
    initialUrlInput: extractedUrl || '',
    initialShowUrlReview: !!extractedUrl,
    submitUrl,
    onComplete,
  });

  const {
    describeName,
    setDescribeName,
    describeText,
    setDescribeText,
    showDescribe,
    setShowDescribe,
    isDescribing,
    describeError,
    handleDescribeSubmit,
    resetDescribeState,
  } = useDescribeCaptureFlow({
    locale,
    initialShowDescribe: mode === 'describe',
    onComplete,
  });

  const {
    duplicateRecipeId,
    setDuplicateRecipeId,
    fileDuplicate,
    setFileDuplicate,
    urlDuplicate,
    describeDuplicate,
    checkBundleDuplicate,
    clearDuplicates,
  } = useDuplicateRecipeCheck({ urlInput, describeName });

  const {
    fileInputRef,
    galleryInputRef,
    photoEntries,
    photoUrlMap,
    isPhotoSubmitPending,
    showPhotoUploadOverlay,
    isDragging,
    handleCapture,
    handleGallery,
    handleFileChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleSave,
  } = usePhotoCaptureFlow({
    mode,
    preparedOnly,
    bundlePickerRequested,
    images,
    addImage,
    isSubmitting,
    submitRecipe,
    appendGotoItem,
    returnTarget,
    onNavigate: navigateTo,
  });

  const {
    recipeFileInputRef,
    parsedBundle,
    selectedBundleFileName,
    bundleImportError,
    setBundleImportError,
    isBundleSubmitting,
    bundleRating,
    setBundleRating,
    bundleNotes,
    setBundleNotes,
    bundleStepsExpanded,
    setBundleStepsExpanded,
    handleRecipeFileImport,
    handleRecipeBundleFileChange,
    handleAcceptBundle,
    resetBundleState,
  } = useBundleImportFlow({
    locale,
    preparedOnly,
    isGoto,
    memberId,
    bundlePickerRequestedRef: bundlePickerRequested,
    resetCapture,
    checkBundleDuplicate,
    setFileDuplicate,
    setShowDescribe,
    setShowUrlReview,
    returnTarget,
    onNavigate: navigateTo,
  });

  const isAnySubmitting =
    isSubmitting || isPhotoSubmitPending || isUrlCapturing || isDescribing || isBundleSubmitting;

  const handleCancelCapture = () => {
    if (isAnySubmitting) return;
    resetCapture?.();
    resetDescribeState();
    resetUrlState();
    resetBundleState();
    clearDuplicates();
    navigateTo(returnTarget);
  };

  return {
    locale,
    ids: {
      photoNotesId,
      urlInputId,
      urlNotesId,
      describeNameId,
      describeNotesId,
      bundleNotesId,
    },
    refs: {
      fileInputRef,
      galleryInputRef,
      recipeFileInputRef,
    },
    isGoto,
    pdfSelection,
    images,
    photoEntries,
    photoUrlMap,
    removeImage,
    isSubmitting,
    isPhotoSubmitPending,
    showPhotoUploadOverlay,
    isUrlCapturing,
    urlCaptureError,
    isDescribing,
    describeError,
    isBundleSubmitting,
    isAnySubmitting,
    error,
    rating,
    setRating,
    notes,
    setNotes,
    selectedDishPhotoIndex,
    setSelectedDishPhotoIndex,
    urlInput,
    setUrlInput,
    describeName,
    setDescribeName,
    describeText,
    setDescribeText,
    showDescribe,
    setShowDescribe,
    showUrlReview,
    setShowUrlReview,
    isDragging,
    parsedBundle,
    selectedBundleFileName,
    bundleImportError,
    setBundleImportError,
    bundleRating,
    setBundleRating,
    bundleNotes,
    setBundleNotes,
    bundleStepsExpanded,
    setBundleStepsExpanded,
    duplicateRecipeId,
    setDuplicateRecipeId,
    fileDuplicate,
    urlDuplicate,
    describeDuplicate,
    handleUrlCapture,
    handleCapture,
    handleGallery,
    handleRecipeFileImport,
    handleFileChange,
    handleRecipeBundleFileChange,
    handleDragOver,
    handleDragLeave,
    handleDrop,
    handleSave,
    handleAcceptBundle,
    handleDescribeSubmit,
    handleCancelCapture,
  };
}
