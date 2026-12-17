import { useCallback, useRef, useState } from 'react';
import type { useLocale } from '@/components/common/LocaleProvider';
import { apiClient } from '@/lib/api/api-client';
import type { CapturePace } from '@/lib/api/settings';
import { t } from '@/locales';
import type { CaptureDockAction } from './CaptureSaveDock';
import type { CaptureCompletionOptions } from './useMinimalCaptureController';

type AppLocale = ReturnType<typeof useLocale>['locale'];

interface UseDescribeCaptureFlowOptions {
  locale: AppLocale;
  initialShowDescribe: boolean;
  processingPace: CapturePace;
  onComplete: (options?: CaptureCompletionOptions) => Promise<void>;
}

export function useDescribeCaptureFlow({
  locale,
  initialShowDescribe,
  processingPace,
  onComplete,
}: UseDescribeCaptureFlowOptions) {
  const [describeName, setDescribeName] = useState('');
  const [describeText, setDescribeText] = useState('');
  const [showDescribe, setShowDescribe] = useState(initialShowDescribe);
  const [isDescribing, setIsDescribing] = useState(false);
  const [pendingDescribeAction, setPendingDescribeAction] = useState<CaptureDockAction | null>(
    null
  );
  const [describeError, setDescribeError] = useState<string | null>(null);
  const submitLockRef = useRef(false);

  const handleDescribeSubmit = useCallback(
    async (action: CaptureDockAction = 'save') => {
      if (submitLockRef.current) return;
      const trimmedName = describeName.trim();
      if (!trimmedName) {
        setDescribeError(t('capture.missingRecipeName', 'Please enter a recipe name.', locale));
        return;
      }
      submitLockRef.current = true;
      setDescribeError(null);
      setIsDescribing(true);
      setPendingDescribeAction(action);
      try {
        const response = await apiClient.api.recipes.describe.post({
          name: trimmedName,
          description: describeText.trim() || trimmedName,
          processingPace,
        });
        const id = response?.data?.id ? String(response.data.id) : null;
        if (!id) throw new Error(t('capture.noRecipeIdReturned', 'No recipe ID returned.', locale));

        await onComplete({
          gotoDescription: trimmedName,
          recipeId: id,
          pendingName: trimmedName || undefined,
          addPending: true,
          stayOnCapture: action === 'addAnother',
          processingPace,
        });
      } catch (err) {
        setDescribeError(
          err instanceof Error
            ? err.message
            : t('capture.submitFailed', 'Failed to submit. Please try again.', locale)
        );
      } finally {
        submitLockRef.current = false;
        setIsDescribing(false);
        setPendingDescribeAction(null);
      }
    },
    [describeName, describeText, locale, onComplete, processingPace]
  );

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
    pendingDescribeAction,
    describeError,
    handleDescribeSubmit,
    resetDescribeState,
  };
}
