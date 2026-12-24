'use client';

import React from 'react';
import { Sparkles, Search, Trash2, RefreshCw, CalendarCheck, Plus, Users } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { PivotSheetShell, SheetMealContext } from '@/components/ui/PivotSheetShell';
import { t, tWithVars, type Locale } from '@/locales';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import {
  HostingPivotSheetContent,
  type HostingPivotOptions,
} from './planning-pivot/HostingPivotSheetContent';
import { PivotActionRow } from './planning-pivot/PivotActionRow';

interface PlanningPivotSheetProps {
  isOpen: boolean;
  onClose: () => void;
  dayIndex: number;
  date?: string;
  recipeName?: string | null;
  dishCount?: number;
  onQuickFind: () => void;
  onSearchLibrary: () => void;
  onAddDish?: () => void;
  onRemoveRecipe?: () => void;
  onPlanLater?: () => void;
  hasRecipe: boolean;
  onNoCooking?: () => void;
  onHosting?: () => void;
  isNonCooking?: boolean;
  hosting?: HostingPivotOptions | null;
}

function formatPivotWeekday(date: string | undefined, dayIndex: number, locale: Locale): string {
  const intlLocale = locale === 'fr' ? 'fr-CA' : 'en-CA';
  const target = date ? new Date(`${date}T12:00:00Z`) : new Date(Date.UTC(2026, 0, 5 + dayIndex));
  return new Intl.DateTimeFormat(intlLocale, { weekday: 'long', timeZone: 'UTC' }).format(target);
}

