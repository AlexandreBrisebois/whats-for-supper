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
import { useSharedRapidCaptureSession } from './useRapidCaptureSession';
import { useSharedPhotoClaim } from './useSharedPhotoClaim';

export interface CaptureCompletionOptions {
  gotoDescription?: string;
  recipeId?: string | null;
  pendingName?: string;
  addPending?: boolean;
}

export interface MinimalCaptureProps {
  preparedOnly?: boolean;
  intent?: string;
  mode?: string;
  initialUrl?: string;
  initialTitle?: string;
  initialText?: string;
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
  const session = useSharedRapidCaptureSession(!preparedOnly);

  const cleanPhotoShareUrl = useCallback(() => {
    const next = new URLSearchParams(searchParams.toString());
    next.delete('photoShare');
    next.delete('photoShareError');
    const query = next.toString();
    router.replace((query ? `/capture?${query}` : '/capture') as any);
  }, [router, searchParams]);

  const { photoShareError, clearPhotoShareError } = useSharedPhotoClaim({
    photoShareToken: searchParams.get('photoShare'),
    photoShareErrorParam: searchParams.get('photoShareError'),
    preparedOnly,
    locale,
    addImage,
    onCleanUrl: cleanPhotoShareUrl,
  });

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

  const urlFlow = useUrlCaptureFlow({
    locale,
    initialUrlInput: extractedUrl || '',
    initialShowUrlReview: !!extractedUrl,
    submitUrl,
    processingPace: session.processingPace,
    onComplete,
  });

  const describeFlow = useDescribeCaptureFlow({
    locale,
    initialShowDescribe: mode === 'describe',
    processingPace: session.processingPace,
    onComplete,
  });

  const duplicates = useDuplicateRecipeCheck({
    urlInput: urlFlow.urlInput,
    describeName: describeFlow.describeName,
  });

  const photoFlow = usePhotoCaptureFlow({
    locale,
    mode,
    preparedOnly,
    isGoto,
    bundlePickerRequested,
    images,
    addImage,
    isSubmitting,
    submitRecipe,
    processingPace: session.processingPace,
    appendGotoItem,
    returnTarget,
    onNavigate: navigateTo,
  });

  const bundleFlow = useBundleImportFlow({
    locale,
    preparedOnly,
    isGoto,
    memberId,
    bundlePickerRequestedRef: bundlePickerRequested,
    resetCapture,
    checkBundleDuplicate: duplicates.checkBundleDuplicate,
    setFileDuplicate: duplicates.setFileDuplicate,
    setShowDescribe: describeFlow.setShowDescribe,
    setShowUrlReview: urlFlow.setShowUrlReview,
    returnTarget,
    onNavigate: navigateTo,
  });

  const isAnySubmitting =
    isSubmitting ||
    photoFlow.isPhotoSubmitPending ||
    urlFlow.isUrlCapturing ||
    describeFlow.isDescribing ||
    bundleFlow.isBundleSubmitting;

  const handleCancelCapture = () => {
    if (isAnySubmitting) return;
    clearPhotoShareError();
    resetCapture?.();
    describeFlow.resetDescribeState();
    urlFlow.resetUrlState();
    bundleFlow.resetBundleState();
    duplicates.clearDuplicates();
    navigateTo(returnTarget);
  };

  return {
    locale,
    isPrepareNow: session.isPrepareNow,
    setPrepareNow: session.setPrepareNow,
    ids: {
      photoNotesId,
      urlInputId,
      urlNotesId,
      describeNameId,
      describeNotesId,
      bundleNotesId,
    },
    refs: {
      fileInputRef: photoFlow.fileInputRef,
      galleryInputRef: photoFlow.galleryInputRef,
      recipeFileInputRef: bundleFlow.recipeFileInputRef,
    },
    isGoto,
    pdfSelection,
    images,
    removeImage,
    isSubmitting,
    isAnySubmitting,
    error: error ?? photoShareError,
    rating,
    setRating,
    notes,
    setNotes,
    selectedDishPhotoIndex,
    setSelectedDishPhotoIndex,
    ...photoFlow,
    ...urlFlow,
    ...describeFlow,
    ...bundleFlow,
    ...duplicates,
    handleCancelCapture,
  };
}
