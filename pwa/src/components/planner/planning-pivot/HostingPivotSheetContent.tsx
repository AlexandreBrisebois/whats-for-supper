'use client';

import React from 'react';
import { CalendarDays, Plus, Trash2, Users, UtensilsCrossed } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { SheetMealContext } from '@/components/ui/PivotSheetShell';
import { t, tWithVars } from '@/locales';
import { PivotActionRow } from './PivotActionRow';

export interface HostingPivotOptions {
  title: string;
  status: 'open' | 'chosen';
  headlineDishName?: string | null;
  dishCount?: number;
  onManage: () => void;
  onAddDish?: () => void;
  onChangeDish?: () => void;
  onFindNewDate?: () => void;
  onCancelHosting: () => void;
}

interface HostingPivotSheetContentProps {
  hosting: HostingPivotOptions;
}

export const HostingPivotSheetContent: React.FC<HostingPivotSheetContentProps> = ({ hosting }) => {
  const { locale } = useLocale();
  const extraHostingDishes = Math.max(0, (hosting.dishCount ?? 1) - 1);
  const hostingDishSummary =
    hosting.status === 'chosen' && hosting.headlineDishName
      ? extraHostingDishes > 0
        ? tWithVars(
            extraHostingDishes === 1 ? 'planner.mealWithOneDish' : 'planner.mealWithOtherDishes',
            extraHostingDishes === 1 ? '{{name}} + 1 dish' : '{{name}} + {{count}} dishes',
            { name: hosting.headlineDishName, count: extraHostingDishes },
            locale
          )
        : hosting.headlineDishName
      : null;
  const hostingSubtitle = hostingDishSummary
    ? `${t('hostingHost.wereHosting', "We're hosting", locale)} · ${hostingDishSummary}`
    : t('hostingHost.wereHosting', "We're hosting", locale);

  return (
    <>
      <SheetMealContext
        testId="pivot-meal-context"
        title={hosting.title}
        subtitle={hostingSubtitle}
      />

      <div className="grid grid-cols-1 gap-2">
        {hosting.status === 'chosen' && hosting.onAddDish && (
          <PivotActionRow
            testId="pivot-add-dish"
            onClick={hosting.onAddDish}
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

        <PivotActionRow
          testId="pivot-hosting-manage"
          onClick={hosting.onManage}
          tone="sunlight"
          icon={<Users size={20} aria-hidden="true" />}
          title={t('hostingHost.pivotManageTitle', 'Manage guests & votes', locale)}
          subtitle={t(
            'hostingHost.pivotManageSubtitle',
            'Share links, view votes, or choose the menu',
            locale
          )}
        />

        {hosting.status === 'chosen' && hosting.onChangeDish && (
          <PivotActionRow
            testId="pivot-hosting-change-dish"
            onClick={hosting.onChangeDish}
            tone="garden"
            icon={<UtensilsCrossed size={20} aria-hidden="true" />}
            title={t('hostingHost.pivotChangeDishTitle', 'Change main dish', locale)}
            subtitle={t(
              'hostingHost.pivotChangeDishSubtitle',
              'Pick a different main dish',
              locale
            )}
          />
        )}

        {hosting.onFindNewDate && (
          <PivotActionRow
            testId="pivot-hosting-find-date"
            onClick={hosting.onFindNewDate}
            tone="garden"
            icon={<CalendarDays size={20} aria-hidden="true" />}
            title={t('hostingHost.findNewDate', 'Find a new date', locale)}
            subtitle={t('hostingHost.findNewDateSubtitle', 'Pick any upcoming day', locale)}
          />
        )}

        <PivotActionRow
          testId="pivot-hosting-cancel"
          onClick={hosting.onCancelHosting}
          tone="hearth-danger"
          icon={<Trash2 size={20} aria-hidden="true" />}
          title={t('hostingHost.pivotCancelTitle', 'Cancel hosting', locale)}
          subtitle={t(
            'hostingHost.pivotCancelSubtitle',
            'Return this day to your household plan',
            locale
          )}
        />
      </div>
    </>
  );
};
