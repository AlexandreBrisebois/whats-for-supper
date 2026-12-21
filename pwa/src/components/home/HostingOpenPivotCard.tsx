'use client';

import Link from 'next/link';
import { ArrowRightLeft, Users } from 'lucide-react';
import { displayHostingTitle } from '@/lib/api/hosting';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { TonightCardBase } from './TonightMenuCard';
import { t, tWithVars } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

type OpenHostingPlan = Extract<SupperPlan, { kind: 'hosting' }> & { status: 'open' };

interface HostingOpenPivotCardProps {
  plan: OpenHostingPlan;
  actionPending?: boolean;
  onChangePlan?: () => void;
}

export function HostingOpenPivotCard({
  plan,
  actionPending = false,
  onChangePlan,
}: HostingOpenPivotCardProps) {
  const { locale } = useLocale();
  const overviewHref = `/planner?hostingOccasion=${encodeURIComponent(plan.occasionId)}&hostingSheet=overview`;
  const needsDishes = !plan.canShare;

  return (
    <div
      className="relative w-full min-w-0 [overflow-wrap:anywhere]"
      data-testid="tonight-pivot-card"
      aria-busy={actionPending}
    >
      <TonightCardBase className="flex flex-col p-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2 px-1">
          <h2
            data-testid="pivot-card-header"
            className="font-heading text-base font-medium text-ink-muted"
          >
            {t('home.tonight', 'Tonight', locale)}
          </h2>
        </div>

        <div
          data-testid="pivot-card-image-area"
          className="mb-6 flex aspect-[5/4] w-full shrink-0 items-center justify-center rounded-[2rem] bg-cream"
          aria-hidden="true"
        >
          <div className="flex h-24 w-24 items-center justify-center rounded-3xl bg-ochre-100 text-sunlight-ink">
            <Users size={48} strokeWidth={1.6} />
          </div>
        </div>

        <div className="mb-5 flex flex-col gap-1.5 px-1">
          <h3 className="font-heading text-3xl font-black leading-tight text-ink-body">
            {displayHostingTitle(plan.title)}
          </h3>
          <p
            className={
              needsDishes
                ? 'text-sm font-semibold text-hearth-ink'
                : 'text-sm font-semibold text-sunlight-ink'
            }
          >
            {needsDishes
              ? t('hostingHost.cardNeedsDishes', 'Needs 2+ menu ideas', locale)
              : tWithVars(
                  'hostingHost.tonightVotingOpen',
                  'Voting open · {{voted}}/{{voters}} voted',
                  {
                    voted: plan.votedCount,
                    voters: plan.voterCount,
                  },
                  locale
                )}
          </p>
        </div>

        <div className="mt-auto flex flex-col gap-2">
          <Link
            href={overviewHref}
            data-testid="pick-tonight-menu-btn"
            className="flex min-h-14 items-center justify-center gap-2 rounded-[1.5rem] bg-hearth-fill px-4 py-3 text-base font-semibold leading-normal text-cream-100 transition-colors hover:bg-hearth-fill-hover active:bg-hearth-fill-active focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <Users size={18} aria-hidden="true" className="shrink-0" />
            <span>
              {needsDishes
                ? t('hostingHost.finishSettingUpMenu', 'Finish setting up menu', locale)
                : t('hostingHost.pickTonightMenu', "Pick tonight's menu", locale)}
            </span>
          </Link>
          {onChangePlan && (
            <button
              type="button"
              onClick={onChangePlan}
              data-testid="skip-tonight-btn"
              className="flex min-h-14 items-center justify-center gap-1.5 rounded-[1.5rem] border border-hearth-line bg-white px-4 py-3 text-base font-semibold leading-normal text-hearth-ink transition-colors hover:bg-terracotta-50 active:bg-terracotta-100 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
            >
              <ArrowRightLeft size={16} aria-hidden="true" className="shrink-0" />
              <span>{t('home.changePlan', 'Change plan', locale)}</span>
            </button>
          )}
        </div>
      </TonightCardBase>
    </div>
  );
}
