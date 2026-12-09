import { useCallback, useState } from 'react';
import type { useLocale } from '@/components/common/LocaleProvider';
import { apiClient } from '@/lib/api/api-client';
import { t } from '@/locales';
import type { CaptureCompletionOptions } from './useMinimalCaptureController';

type AppLocale = ReturnType<typeof useLocale>['locale'];

interface UseDescribeCaptureFlowOptions {
  locale: AppLocale;
  initialShowDescribe: boolean;
  onComplete: (options?: CaptureCompletionOptions) => Promise<void>;
}

/**
 * Manages freeform recipe description state, validation, and submission.
 */
export function useDescribeCaptureFlow({
  locale,
  initialShowDescribe,
  onComplete,
}: UseDescribeCaptureFlowOptions) {
  const [describeName, setDescribeName] = useState('');
  const [describeText, setDescribeText] = useState('');
  const [showDescribe, setShowDescribe] = useState(initialShowDescribe);
  const [isDescribing, setIsDescribing] = useState(false);
  const [describeError, setDescribeError] = useState<string | null>(null);

  const handleDescribeSubmit = useCallback(async () => {
    const trimmedName = describeName.trim();
    if (!trimmedName) {
      setDescribeError(t('capture.missingRecipeName', 'Please enter a recipe name.', locale));
      return;
    }
    setDescribeError(null);
    setIsDescribing(true);
    try {
      const response = await apiClient.api.recipes.describe.post({
        name: trimmedName,
        description: describeText.trim() || trimmedName,
      });
      const id = response?.data?.id ? String(response.data.id) : null;
      if (!id) throw new Error(t('capture.noRecipeIdReturned', 'No recipe ID returned.', locale));

      await onComplete({
        gotoDescription: trimmedName,
        recipeId: id,
        pendingName: trimmedName || undefined,
        addPending: true,
      });
    } catch (err) {
      setDescribeError(
        err instanceof Error
          ? err.message
          : t('capture.submitFailed', 'Failed to submit. Please try again.', locale)
      );
    } finally {
      setIsDescribing(false);
    }
  }, [describeName, describeText, locale, onComplete]);

  const resetDescribeState = useCallback(() => {
    setShowDescribe(false);
    setDescribeName('');
    setDescribeText('');
    setDescribeError(null);
  }, []);

  return {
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
  };
}
