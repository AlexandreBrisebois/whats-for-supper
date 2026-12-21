import { useRef, useState, type ChangeEvent, type MutableRefObject } from 'react';
import type { CaptureRating } from '@/hooks/useCapture';
import { usePdfCaptureStore } from '@/store/pdfCaptureStore';
import { validatePdfSelection } from '@/lib/pdfCapture';
import { useLibraryStore } from '@/store/libraryStore';
import { importRecipeShareBundle, parseRecipeBundleFile } from '@/lib/api/recipes';
import type { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import type { RecipeDto, RecipeShareBundleDto } from '@/lib/api/generated/models/index';

type AppLocale = ReturnType<typeof useLocale>['locale'];

interface UseBundleImportFlowOptions {
  locale: AppLocale;
  preparedOnly: boolean;
  isGoto: boolean;
  memberId: string | null;
  bundlePickerRequestedRef: MutableRefObject<boolean>;
  resetCapture: (() => void) | undefined;
  checkBundleDuplicate: (parsed: RecipeShareBundleDto) => Promise<void>;
  setFileDuplicate: (recipe: RecipeDto | null) => void;
  setShowDescribe: (value: boolean) => void;
  setShowUrlReview: (value: boolean) => void;
  returnTarget: string;
  onNavigate: (target: string) => void;
}

export function useBundleImportFlow({
  locale,
  preparedOnly,
  isGoto,
  memberId,
  bundlePickerRequestedRef,
  resetCapture,
  checkBundleDuplicate,
  setFileDuplicate,
  setShowDescribe,
  setShowUrlReview,
  returnTarget,
  onNavigate,
}: UseBundleImportFlowOptions) {
  const recipeFileInputRef = useRef<HTMLInputElement>(null);

  const [parsedBundle, setParsedBundle] = useState<RecipeShareBundleDto | null>(null);
  const [selectedBundleFileName, setSelectedBundleFileName] = useState<string | null>(null);
  const [bundleImportError, setBundleImportError] = useState<string | null>(null);
  const [isBundleSubmitting, setIsBundleSubmitting] = useState(false);
  const [bundleRating, setBundleRating] = useState<CaptureRating>(0);
  const [bundleNotes, setBundleNotes] = useState('');
  const [bundleStepsExpanded, setBundleStepsExpanded] = useState(false);

  const handleRecipeFileImport = () => {
    bundlePickerRequestedRef.current = true;
    setShowDescribe(false);
    setShowUrlReview(false);
    recipeFileInputRef.current?.click();
  };

  const handleRecipeBundleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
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
        t('demoContext.preparedFileType', 'Choose a shared recipe text file (.txt).', locale)
      );
      return;
    }
    if (file.name.toLowerCase().endsWith('.pdf') || file.type === 'application/pdf') {
      if (!memberId || isGoto) {
        setBundleImportError(t('capture.pdf.type', 'Choose a PDF file.', locale));
        return;
      }
      const invalid = validatePdfSelection(file);
      if (invalid) {
        setBundleImportError(
          invalid === 'size'
            ? t('capture.pdf.size', 'Choose a PDF up to 20 MiB.', locale)
            : t('capture.pdf.type', 'Choose a PDF file.', locale)
        );
        return;
      }
      resetCapture?.();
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

      await checkBundleDuplicate(parsed);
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
      onNavigate(returnTarget);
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

  const resetBundleState = () => {
    setParsedBundle(null);
    setSelectedBundleFileName(null);
    setBundleImportError(null);
  };

  return {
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
  };
}