export const PlanningPivotSheet: React.FC<PlanningPivotSheetProps> = ({
  isOpen,
  onClose,
  dayIndex,
  date,
  recipeName,
  dishCount,
  onQuickFind,
  onSearchLibrary,
  onAddDish,
  onRemoveRecipe,
  onPlanLater,
  hasRecipe,
  onNoCooking,
  onHosting,
  isNonCooking = false,
  hosting = null,
}) => {
  const { locale } = useLocale();
  if (!isOpen) return null;

  const isMultiDish = hasRecipe && !isNonCooking && (dishCount ?? 1) > 1;
  const weekdayLabel = formatPivotWeekday(date, dayIndex, locale);
  const removeTitle = isNonCooking
    ? t('planner.clearDay', 'Remove supper plan', locale)
    : isMultiDish
      ? tWithVars(
          'planner.clearMeal',
          "Clear {{day}}'s meal ({{count}} dishes)",
          {
            day: weekdayLabel,
            count: dishCount!,
          },
          locale
        )
      : t('planner.removeRecipeAction', 'Remove recipe', locale);

  const removeAction = hasRecipe && (
    <PivotActionRow
      testId="pivot-remove-recipe"
      onClick={onRemoveRecipe}
      tone="neutral"
      icon={<Trash2 size={20} aria-hidden="true" />}
      title={removeTitle}
      subtitle={
        isNonCooking || isMultiDish
          ? t('planner.leaveDayUnplanned', 'Leave this day unplanned', locale)
          : t('planner.clearSlotFallback', 'Clear this slot', locale)
      }
      showChevron={false}
    />
  );

  const showRecipeContext = hasRecipe && !isNonCooking && !!recipeName;
  const extraDishCount = Math.max(0, (dishCount ?? 1) - 1);
  const contextTitle =
    showRecipeContext && isMultiDish
      ? tWithVars(
          extraDishCount === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
          extraDishCount === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
          { name: recipeName, count: extraDishCount },
          locale
        )
      : recipeName;
  const contextSubtitle = isMultiDish
    ? t('planner.chooseMealPathSubtitle', 'Choose how to replace or clear this meal', locale)
    : t('planner.choosePathSubtitle', 'Choose how to replace or remove this recipe', locale);

  return (
    <PivotSheetShell
      eyebrow={
        hosting
          ? t('hostingHost.optionsEyebrow', 'Hosting options', locale)
          : t('planner.choosePathLabel', 'Planner options', locale)
      }
      subtitle={
        date ? <time dateTime={date}>{formatSupperPlanDate(date, locale)}</time> : undefined
      }
      onClose={onClose}
      panelTestId="pivot-sheet"
      backdropTestId="pivot-sheet-backdrop"
      zIndexClass="z-[70]"
    >
      {hosting ? (
        <HostingPivotSheetContent hosting={hosting} />
      ) : (
        <>
          {showRecipeContext ? (
            <SheetMealContext
              testId="pivot-meal-context"
              eyebrow={
                isMultiDish
                  ? t('planner.changeSupperPlans', 'Change supper plans', locale)
                  : undefined
              }
              title={contextTitle}
              subtitle={contextSubtitle}
            />
          ) : (
            <div>
              <h3 className="font-heading text-xl font-extrabold leading-tight tracking-tight text-ink-body">
                {isNonCooking || isMultiDish
                  ? t('planner.changeSupperPlans', 'Change supper plans', locale)
                  : hasRecipe
                    ? t('planner.choosePathTitle', 'Change this recipe', locale)
                    : t('planner.planSupper', 'Plan supper', locale)}
              </h3>
              <p className="mt-1 text-xs font-medium text-ink-muted">
                {!hasRecipe || isNonCooking
                  ? t('planner.supperOptionsSubtitle', 'Choose what works for this day', locale)
                  : contextSubtitle}
              </p>
              <hr className="my-3.5 border-0 border-t border-chrome-line" />
            </div>
          )}

          <div className="grid grid-cols-1 gap-2">
            {hasRecipe && !isNonCooking && onAddDish && (
              <PivotActionRow
                testId="pivot-add-dish"
                onClick={onAddDish}
                tone="hearth-bordered"
                icon={<Plus size={20} aria-hidden="true" />}
                title={t('planner.addDish', 'Add a dish', locale)}
                subtitle={t(
                  'planner.addDishSubtitle',
                  'Add a side, salad, dessert, or another dish',
                  locale
                )}
              />
            )}
            {hasRecipe && onPlanLater && (
              <PivotActionRow
                testId="pivot-plan-later"
                onClick={onPlanLater}
                tone="garden"
                icon={<RefreshCw size={20} aria-hidden="true" />}
                title={t('home.saveForNextWeek', 'Save for Next Week', locale)}
                subtitle={t('home.moveFirstSlot', 'Moves to the first open slot', locale)}
              />
            )}

            <PivotActionRow
              testId="pivot-quick-find"
              onClick={onQuickFind}
              tone="sunlight"
              icon={<Sparkles size={20} aria-hidden="true" />}
              title={t('planner.quickFindAction', 'Suggestions', locale)}
              subtitle={t(
                'planner.quickFindDescription',
                'Browse up to 5 recipe suggestions',
                locale
              )}
            />

            <PivotActionRow
              testId="pivot-search-library"
              onClick={onSearchLibrary}
              tone="hearth"
              icon={<Search size={20} aria-hidden="true" />}
              title={t('planner.searchLibraryAction', 'Search library', locale)}
              subtitle={t('planner.browseCollectionSubtitle', 'Browse your collection', locale)}
            />

            {onHosting && (
              <PivotActionRow
                testId="pivot-hosting"
                onClick={onHosting}
                tone="sunlight"
                icon={<Users size={20} aria-hidden="true" />}
                title={t('hostingHost.wereHosting', "We're hosting", locale)}
                subtitle={t('hostingHost.pivotSubtitle', 'Invite guests to vote on a menu', locale)}
              />
            )}

            {!isNonCooking && removeAction}
            {onNoCooking && (
              <PivotActionRow
                testId="pivot-no-cooking"
                onClick={onNoCooking}
                tone="garden"
                icon={<CalendarCheck size={20} aria-hidden="true" />}
                title={
                  isNonCooking
                    ? t('planner.editSupperPlan', 'Edit supper plan', locale)
                    : t('planner.noCooking', 'Other plans', locale)
                }
                subtitle={t(
                  'planner.otherPlansSubtitle',
                  'Take out, eat out, or add your own',
                  locale
                )}
              />
            )}
            {isNonCooking && removeAction}
          </div>
        </>
      )}
    </PivotSheetShell>
  );
};
