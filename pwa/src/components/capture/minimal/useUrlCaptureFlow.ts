import { useCallback, useRef, useState } from 'react';
import type { useLocale } from '@/components/common/LocaleProvider';
import type { CapturePace } from '@/lib/api/settings';
import { t } from '@/locales';
import type { CaptureCompletionOptions } from './useMinimalCaptureController';

type AppLocale = ReturnType<typeof useLocale>['locale'];

interface UseUrlCaptureFlowOptions {
  locale: AppLocale;
  initialUrlInput: string;
  initialShowUrlReview: boolean;
  submitUrl: (url: string, processingPace?: CapturePace) => Promise<string | null>;
  processingPace: CapturePace;
  onComplete: (options?: CaptureCompletionOptions) => Promise<void>;
}

export function useUrlCaptureFlow({
  locale,
  initialUrlInput,
  initialShowUrlReview,
  submitUrl,
  processingPace,
  onComplete,
}: UseUrlCaptureFlowOptions) {
  const [urlInput, setUrlInput] = useState(initialUrlInput);
  const [showUrlReview, setShowUrlReview] = useState(initialShowUrlReview);
  const [isUrlCapturing, setIsUrlCapturing] = useState(false);
  const [urlCaptureError, setUrlCaptureError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const handleUrlCapture = useCallback(
    async (url: string) => {
      if (submitLockRef.current) return;
      submitLockRef.current = true;
      setIsUrlCapturing(true);
      setUrlCaptureError(null);
      try {
        const id = await submitUrl(url, processingPace);
        await onComplete({
          gotoDescription: t('capture.gotoRecipeFromLink', 'Recipe from link', locale),
          recipeId: id,
          addPending: Boolean(id),
        });
      } catch (err) {
        setUrlCaptureError(
          err instanceof Error
            ? err.message
            : t('capture.linkCaptureFailed', 'Failed to capture link.', locale)
        );
      } finally {
        submitLockRef.current = false;
        setIsUrlCapturing(false);
      }
    },
    [locale, onComplete, processingPace, submitUrl]
  );

  const resetUrlState = useCallback(() => {
    setShowUrlReview(false);
    setUrlInput('');
    setUrlCaptureError(null);
  }, []);

  return {
    urlInput,
    setUrlInput,
    showUrlReview,
    setShowUrlReview,
    isUrlCapturing,
    urlCaptureError,
    handleUrlCapture,
    resetUrlState,
  };
}
