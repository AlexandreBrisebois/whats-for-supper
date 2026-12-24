'use client';

import { ShoppingBag, Sparkles, Utensils, UtensilsCrossed, Search, Star } from 'lucide-react';
import { NonCookingIcon } from '../planner/NonCookingIcon';
import { HostingOpenPivotCard } from './HostingOpenPivotCard';
import { NonCookingVignette } from './NonCookingVignette';
import { nonCookingLabel } from '@/lib/planner/nonCooking';
import type { SupperPlan } from '@/lib/planner/supperPlan';
import { TonightCardBase } from './TonightMenuCard';
import { TonightRecipeImage } from './TonightRecipeImage';
import { t } from '@/locales';
import { useLocale } from '@/components/common/LocaleProvider';

interface TonightPivotCardProps {
  actionPending?: boolean;
  gotoDescription: string | null;
  gotoRecipeId: string | null;
  gotoImageUrl?: string | null;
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
  const { locale } = useLocale();
  if (plan?.kind === 'hosting' && plan.status === 'open') {
    return (
      <HostingOpenPivotCard
        plan={{ ...plan, status: 'open' }}
        actionPending={actionPending}
        onChangePlan={onChangePlan}
      />
    );
  }

  const isMystery = plan?.kind === 'mystery';
  const planLabel = isMystery ? nonCookingLabel(plan, locale) : null;

  const hasGoto = gotoRecipeId != null;
  const showGotoHelper = hasCheckedActive && !hasGoto && !isMystery;
  const gotoReady = hasGoto && gotoStatus === 'ready';
  const gotoPending = hasGoto && gotoStatus === 'pending';
  const isFetching = hasGoto && gotoStatus === null;
  const mysteryWithoutProposal = isMystery && !gotoReady;
  const mysteryProposal = isMystery && gotoReady;

  const imageUrl = gotoReady ? gotoImageUrl || `/api/recipes/${gotoRecipeId}/hero` : null;

