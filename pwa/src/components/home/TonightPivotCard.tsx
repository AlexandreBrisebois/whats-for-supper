'use client';

import Link from 'next/link';
import {
  ArrowRightLeft,
  ShoppingBag,
  Sparkles,
  Users,
  Utensils,
  UtensilsCrossed,
  Search,
  Star,
} from 'lucide-react';
import { NonCookingIcon } from '../planner/NonCookingIcon';
import { NonCookingVignette } from './NonCookingVignette';
import { displayHostingTitle } from '@/lib/api/hosting';
import { nonCookingLabel } from '@/lib/planner/nonCooking';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { TonightCardBase } from './TonightMenuCard';
import { TonightRecipeImage } from './TonightRecipeImage';
import { t, tWithVars } from '@/locales';

interface TonightPivotCardProps {
  actionPending?: boolean;
  gotoDescription: string | null;
  gotoRecipeId: string | null;
  gotoImageUrl?: string | null;
  /** "ready" once synthesis is complete; "pending" while in progress; null/undefined = no GOTO set */
  gotoStatus?: string | null;
  hasCheckedActive?: boolean;
  onConfirmGoto: () => void;
  onDiscover: () => void;
  onOrderIn: () => void;
  onChangePlan?: () => void;
  plan?: SupperPlan | null;
}

