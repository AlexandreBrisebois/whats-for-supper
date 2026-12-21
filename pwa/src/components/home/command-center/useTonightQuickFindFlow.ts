import { useCallback, type Dispatch, type SetStateAction } from 'react';
import type { useRouter } from 'next/navigation';
import { decideOccupiedMealPlanning, mealIncludesRecipe } from '@/components/recipes/addOrReplace';
import { upsertSupperDish } from '@/lib/api/planner';
import { calendarDayIndex, type CalendarContext } from '@/lib/deployment-calendar';
import type { AssignmentRecipe } from '@/lib/planner/slotAssignment';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';
import { selectTodayState, useWeekStore, type WeekState } from '@/store/weekStore';
import type { QuickFindSelection, RecoveryFlowState } from './types';

interface UseTonightQuickFindFlowParams {
  router: ReturnType<typeof useRouter>;
  actionContext: CalendarContext | null;
  assignRecipe: WeekState['assignTonightRecipe'];
  sync: WeekState['syncToday'];
  recoveryFlow: RecoveryFlowState;
  setRecoveryFlow: Dispatch<SetStateAction<RecoveryFlowState>>;
}

export function useTonightQuickFindFlow({
  router,
  actionContext,
  assignRecipe,
  sync,
  recoveryFlow,
  setRecoveryFlow,
}: UseTonightQuickFindFlowParams) {
  const { locale } = useLocale();
  const handleQuickFindSelect = useCallback(
    async (recipe: QuickFindSelection | null | undefined) => {
      const quickFindIntent = recoveryFlow.kind === 'quick_find' ? recoveryFlow.intent : null;
      setRecoveryFlow({ kind: 'closed' });
      if (!recipe?.id) return;
      const selectedRecipe: AssignmentRecipe = {
        id: recipe.id,
        name: recipe.name ?? null,
        image: recipe.image ?? '',
      };
      if (quickFindIntent === 'pick_else') {
        const state = useWeekStore.getState();
        const today = selectTodayState(state);
        const todayDate = actionContext?.today ?? state.calendar?.today ?? '';
        const todayDay = state.schedule?.find((d) => String(d.date) === todayDate);
        const occurrenceId = todayDay?.occurrenceId ? String(todayDay.occurrenceId) : null;
        if (today.plan.kind === 'meal' && todayDate) {
          if (mealIncludesRecipe(today.plan, selectedRecipe.id)) {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: 'add',
                alreadyInMeal: true,
              },
            });
            return;
          }
          const decision = decideOccupiedMealPlanning({
            slot: {
              date: todayDate,
              status: today.status,
              isPast: false,
              preparation: todayDay?.preparation ?? null,
              plan: today.plan,
            },
            recipeId: selectedRecipe.id,
            mealTypes: recipe.mealTypes ?? null,
            origin: 'plannerPick',
            today: todayDate,
          });
          if (decision.kind === 'alreadyInMeal') {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: 'add',
                alreadyInMeal: true,
              },
            });
            return;
          }
          if (decision.kind === 'choose') {
            setRecoveryFlow({
              kind: 'add_or_replace',
              state: {
                date: todayDate,
                occurrenceId,
                plan: today.plan,
                recipe: selectedRecipe,
                primary: decision.primary,
                alreadyInMeal: false,
              },
            });
            return;
          }
        }
        setRecoveryFlow({
          kind: 'step2',
          intent: 'pick_else',
          pendingRecipe: selectedRecipe,
        });
      } else {
        assignRecipe(selectedRecipe, actionContext ?? undefined);
      }
    },
    [actionContext, assignRecipe, recoveryFlow, setRecoveryFlow]
  );

  const handleConfirmAddDish = useCallback(async () => {
    if (recoveryFlow.kind !== 'add_or_replace') return;
    const current = recoveryFlow.state;
    if (current.alreadyInMeal || current.submitting) return;
    if (!current.occurrenceId) {
      setRecoveryFlow({
        kind: 'add_or_replace',
        state: {
          ...current,
          error: t(
            'recipes.addDishFailed',
            'Could not add this dish. Review the selected day in Planner.',
            locale
          ),
        },
      });
      return;
    }
    setRecoveryFlow({
      kind: 'add_or_replace',
      state: { ...current, submitting: true, error: null },
    });
    try {
      await upsertSupperDish(current.date, current.recipe.id, {
        occurrenceId: current.occurrenceId,
      });
      await sync();
      setRecoveryFlow({ kind: 'closed' });
    } catch {
      setRecoveryFlow({
        kind: 'add_or_replace',
        state: {
          ...current,
          submitting: false,
          error: t(
            'recipes.addDishFailed',
            'Could not add this dish. Review the selected day in Planner.',
            locale
          ),
        },
      });
    }
  }, [locale, recoveryFlow, setRecoveryFlow, sync]);

  const handleConfirmReplaceMeal = useCallback(() => {
    if (recoveryFlow.kind !== 'add_or_replace') return;
    const current = recoveryFlow.state;
    if (current.alreadyInMeal || current.submitting) return;
    setRecoveryFlow({
      kind: 'step2',
      intent: 'pick_else',
      pendingRecipe: current.recipe,
    });
  }, [recoveryFlow, setRecoveryFlow]);

  const handleOpenAddOrReplaceDay = useCallback(() => {
    setRecoveryFlow({ kind: 'closed' });
    if (!actionContext) {
      router.push('/planner');
      return;
    }
    router.push(
      `/planner?dayIndex=${calendarDayIndex(actionContext)}&weekOffset=0&referenceWeekStartDate=${actionContext.referenceWeekStartDate}`
    );
  }, [actionContext, router, setRecoveryFlow]);

  return {
    handleQuickFindSelect,
    handleConfirmAddDish,
    handleConfirmReplaceMeal,
    handleOpenAddOrReplaceDay,
  };
}
