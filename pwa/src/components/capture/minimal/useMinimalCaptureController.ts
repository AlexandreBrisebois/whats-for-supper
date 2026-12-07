import { useRef, useState, useEffect, useCallback, useId } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useCapture, type CaptureRating } from '@/hooks/useCapture';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { validatePdfSelection } from '@/lib/pdfCapture';
import { useFamilyStore } from '@/store/familyStore';
import { useCaptureStore } from '@/store/captureStore';
import { useLibraryStore } from '@/store/libraryStore';
import { apiClient } from '@/lib/api/api-client';
import { importRecipeShareBundle, parseRecipeBundleFile } from '@/lib/api/recipes';
import { useLocale } from '@/components/common/LocaleProvider';
import { ROUTES } from '@/lib/constants/routes';
import { t } from '@/locales';
import type {
  GoToListDto,
  GoToItem,
  RecipeShareBundleDto,
  RecipeDto,
} from '@/lib/api/generated/models/index';

const PHOTO_UPLOAD_OVERLAY_DELAY_MS = 800;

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

function buildPhotoEntries(images: File[]) {
  const counts = new Map<string, number>();
  return images.map((file) => {
    const base = `${file.name}:${file.size}:${file.type}`;
    const occ = counts.get(base) ?? 0;
    counts.set(base, occ + 1);
    return { file, key: `${base}#${occ}` };
  });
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

  const fileInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const recipeFileInputRef = useRef<HTMLInputElement>(null);
  const bundlePickerRequested = useRef(false);
  const photoSubmitLockRef = useRef(false);
  const photoUploadOverlayTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const sharedUrl = initialUrl || searchParams.get('url');
  const sharedText = initialText || searchParams.get('text');
  const extractedUrl = sharedUrl || extractUrl(sharedText);
  const returnTarget = resolveSafeReturnTo(initialReturnTo ?? searchParams.get('returnTo'));

  const [isUrlCapturing, setIsUrlCapturing] = useState(false);
  const [urlCaptureError, setUrlCaptureError] = useState<string | null>(null);
  const [describeName, setDescribeName] = useState('');
  const [describeText, setDescribeText] = useState('');
  const [isDescribing, setIsDescribing] = useState(false);
  const [describeError, setDescribeError] = useState<string | null>(null);
  const [urlInput, setUrlInput] = useState(extractedUrl || '');
  const [isPhotoSubmitPending, setIsPhotoSubmitPending] = useState(false);
  const [showPhotoUploadOverlay, setShowPhotoUploadOverlay] = useState(false);

  const [showDescribe, setShowDescribe] = useState(mode === 'describe');
  const [showUrlReview, setShowUrlReview] = useState(!!extractedUrl);
  const [isDragging, setIsDragging] = useState(false);
  const [parsedBundle, setParsedBundle] = useState<RecipeShareBundleDto | null>(null);
  const [selectedBundleFileName, setSelectedBundleFileName] = useState<string | null>(null);
  const [bundleImportError, setBundleImportError] = useState<string | null>(null);
  const [isBundleSubmitting, setIsBundleSubmitting] = useState(false);
  const [bundleRating, setBundleRating] = useState<CaptureRating>(0);
  const [bundleNotes, setBundleNotes] = useState('');
  const [bundleStepsExpanded, setBundleStepsExpanded] = useState(false);

  const [duplicateRecipeId, setDuplicateRecipeId] = useState<string | null>(null);
  const [fileDuplicate, setFileDuplicate] = useState<RecipeDto | null>(null);
  const [urlDuplicate, setUrlDuplicate] = useState<RecipeDto | null>(null);
  const [describeDuplicate, setDescribeDuplicate] = useState<RecipeDto | null>(null);

  const isGoto = intent === 'goto';
  const memberId = useFamilyStore((state) => state.selectedFamilyMemberId);
  const pdfSelection = usePdfCaptureStore((state) => state.selection);
  const photoUrlsRef = useRef<Map<string, string>>(new Map());
  const [photoUrlMap, setPhotoUrlMap] = useState<Record<string, string>>({});

  const photoEntries = buildPhotoEntries(images);

  useEffect(() => {
    const entries = buildPhotoEntries(images);
    const currentMap = photoUrlsRef.current;
    const nextKeys = new Set(entries.map((entry) => entry.key));
    let changed = currentMap.size !== nextKeys.size;

    for (const [key, url] of Array.from(currentMap.entries())) {
      if (!nextKeys.has(key)) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
        currentMap.delete(key);
        changed = true;
      }
    }

    for (const { file, key } of entries) {
      if (!currentMap.has(key)) {
        currentMap.set(key, URL.createObjectURL(file));
        changed = true;
      }
    }

    if (changed) {
      setPhotoUrlMap(Object.fromEntries(currentMap));
    }
  }, [images]);

  useEffect(() => {
    const currentMap = photoUrlsRef.current;
    return () => {
      for (const url of currentMap.values()) {
        if (typeof URL.revokeObjectURL === 'function') {
          URL.revokeObjectURL(url);
        }
      }
      currentMap.clear();
    };
  }, []);

  useEffect(() => {
    if (pdfSelection) resetCapture?.();
  }, [pdfSelection, resetCapture]);

  useEffect(() => {
    if (isGoto) {
      loadGoTo();
    }
  }, [isGoto, loadGoTo]);

  useEffect(() => {
    const trimmed = urlInput.trim();
    const timer = setTimeout(
      async () => {
        if (!trimmed) {
          setUrlDuplicate(null);
          return;
        }
        try {
          const res = await apiClient.api.recipes.get({
            query: { url: trimmed },
            queryParameters: { url: trimmed },
          } as any);
          setUrlDuplicate(res?.recipes?.[0] || null);
        } catch (err) {
          console.error('Error checking duplicate URL:', err);
        }
      },
      trimmed ? 500 : 0
    );

    return () => clearTimeout(timer);
  }, [urlInput]);

  useEffect(() => {
    const trimmed = describeName.trim();
    const timer = setTimeout(
      async () => {
        if (!trimmed) {
          setDescribeDuplicate(null);
          return;
        }
        try {
          const res = await apiClient.api.recipes.get({
            query: { name: trimmed },
            queryParameters: { name: trimmed },
          } as any);
          setDescribeDuplicate(res?.recipes?.[0] || null);
        } catch (err) {
          console.error('Error checking duplicate describe name:', err);
        }
      },
      trimmed ? 500 : 0
    );

    return () => clearTimeout(timer);
  }, [describeName]);

  useEffect(() => {
    if (!isPhotoSubmitPending) {
      if (photoUploadOverlayTimerRef.current) {
        clearTimeout(photoUploadOverlayTimerRef.current);
        photoUploadOverlayTimerRef.current = null;
      }
      return;
    }

    photoUploadOverlayTimerRef.current = setTimeout(() => {
      setShowPhotoUploadOverlay(true);
      photoUploadOverlayTimerRef.current = null;
    }, PHOTO_UPLOAD_OVERLAY_DELAY_MS);

    return () => {
      if (photoUploadOverlayTimerRef.current) {
        clearTimeout(photoUploadOverlayTimerRef.current);
        photoUploadOverlayTimerRef.current = null;
      }
    };
  }, [isPhotoSubmitPending]);

  useEffect(() => {
    if (mode === 'photo' && !preparedOnly && !bundlePickerRequested.current) {
      fileInputRef.current?.click();
    }
  }, [mode, preparedOnly]);

  const appendGotoItem = useCallback(
    async (description: string, recipeId: string | undefined) => {
      if (!isGoto) return;
      const currentGotos = (familySettings['family_goto'] as GoToListDto)?.items ?? [];
      const newItem: GoToItem = {
        description,
        recipeId,
        status: 'pending',
      };
      await saveGoTo({ items: [...currentGotos, newItem] });
    },
    [familySettings, isGoto, saveGoTo]
  );

  const handleUrlCapture = useCallback(
    async (url: string) => {
      setIsUrlCapturing(true);
      setUrlCaptureError(null);
      try {
        const id = await submitUrl(url);
        await appendGotoItem('Recipe from link', id);
        if (id) {
          useCaptureStore.getState().addPending({ recipeId: id });
        }
        router.push(returnTarget as any);
      } catch (err) {
        setUrlCaptureError(
          err instanceof Error
            ? err.message
            : t('capture.linkCaptureFailed', 'Failed to capture link.', locale)
        );
      } finally {
        setIsUrlCapturing(false);
      }
    },
    [appendGotoItem, locale, returnTarget, router, submitUrl]
  );

  const handleCapture = () => {
    fileInputRef.current?.click();
  };

  const handleGallery = () => {
    galleryInputRef.current?.click();
  };

  const handleRecipeFileImport = () => {
    bundlePickerRequested.current = true;
    setShowDescribe(false);
    setShowUrlReview(false);
    recipeFileInputRef.current?.click();
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    files.forEach((file) => addImage(file));
    e.target.value = '';
  };

  const handleRecipeBundleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';

    if (!file) return;
    const textBundle =
      /\.(txt|recipe|json)$/i.test(file.name) ||
      ['text/plain', 'application/json'].includes(file.type);
    const aiFile =
      file.type.startsWith('image/') ||
      file.type === 'application/pdf' ||
      /\.(pdf|jpe?g|png|webp|gif|heic|avif|bmp)$/i.test(file.name);
    if (preparedOnly && (!textBundle || aiFile)) {
      setBundleImportError(
        t('demoContext.preparedFileType', 'Choose a shared recipe text file (.txt).')
      );
      return;
    }
    if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
      if (!memberId || isGoto) {
        setBundleImportError(t('capture.pdf.type', 'Choose a PDF file.'));
        return;
      }
      const invalid = validatePdfSelection(file);
      if (invalid) {
        setBundleImportError(
          invalid === 'size'
            ? t('capture.pdf.size', 'Choose a PDF up to 20 MiB.')
            : t('capture.pdf.type', 'Choose a PDF file.')
        );
        return;
      }
      resetCapture();
      setParsedBundle(null);
      setBundleImportError(null);
      usePdfCaptureStore.getState().select(file, memberId);
      return;
    }

    try {
      setBundleImportError(null);
      const parsed = await parseRecipeBundleFile(file);
      setParsedBundle(parsed);
      setSelectedBundleFileName(file.name);
      const initialRating = parsed.recipe?.rating;
      setBundleRating(
        initialRating === 1 || initialRating === 2 || initialRating === 3 ? initialRating : 0
      );
      setBundleNotes(parsed.recipe?.notes ?? '');
      setBundleStepsExpanded(false);
      setShowDescribe(false);
      setShowUrlReview(false);

      let duplicateMatch: RecipeDto | null = null;
      if (parsed.info?.recipeId) {
        const res = await apiClient.api.recipes.get({
          query: { id: parsed.info.recipeId },
          queryParameters: { id: parsed.info.recipeId },
        } as any);
        const match = res?.recipes?.[0] || null;
        if (match) duplicateMatch = match;
      }

      if (!duplicateMatch && parsed.recipe?.name) {
        const res = await apiClient.api.recipes.get({
          query: { name: parsed.recipe.name },
          queryParameters: { name: parsed.recipe.name },
        } as any);
        const match = res?.recipes?.[0] || null;
        if (match) duplicateMatch = match;
      }

      setFileDuplicate(duplicateMatch);
    } catch (error) {
      setParsedBundle(null);
      setSelectedBundleFileName(null);
      setFileDuplicate(null);
      setBundleImportError(
        error instanceof Error
          ? error.message
          : t('capture.invalidRecipeFile', 'This recipe file is not valid.', locale)
      );
    }
  };

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    if (!isDragging) setIsDragging(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    const files = Array.from(e.dataTransfer.files);
    if (files.length > 0) {
      files.forEach((file) => {
        if (file.type.startsWith('image/')) {
          addImage(file);
        }
      });
    }
  };

  const handleSave = async () => {
    if (photoSubmitLockRef.current || isPhotoSubmitPending || isSubmitting) {
      return;
    }

    photoSubmitLockRef.current = true;
    setShowPhotoUploadOverlay(false);
    setIsPhotoSubmitPending(true);
    try {
      const id = await submitRecipe();
      if (id) {
        await appendGotoItem('Your captured recipe', id);
        useCaptureStore.getState().addPending({ recipeId: id });
        router.push(returnTarget as any);
      }
    } finally {
      photoSubmitLockRef.current = false;
      setShowPhotoUploadOverlay(false);
      setIsPhotoSubmitPending(false);
    }
  };

  const handleAcceptBundle = async () => {
    if (!parsedBundle || isBundleSubmitting) return;

    setIsBundleSubmitting(true);
    setBundleImportError(null);

    try {
      const payload: RecipeShareBundleDto = {
        ...parsedBundle,
        recipe: {
          ...parsedBundle.recipe,
          rating: bundleRating > 0 ? bundleRating : null,
          notes: bundleNotes.trim() || null,
        },
      };
      const importedRecipe = await importRecipeShareBundle(payload);
      useLibraryStore.getState().pushNotification({
        recipeId: importedRecipe.id,
        name:
          importedRecipe.name ||
          parsedBundle.recipe?.name ||
          t('capture.recipeImported', 'Recipe imported', locale),
        imageUrl: importedRecipe.imageUrl || undefined,
        type: 'ready',
        ...(importedRecipe.importIssue?.reasons?.includes('duplicate')
          ? { isSuspectedDuplicate: true }
          : {}),
      });
      setParsedBundle(null);
      setSelectedBundleFileName(null);
      setFileDuplicate(null);
      setBundleRating(0);
      setBundleNotes('');
      setBundleStepsExpanded(false);
      router.push(returnTarget as any);
    } catch (error) {
      setBundleImportError(
        error instanceof Error
          ? error.message
          : t('capture.importBundleFailed', 'Could not import this recipe right now.', locale)
      );
    } finally {
      setIsBundleSubmitting(false);
    }
  };

  const handleDescribeSubmit = async () => {
    if (!describeName.trim()) {
      setDescribeError(t('capture.missingRecipeName', 'Please enter a recipe name.', locale));
      return;
    }
    setDescribeError(null);
    setIsDescribing(true);
    try {
      const response = await apiClient.api.recipes.describe.post({
        name: describeName.trim(),
        description: describeText.trim() || describeName.trim(),
      });
      const id = response?.data?.id ? String(response.data.id) : null;
      if (!id) throw new Error(t('capture.noRecipeIdReturned', 'No recipe ID returned.', locale));

      await appendGotoItem(describeName.trim(), id);
      useCaptureStore
        .getState()
        .addPending({ recipeId: id, name: describeName.trim() || undefined });
      router.push(returnTarget as any);
    } catch (err) {
      setDescribeError(
        err instanceof Error
          ? err.message
          : t('capture.submitFailed', 'Failed to submit. Please try again.', locale)
      );
    } finally {
      setIsDescribing(false);
    }
  };

  const isAnySubmitting =
    isSubmitting || isPhotoSubmitPending || isUrlCapturing || isDescribing || isBundleSubmitting;

  const handleCancelCapture = () => {
    if (isAnySubmitting) return;
    resetCapture?.();
    setShowDescribe(false);
    setShowUrlReview(false);
    setUrlInput('');
    setUrlCaptureError(null);
    setUrlDuplicate(null);
    setDescribeName('');
    setDescribeText('');
    setDescribeError(null);
    setDescribeDuplicate(null);
    setParsedBundle(null);
    setSelectedBundleFileName(null);
    setBundleImportError(null);
    setFileDuplicate(null);
    router.push(returnTarget as any);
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
