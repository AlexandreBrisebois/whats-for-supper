'use client';

import { useCallback, useMemo } from 'react';
import type { useRouter } from 'next/navigation';
import {
  addHostingCandidate,
  displayHostingTitle,
  getApiErrorStatus,
  getHostingOverview,
  newHostingMutationId,
} from '@/lib/api/hosting';
import type { Recipe } from '@/lib/api/recipes';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import type { buildDetailSheetPlanningProps } from './recipesDetailPlanningProps';
import { buildHostingPlannerReturnUrl } from './recipesSearchHelpers';
import type { useRecipesPlanningTarget } from './useRecipesPlanningTarget';

interface UseRecipesHostingSlotAssignmentParams {
  planningTarget: ReturnType<typeof useRecipesPlanningTarget>;
  router: ReturnType<typeof useRouter>;
  baseDetailSheetPlanningProps: ReturnType<typeof buildDetailSheetPlanningProps>;
}

export function useRecipesHostingSlotAssignment({
  planningTarget,
  router,
  baseDetailSheetPlanningProps,
}: UseRecipesHostingSlotAssignmentParams) {
  const { locale } = useLocale();
  const {
    hostingOccasion,
    isHostingAddDish,
    hostingReturnTo,
    hostingOverview,
    setHostingOverview,
    hostingLoadState,
    setHostingLoadState,
    weekOffset,
    suppliedReference,
    setDetailRecipeId,
  } = planningTarget;

  const hostingCancelUrl = buildHostingPlannerReturnUrl({
    occasionId: hostingOccasion,
    returnTo: hostingReturnTo,
    weekOffset,
    referenceWeekStartDate: suppliedReference,
  });

  const hostingBackUrl = useMemo(() => {
    if (hostingLoadState === 'notFound') {
      return buildHostingPlannerReturnUrl({
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    if (hostingOverview?.status === 'cancelled') {
      return buildHostingPlannerReturnUrl({
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    if (hostingOverview?.status === 'chosen') {
      return buildHostingPlannerReturnUrl({
        occasionId: hostingOccasion,
        returnTo: 'overview',
        weekOffset,
        referenceWeekStartDate: suppliedReference,
      });
    }
    return hostingCancelUrl;
  }, [
    hostingLoadState,
    hostingOverview?.status,
    hostingOccasion,
    weekOffset,
    suppliedReference,
    hostingCancelUrl,
  ]);

  const handleSelectForHosting = useCallback(
    async (recipe: Recipe) => {
      if (!hostingOccasion) return;
      try {
        await addHostingCandidate(hostingOccasion, recipe.id, newHostingMutationId());
        setDetailRecipeId(null);
        router.push(hostingCancelUrl);
      } catch (error) {
        const status = getApiErrorStatus(error);
        if (status === 409) {
          try {
            const latest = await getHostingOverview(hostingOccasion);
            setHostingOverview(latest);
          } catch {}
          setHostingLoadState('locked');
          return;
        }
        if (status === 404) {
          setHostingLoadState('notFound');
          return;
        }
        throw new Error(
          t('hostingHost.addCandidateFailed', 'Could not add this dish. Try again.', locale)
        );
      }
    },
    [
      hostingOccasion,
      hostingCancelUrl,
      locale,
      router,
      setDetailRecipeId,
      setHostingLoadState,
      setHostingOverview,
    ]
  );

  const detailSheetPlanningProps = isHostingAddDish
    ? {
        ...baseDetailSheetPlanningProps,
        plannerDayLabel: null,
        ingredientContext: undefined,
        planningNeedsCheck: false,
        plannedDayLabel: undefined,
        onOpenPlannedDay: undefined,
        planningEnabled: true,
        planningLoading: hostingLoadState === 'loading',
        planningMessageTone:
          hostingLoadState === 'locked' || hostingLoadState === 'notFound'
            ? ('alert' as const)
            : ('status' as const),
        planningMessage:
          hostingLoadState === 'locked'
            ? tWithVars(
                'hostingHost.dishesLocked',
                'Menu ideas for {{title}} are locked.',
                {
                  title: displayHostingTitle(hostingOverview?.title, locale),
                },
                locale
              )
            : hostingLoadState === 'notFound'
              ? t(
                  'hostingHost.occasionNotFound',
                  'This hosting occasion could not be found.',
                  locale
                )
              : undefined,
        planningActionLabel:
          hostingLoadState === 'locked'
            ? t('hostingHost.backToHosting', 'Back to hosting', locale)
            : hostingLoadState === 'notFound'
              ? t('hostingHost.backToPlanner', 'Back to Planner', locale)
              : hostingOverview
                ? tWithVars(
                    'hostingHost.addDishAction',
                    'Add to {{title}}',
                    {
                      title: displayHostingTitle(hostingOverview.title, locale),
                    },
                    locale
                  )
                : t('hostingHost.addDish', 'Add a menu idea', locale),
        onChangeDay: undefined,
        onRetryTarget:
          hostingLoadState === 'locked' || hostingLoadState === 'notFound'
            ? () => {
                setDetailRecipeId(null);
                router.push(hostingBackUrl);
              }
            : undefined,
        secondaryPlanningActionLabel: undefined,
        secondaryPlanningTestId: undefined,
        onSecondaryPlanningAction: undefined,
      }
    : baseDetailSheetPlanningProps;

  return {
    hostingCancelUrl,
    hostingBackUrl,
    handleSelectForHosting,
    detailSheetPlanningProps,
  };
}