  return (
    <div
      className="relative w-full min-w-0 [overflow-wrap:anywhere]"
      data-testid="tonight-pivot-card"
      aria-busy={actionPending}
    >
      <TonightCardBase className="flex flex-col p-6 md:grid md:grid-cols-[minmax(0,360px)_minmax(0,1fr)] md:items-center md:gap-8 md:p-7 lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)]">
        <div className="flex min-w-0 flex-col">
          <div className="flex flex-wrap justify-between items-center gap-2 mb-4 px-1">
            <h2
              data-testid="pivot-card-header"
              className="font-heading text-base font-medium text-ink-muted"
            >
              {mysteryProposal
                ? planLabel
                : isMystery
                  ? t('home.tonight', 'Tonight', locale)
                  : t('home.nothingPlannedTonight', 'Nothing planned for tonight', locale)}
            </h2>
            {mysteryWithoutProposal && (
              <span
                data-testid="mystery-status-pill"
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sunlight-line bg-ochre-50 px-3 py-1 text-xs font-bold text-sunlight-ink"
              >
                <Sparkles size={14} strokeWidth={2.2} aria-hidden="true" className="shrink-0" />
                {t('home.decidingTonight', 'Deciding tonight', locale)}
              </span>
            )}
          </div>

          <div data-testid="pivot-card-image-area" className="mb-5 md:mb-0">
            {showGotoHelper ? (
              <div
                data-testid="empty-pivot-illustration"
                className="flex aspect-[5/4] w-full shrink-0 items-center justify-center rounded-[2rem] bg-cream text-garden-ink md:max-h-[300px]"
                aria-hidden="true"
              >
                <Utensils size={104} strokeWidth={1.25} />
              </div>
            ) : mysteryWithoutProposal ? (
              <NonCookingVignette
                kind="mystery"
                testId="mystery-plan-illustration"
                className="mb-0"
              />
            ) : (
              <TonightRecipeImage
                key={`${gotoRecipeId}:${imageUrl}`}
                imageUrl={imageUrl}
                alt={gotoDescription ?? t('cook.untitledRecipe', 'Untitled recipe', locale)}
                className="aspect-[5/4] md:max-h-[300px]"
                fallback={
                  isMystery ? (
                    <NonCookingIcon kind="mystery" size={28} className="text-garden-ink" />
                  ) : (
                    <Utensils size={28} />
                  )
                }
              />
            )}
          </div>
        </div>

        <div className="flex min-w-0 flex-col">
          <div className="flex flex-col gap-2 px-1 mb-5">
            {mysteryWithoutProposal && (
              <h3
                data-testid="today-non-cooking-label"
                className="font-heading text-3xl font-black leading-snug text-ink-body"
              >
                {planLabel}
              </h3>
            )}
            {mysteryWithoutProposal && !hasGoto && (
              <p
                data-testid="mystery-availability"
                className="text-base leading-relaxed text-ink-muted"
              >
                {hasCheckedActive
                  ? t('home.noGotoSuggestion', 'No GOTO suggestion available right now.', locale)
                  : t('home.checkingGoto', 'Checking your GOTO…', locale)}
              </p>
            )}
            {gotoReady ? (
              <div>
                <p className="text-sm font-medium leading-normal text-ink-muted">
                  {t('home.familyGoto', "Your family's GOTO", locale)}
                </p>
                <h3 className="font-heading text-[2rem] font-black text-ink-body leading-tight tracking-tight">
                  {gotoDescription}
                </h3>
              </div>
            ) : gotoPending ? (
              <p className="text-ink-muted text-sm font-medium italic">
                {t('home.preparingGoto', 'Your GOTO is being prepared…', locale)}
              </p>
            ) : isFetching ? (
              <p className="text-ink-muted text-sm font-medium italic">
                {t('home.checkingGoto', 'Checking your GOTO…', locale)}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2 mt-auto">
            {gotoReady && (
              <button
                type="button"
                disabled={actionPending}
                onClick={onConfirmGoto}
                data-testid="confirm-goto-btn"
                className="flex items-center justify-center gap-2 min-h-14 px-4 py-3 rounded-[1.5rem] bg-hearth-fill text-cream-100 hover:bg-hearth-fill-hover active:bg-hearth-fill-active transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body text-base font-semibold leading-normal"
              >
                <UtensilsCrossed size={18} aria-hidden="true" className="shrink-0" />
                {t('home.makeThisTonight', 'Make this tonight', locale)}
              </button>
            )}
            <div className={gotoReady ? 'flex flex-wrap gap-2' : 'flex flex-col gap-2'}>
              <button
                type="button"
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
                  {isMystery
                    ? t('home.quickFind', 'Suggestions', locale)
                    : t('home.search', 'Search', locale)}
                </span>
              </button>
              <button
                type="button"
                disabled={actionPending}
                aria-busy={actionPending || undefined}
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
                  {actionPending
                    ? t('planner.savingPlan', 'Saving…', locale)
                    : t('home.orderingIn', 'Take Out', locale)}
                </span>
              </button>
            </div>
            {showGotoHelper && (
              <div data-testid="goto-setup-helper" className="mt-2 space-y-1">
                <p className="text-base font-normal leading-relaxed text-ink-muted">
                  {t(
                    'home.gotoHelper',
                    'Tap the {{star}} on favourite recipes so we can suggest one here.',
                    locale
                  )
                    .split('{{star}}')
                    .map((part, index) => (
                      <span key={index}>
                        {index > 0 && (
                          <Star
                            className="inline-block align-text-bottom"
                            size={18}
                            role="img"
                            aria-label={t('home.star', 'star', locale)}
                          />
                        )}
                        {part}
                      </span>
                    ))}
                </p>
              </div>
            )}
          </div>
        </div>
      </TonightCardBase>
    </div>
  );
}
