import { useCallback, useState } from 'react';
import type { useLocale } from '@/components/common/LocaleProvider';
import { t } from '@/locales';
import type { CaptureCompletionOptions } from './useMinimalCaptureController';

type AppLocale = ReturnType<typeof useLocale>['locale'];

interface UseUrlCaptureFlowOptions {
  locale: AppLocale;
  initialUrlInput: string;
  initialShowUrlReview: boolean;
  submitUrl: (url: string) => Promise<string | null>;
  onComplete: (options?: CaptureCompletionOptions) => Promise<void>;
}

/**
 * Manages URL-based recipe capture state, validation, and submission.
 */
export function useUrlCaptureFlow({
  locale,
  initialUrlInput,
  initialShowUrlReview,
  submitUrl,
  onComplete,
}: UseUrlCaptureFlowOptions) {
  const [urlInput, setUrlInput] = useState(initialUrlInput);
  const [showUrlReview, setShowUrlReview] = useState(initialShowUrlReview);
  const [isUrlCapturing, setIsUrlCapturing] = useState(false);
  const [urlCaptureError, setUrlCaptureError] = useState<string | null>(null);

  const handleUrlCapture = useCallback(
    async (url: string) => {
      setIsUrlCapturing(true);
      setUrlCaptureError(null);
      try {
        const id = await submitUrl(url);
        await onComplete({
          gotoDescription: 'Recipe from link',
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
        setIsUrlCapturing(false);
      }
    },
    [locale, onComplete, submitUrl]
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