export function TonightPivotCard({
  actionPending = false,
  gotoDescription,
  gotoRecipeId,
  gotoImageUrl,
  gotoStatus,
  hasCheckedActive = false,
  onConfirmGoto,
  onDiscover,
  onOrderIn,
  onChangePlan,
  plan,
}: TonightPivotCardProps) {
  if (plan?.kind === 'hosting' && plan.status === 'open') {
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
              {t('home.tonight', 'Tonight')}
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
                ? t('hostingHost.cardNeedsDishes', 'Needs 2+ menu ideas')
                : tWithVars(
                    'hostingHost.tonightVotingOpen',
                    'Voting open · {{voted}}/{{voters}} voted',
                    {
                      voted: plan.votedCount,
                      voters: plan.voterCount,
                    }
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
                  ? t('hostingHost.finishSettingUpMenu', 'Finish setting up menu')
                  : t('hostingHost.pickTonightMenu', "Pick tonight's menu")}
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
                <span>{t('home.changePlan', 'Change plan')}</span>
              </button>
            )}
          </div>
        </TonightCardBase>
      </div>
    );
  }

  const isMystery = plan?.kind === 'mystery';
  const hasPlanDetails = plan?.kind === 'mystery' || plan?.kind === 'notCooking';
  const planLabel = hasPlanDetails ? nonCookingLabel(plan) : null;
  const iconKind =
    plan?.kind === 'notCooking' ? plan.notCooking.kind : isMystery ? ('mystery' as const) : null;

  // A GOTO is only actionable when it exists AND is ready.
  // Saved Mystery context does not change the existing GOTO eligibility rules.
  const hasGoto = gotoRecipeId != null;
  const showGotoHelper = hasCheckedActive && !hasGoto && !hasPlanDetails;
  const showGoto = !hasPlanDetails || isMystery;
  const gotoReady = showGoto && hasGoto && gotoStatus === 'ready';
  const gotoPending = showGoto && hasGoto && gotoStatus === 'pending';
  const isFetching = showGoto && hasGoto && gotoStatus === null;
  const mysteryWithoutProposal = isMystery && !gotoReady;
  const mysteryProposal = isMystery && gotoReady;

  // If we have an explicit image URL, use it.
  // Otherwise, if the recipe is ready, use the standard hero endpoint.
  const imageUrl =
    (!hasPlanDetails || mysteryProposal) && gotoReady
      ? gotoImageUrl || `/api/recipes/${gotoRecipeId}/hero`
      : null;

  return (
    <div
      className="relative w-full min-w-0 [overflow-wrap:anywhere]"
      data-testid="tonight-pivot-card"
      aria-busy={actionPending}
    >
      <TonightCardBase className="flex flex-col p-6">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-center gap-2 mb-5 px-1">
          <h2
            data-testid="pivot-card-header"
            className="font-heading text-base font-medium text-ink-muted"
          >
            {mysteryProposal
              ? planLabel
              : hasPlanDetails
                ? t('home.tonight', 'Tonight')
                : t('home.nothingPlannedTonight', 'Nothing planned for tonight')}
          </h2>
          {mysteryWithoutProposal && (
            <span
              data-testid="mystery-status-pill"
              className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sunlight-line bg-ochre-50 px-3 py-1 text-xs font-bold text-sunlight-ink"
            >
              <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
              {t('home.decidingTonight', 'Deciding tonight')}
            </span>
          )}
        </div>

        <div data-testid="pivot-card-image-area">
          {showGotoHelper ? (
            <div
              data-testid="empty-pivot-illustration"
              className="flex aspect-[5/4] w-full shrink-0 items-center justify-center rounded-[2rem] bg-cream text-garden-ink"
              aria-hidden="true"
            >
              <Utensils size={104} strokeWidth={1.25} />
            </div>
          ) : mysteryWithoutProposal ? (
            <NonCookingVignette
              kind="mystery"
              testId="mystery-plan-illustration"
              className="mb-6"
            />
          ) : (
            <TonightRecipeImage
              key={`${gotoRecipeId}:${imageUrl}`}
              imageUrl={imageUrl}
              alt={gotoDescription ?? t('cook.untitledRecipe', 'Untitled recipe')}
              className="aspect-[5/4]"
              fallback={
                hasPlanDetails ? (
                  <NonCookingIcon kind={iconKind} size={28} className="text-garden-ink" />
                ) : (
                  <Utensils size={28} />
                )
              }
            />
          )}
        </div>

        {/* Body */}
        <div className="flex flex-col gap-2 px-1 mb-5">
          {mysteryProposal ? null : isMystery ? (
            <h3
              data-testid="today-non-cooking-label"
              className="font-heading text-3xl font-black leading-snug text-ink-body"
            >
              {planLabel}
            </h3>
          ) : hasPlanDetails ? (
            <details>
              <summary
                data-testid="today-non-cooking-label"
                className="cursor-pointer font-heading text-3xl font-black text-ink-body"
              >
                {planLabel}
              </summary>
              <p className="mt-3 whitespace-pre-wrap break-words text-ink-body">{planLabel}</p>
            </details>
          ) : null}
          {mysteryWithoutProposal && !hasGoto && (
            <p
              data-testid="mystery-availability"
              className="text-base leading-relaxed text-ink-muted"
            >
              {hasCheckedActive
                ? t('home.noGotoSuggestion', 'No GOTO suggestion available right now.')
                : t('home.checkingGoto', 'Checking your GOTO…')}
            </p>
          )}
          {gotoReady ? (
            <div>
              <p className="text-sm font-medium leading-normal text-ink-muted">
                {t('home.familyGoto', "Your family's GOTO")}
              </p>
              <h3 className="font-heading text-[2rem] font-black text-ink-body leading-tight tracking-tight">
                {gotoDescription}
              </h3>
            </div>
          ) : gotoPending ? (
            <p className="text-ink-muted text-sm font-medium italic">
              {t('home.preparingGoto', 'Your GOTO is being prepared…')}
            </p>
          ) : isFetching ? (
            <p className="text-ink-muted text-sm font-medium italic">
              {t('home.checkingGoto', 'Checking your GOTO…')}
            </p>
          ) : null}
        </div>

        {/* Footer actions — layout depends on whether a ready GOTO exists */}
        <div className="flex flex-col gap-2 mt-auto">
          {gotoReady && (
            <button
              disabled={actionPending}
              onClick={onConfirmGoto}
              data-testid="confirm-goto-btn"
              className="flex items-center justify-center gap-2 min-h-14 px-4 py-3 rounded-[1.5rem] bg-hearth-fill text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal"
            >
              <UtensilsCrossed size={18} aria-hidden="true" className="shrink-0" />
              {t('home.makeThisTonight', 'Make this tonight')}
            </button>
          )}
          <div className={gotoReady ? 'flex flex-wrap gap-2' : 'flex flex-col gap-2'}>
            <button
              disabled={actionPending}
              onClick={onDiscover}
              data-testid="discover-btn"
              className={
                gotoReady
                  ? 'flex min-w-[min(100%,8em)] flex-[1.4_1_8em] items-center justify-center gap-1 min-h-14 px-1.5 py-3 rounded-[1.5rem] border border-hearth-line text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal'
                  : 'flex items-center justify-center gap-2 min-h-14 px-4 py-3 rounded-[1.5rem] bg-hearth-fill text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal'
              }
            >
              <Search size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {hasPlanDetails ? t('home.quickFind', 'Suggestions') : t('home.search', 'Search')}
              </span>
            </button>
            <button
              disabled={actionPending}
              onClick={onOrderIn}
              data-testid="order-in-btn"
              className={
                gotoReady
                  ? 'flex min-w-[min(100%,8.25em)] flex-[1_1_8.25em] items-center justify-center gap-1 min-h-14 px-1.5 py-3 rounded-[1.5rem] border border-hearth-line text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal'
                  : 'flex items-center justify-center gap-1 min-h-14 px-1.5 py-3 rounded-[1.5rem] border border-hearth-line text-hearth-ink hover:bg-terracotta-50 active:bg-terracotta-100 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal'
              }
            >
              <ShoppingBag size={16} aria-hidden="true" className="shrink-0" />
              <span className="min-w-0 [overflow-wrap:normal]">
                {t('home.orderingIn', 'Take Out')}
              </span>
            </button>
          </div>
          {showGotoHelper && (
            <div data-testid="goto-setup-helper" className="mt-2 space-y-1">
              <p className="text-base font-normal leading-relaxed text-ink-muted">
                {t(
                  'home.gotoHelper',
                  'Tap the {{star}} on favourite recipes so we can suggest one here.'
                )
                  .split('{{star}}')
                  .map((part, index) => (
                    <span key={index}>
                      {index > 0 && (
                        <Star
                          className="inline-block align-text-bottom"
                          size={18}
                          role="img"
                          aria-label={t('home.star', 'star')}
                        />
                      )}
                      {part}
                    </span>
                  ))}
              </p>
            </div>
          )}
        </div>
      </TonightCardBase>
    </div>
  );
}
