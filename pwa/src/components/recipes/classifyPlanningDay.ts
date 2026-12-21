import type { ScheduleDayDto } from '@/lib/api/generated/models';
import { displayHostingTitle } from '@/lib/api/hosting';
import { nonCookingLabel, nonCookingNote } from '@/lib/planner/nonCooking';
import { headlineDish, resolveDayPlan, type SupperPlan } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';
import type { Locale } from '@/lib/i18n';
import {
  formatMealDishLine,
  formatWeekdayForSupper,
  isMealFullyPrepared,
  mealAcceptsAddedDish,
  mealIncludesRecipe,
} from './addOrReplace';

export type PlanningDayCue = {
  label: string;
  tone: 'hearth' | 'muted';
  showChevron: boolean;
};

export type ClassifiedPlanningDay = {
  plan: SupperPlan;
  dish: ReturnType<typeof headlineDish>;
  isPast: boolean;
  isPastEmpty: boolean;
  isPrepared: boolean;
  isVoting: boolean;
  isReadOnly: boolean;
  isHostingOpen: boolean;
  isHostingChosen: boolean;
  canAddOrReplace: boolean;
  alreadyInMeal: boolean;
  isEditableNonCooking: boolean;
  isEditableEmpty: boolean;
  hasReviewPlanBadge: boolean;
  hostingTitle: string | null;
  daySummary: string;
  cue: PlanningDayCue | null;
};

export function classifyPlanningDay(
  day: ScheduleDayDto,
  today: string | undefined,
  selectedRecipeId?: string | null,
  locale?: Locale
): ClassifiedPlanningDay {
  const plan = resolveDayPlan(day);
  const dish = headlineDish(plan);
  const isPast = Boolean(today && day.date && day.date < today);
  const isPrepared = isMealFullyPrepared({
    status: day.status ?? undefined,
    preparation: day.preparation ?? null,
    plan,
  });
  const isVoting = day.status === 4;
  const isReadOnly = isPast || isPrepared || isVoting;
  const isHostingOpen = plan.kind === 'hosting' && plan.status === 'open';
  const isHostingChosen = plan.kind === 'hosting' && plan.status === 'chosen';
  const canAddOrReplace = mealAcceptsAddedDish(
    {
      date: day.date ?? undefined,
      status: day.status ?? undefined,
      isPast,
      preparation: day.preparation ?? null,
      plan,
    },
    today
  );
  const alreadyInMeal = mealIncludesRecipe(plan, selectedRecipeId);
  const isEditableNonCooking =
    !isReadOnly && (plan.kind === 'notCooking' || plan.kind === 'mystery');
  const isUnplannedStatus = day.status === undefined || day.status === 0;
  const isEditableEmpty =
    !isReadOnly && plan.kind === 'empty' && !day.removalToken && isUnplannedStatus;
  const hasNonZeroStatus = day.status !== undefined && day.status !== 0;
  const hasReviewPlanBadge = Boolean(day.removalToken) || hasNonZeroStatus;
  const isPastEmpty = isPast && plan.kind === 'empty' && !hasReviewPlanBadge;
  const hostingTitle = plan.kind === 'hosting' ? displayHostingTitle(plan.title, locale) : null;

  const daySummary = isHostingOpen
    ? tWithVars(
        'hostingHost.chooserVotingOpen',
        '{{title}} · Voting open',
        {
          title: hostingTitle ?? '',
        },
        locale
      )
    : plan.kind === 'notCooking' || plan.kind === 'mystery'
      ? [nonCookingLabel(plan, locale), nonCookingNote(plan)].filter(Boolean).join(' · ')
      : formatMealDishLine(plan, locale) ||
        (hasReviewPlanBadge
          ? t('recipes.reviewPlan', 'Review plan', locale)
          : t('recipes.emptySupper', 'No supper planned', locale));

  const cue: PlanningDayCue | null = isPastEmpty
    ? { label: t('recipes.pastDay', 'Past', locale), tone: 'muted', showChevron: false }
    : isEditableEmpty
      ? { label: t('recipes.planCue', 'Plan', locale), tone: 'hearth', showChevron: true }
      : alreadyInMeal
        ? {
            label: t(
              'recipes.alreadyInSupperCue',
              'Already in this supper · Open in Planner',
              locale
            ),
            tone: 'muted',
            showChevron: true,
          }
        : isVoting
          ? {
              label: t('recipes.openVoteInPlannerCue', 'Open vote in Planner', locale),
              tone: 'muted',
              showChevron: true,
            }
          : isReadOnly
            ? {
                label: hasReviewPlanBadge
                  ? t('recipes.reviewPlan', 'Review plan', locale)
                  : t('recipes.pastDay', 'Past', locale),
                tone: 'muted',
                showChevron: false,
              }
            : isHostingOpen && !isPast && Boolean(selectedRecipeId)
              ? {
                  label: tWithVars(
                    'hostingHost.chooserAddToVote',
                    "Add to {{title}}'s vote",
                    {
                      title: hostingTitle ?? '',
                    },
                    locale
                  ),
                  tone: 'hearth',
                  showChevron: true,
                }
              : isHostingOpen
                ? {
                    label: t('hostingHost.chooserManageOccasion', 'Manage occasion', locale),
                    tone: 'muted',
                    showChevron: true,
                  }
                : isEditableNonCooking
                  ? {
                      label: t('recipes.replacePlanCue', 'Replace plan', locale),
                      tone: 'hearth',
                      showChevron: true,
                    }
                  : canAddOrReplace && isHostingChosen
                    ? {
                        label: tWithVars(
                          'hostingHost.chooserAddToSupper',
                          "Add to {{day}}'s supper",
                          {
                            day: day.date ? formatWeekdayForSupper(day.date, locale) : '',
                          },
                          locale
                        ),
                        tone: 'hearth',
                        showChevron: true,
                      }
                    : canAddOrReplace
                      ? {
                          label: t(
                            'recipes.addOrReplaceCue',
                            'Tap to add as side or replace',
                            locale
                          ),
                          tone: 'hearth',
                          showChevron: true,
                        }
                      : null;

  return {
    plan,
    dish,
    isPast,
    isPastEmpty,
    isPrepared,
    isVoting,
    isReadOnly,
    isHostingOpen,
    isHostingChosen,
    canAddOrReplace,
    alreadyInMeal,
    isEditableNonCooking,
    isEditableEmpty,
    hasReviewPlanBadge,
    hostingTitle,
    daySummary,
    cue,
  };
}
