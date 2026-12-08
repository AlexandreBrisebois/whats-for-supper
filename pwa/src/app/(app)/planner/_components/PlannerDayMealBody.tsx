'use client';

import { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRightLeft, Plus, Users } from 'lucide-react';
import { NonCookingIcon } from '@/components/planner/NonCookingIcon';
import { PlannerDragHandle } from '@/components/planner/PlannerDragHandle';
import { PreparationStatus } from '@/components/planner/PreparationStatus';
import type { ScheduleRecipeDto } from '@/lib/api/generated/models';
import { displayHostingTitle } from '@/lib/api/hosting';
import { getImageUrl } from '@/lib/imageUtils';
import { nonCookingLabel, nonCookingNote } from '@/lib/planner/nonCooking';
import {
  headlineDish,
  planToLegacyNonCooking,
  resolveDayPlan,
  type HostingPlan,
  type MysteryPlan,
  type NotCookingPlan,
  type SupperPlan,
} from '@/lib/planner/supperPlan';
import { cn } from '@/lib/utils';
import { t, tWithVars } from '@/locales';
import type { UILocalScheduleDay } from '@/store/weekStore';

interface PlannerDayMealBodyProps {
  day: UILocalScheduleDay;
  isWide: boolean;
  isPast: boolean;
  isDragSource: boolean;
  onPivot: () => void;
  onOpenHostingOverview?: (occasionId: string) => void;
  onViewRecipe: (recipeId: string) => void;
  startRecipeDrag: (event: PointerEvent) => void;
  moveBySlot: (direction: -1 | 1) => void;
}

function CollapsedPreparationBadge({
  day,
  plan,
  isPast,
}: {
  day: UILocalScheduleDay;
  plan: SupperPlan;
  isPast: boolean;
}) {
  if (isPast) return null;
  if (day.preparation) {
    return (
      <div className="mt-0.5">
        <PreparationStatus preparation={day.preparation} supperDate={day.date} variant="compact" />
      </div>
    );
  }
  const dishes =
    plan.kind === 'meal'
      ? plan.dishes
      : plan.kind === 'hosting' && plan.status === 'chosen'
        ? (plan.dishes ?? [])
        : [];
  const preparedCount = dishes.filter((dish) => Boolean(dish.preparation)).length;
  if (preparedCount > 0 && preparedCount < dishes.length) {
    return (
      <span
        data-testid="partial-preparation-status"
        className="mt-0.5 inline-flex w-fit items-center whitespace-nowrap rounded-full border border-garden-line bg-sage-50 px-2 py-0.5 text-xs font-semibold text-garden-ink"
      >
        {tWithVars('planner.dishesPreparedProgress', '{{prepared}} of {{total}} dishes prepared', {
          prepared: preparedCount,
          total: dishes.length,
        })}
      </span>
    );
  }
  const headlinePrep = headlineDish(plan)?.preparation;
  if (headlinePrep) {
    return (
      <div className="mt-0.5">
        <PreparationStatus preparation={headlinePrep} supperDate={day.date} variant="compact" />
      </div>
    );
  }
  return null;
}

function HostingOpenMealBody({
  plan,
  isPast,
  onPivot,
  onOpenHostingOverview,
}: {
  plan: HostingPlan;
  isPast: boolean;
  onPivot: () => void;
  onOpenHostingOverview?: (occasionId: string) => void;
}) {
  if (isPast) {
    return (
      <div
        data-testid="hosting-past-open-card"
        className="flex items-center gap-3 w-full text-left"
      >
        <div className="h-10 w-10 rounded-xl bg-charcoal-100 text-ink-muted flex items-center justify-center shrink-0">
          <Users size={18} aria-hidden="true" />
        </div>
        <div className="min-w-0 flex flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-bold text-ink-muted">
            {displayHostingTitle(plan.title)}
          </span>
          <span className="text-xs font-medium text-ink-muted">
            {t('hostingHost.cardNoMenuSet', 'no menu set')}
          </span>
        </div>
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        if (onOpenHostingOverview) {
          onOpenHostingOverview(plan.occasionId);
        } else {
          onPivot();
        }
      }}
      data-testid="hosting-open-card-button"
      className="flex min-h-12 items-center gap-3 w-full text-left rounded-2xl px-1 py-0.5 transition-opacity hover:opacity-85 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
    >
      <div className="h-10 w-10 rounded-xl bg-ochre-100 text-sunlight-ink flex items-center justify-center shrink-0">
        <Users size={18} aria-hidden="true" />
      </div>
      <div className="min-w-0 flex flex-col gap-1">
        <span className="line-clamp-2 font-bold text-ink-body text-sm leading-tight">
          {displayHostingTitle(plan.title)}
        </span>
        <span
          data-testid="hosting-open-pill"
          className={cn(
            'text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap inline-block w-fit border',
            !plan.canShare
              ? 'border-hearth-line bg-terracotta-50 text-hearth-ink'
              : 'border-sunlight-line bg-ochre-50 text-sunlight-ink'
          )}
        >
          {!plan.canShare
            ? t('hostingHost.cardNeedsDishes', 'Needs 2+ menu ideas')
            : tWithVars('hostingHost.cardVotedPill', '{{voted}}/{{voters}} voted', {
                voted: plan.votedCount,
                voters: plan.voterCount,
              })}
        </span>
      </div>
    </button>
  );
}

function NonCookingMealBody({
  plan,
  isPast,
  onPivot,
}: {
  plan: NotCookingPlan | MysteryPlan;
  isPast: boolean;
  onPivot: () => void;
}) {
  const note = plan.kind === 'mystery' ? null : nonCookingNote(plan);
  return (
    <button
      onClick={onPivot}
      data-testid="ordered-in-indicator"
      className={cn(
        'flex items-center gap-3 w-full text-left',
        isPast ? 'hover:bg-sage/10 transition-colors' : 'hover:opacity-80 transition-opacity'
      )}
    >
      <div className="h-10 w-10 rounded-xl bg-sage/10 text-garden-ink flex items-center justify-center flex-shrink-0">
        <NonCookingIcon kind={planToLegacyNonCooking(plan)?.kind} />
      </div>
      <div className="min-w-0 flex flex-col gap-0.5">
        <span
          data-testid="non-cooking-indicator"
          title={nonCookingLabel(plan)}
          className="line-clamp-2 text-sm font-bold text-ink-muted"
        >
          {nonCookingLabel(plan)}
        </span>
        {plan.kind === 'mystery' ? (
          <span className="text-xs font-medium text-ink-muted">
            {t('planner.mysteryNightHint', 'We’ll figure out supper that day.')}
          </span>
        ) : note ? (
          <span
            data-testid="non-cooking-note"
            title={note}
            className="line-clamp-2 break-words text-xs text-ink-muted font-medium"
          >
            {note}
          </span>
        ) : null}
      </div>
    </button>
  );
}

function VoteCountBadge({
  voteCount,
  isUnanimous,
}: {
  voteCount: number | null;
  isUnanimous: boolean | null | undefined;
}) {
  const hasVotes = voteCount != null && voteCount > 0;
  return (
    <span
      data-testid="vote-count"
      className={cn(
        'text-xs font-semibold px-2 py-0.5 rounded-full whitespace-nowrap inline-block w-fit mt-0.5',
        hasVotes
          ? isUnanimous
            ? 'bg-sage-50 text-garden-ink'
            : 'bg-ochre-50 text-sunlight-ink'
          : 'bg-charcoal-100 text-ink-muted'
      )}
    >
      {hasVotes
        ? tWithVars(
            voteCount === 1 ? 'planner.votedOne' : 'planner.votedOther',
            '{{count}} voted',
            { count: voteCount }
          )
        : t('planner.chosen', 'Chosen')}
    </span>
  );
}

function RecipeMealBody({
  day,
  plan,
  recipe,
  recipeId,
  isWide,
  isPast,
  isHostingChosen,
  hasPrepIndicator,
  onViewRecipe,
}: {
  day: UILocalScheduleDay;
  plan: SupperPlan;
  recipe: ScheduleRecipeDto;
  recipeId: string;
  isWide: boolean;
  isPast: boolean;
  isHostingChosen: boolean;
  hasPrepIndicator: boolean;
  onViewRecipe: (recipeId: string) => void;
}) {
  const [erroredImageSrc, setErroredImageSrc] = useState<string | null>(null);
  const showImage = Boolean(recipe.image) && erroredImageSrc !== recipe.image;

  return (
    <div className="flex items-stretch">
      {showImage && (
        <div
          className={cn(
            'relative rounded-xl overflow-hidden mr-2.5 bg-charcoal/5 flex-shrink-0 self-center',
            isWide ? 'h-10 w-10' : 'h-12 w-12'
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={getImageUrl(recipe.image)}
            alt={recipe.name || 'Recipe'}
            className="absolute inset-0 h-full w-full object-cover"
            onError={() => setErroredImageSrc(recipe.image ?? null)}
          />
        </div>
      )}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onViewRecipe(recipeId);
        }}
        className="flex min-h-12 flex-1 min-w-0 items-center text-left rounded-2xl px-1 py-0.5 active:bg-ochre/5 transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
        data-testid="edit-recipe-button"
      >
        <div className="flex w-full flex-col justify-center gap-0.5">
          <h4
            className={cn(
              'font-bold text-ink-body line-clamp-2',
              isWide ? 'text-sm leading-tight' : 'text-base leading-tight'
            )}
            data-testid="recipe-name"
          >
            {recipe.name}
          </h4>
          {isHostingChosen && plan.kind === 'hosting' ? (
            <>
              <CollapsedPreparationBadge day={day} plan={plan} isPast={isPast} />
              <span
                data-testid="hosting-chosen-subtitle"
                className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-ink-muted"
              >
                <Users size={12} aria-hidden="true" className="shrink-0" />
                <span className="truncate">{displayHostingTitle(plan.title)}</span>
              </span>
            </>
          ) : hasPrepIndicator ? (
            <CollapsedPreparationBadge day={day} plan={plan} isPast={isPast} />
          ) : (
            <VoteCountBadge
              voteCount={day._voteCount ?? recipe.voteCount ?? null}
              isUnanimous={day._unanimousVote}
            />
          )}
        </div>
      </button>
    </div>
  );
}

function EmptyMealBody({ isWide, onPivot }: { isWide: boolean; onPivot: () => void }) {
  return (
    <div className="flex items-stretch w-full">
      <button
        onClick={onPivot}
        data-testid="plan-meal-button"
        className="flex items-center flex-1 min-h-12 text-left group rounded-2xl px-1 py-0.5 active:bg-terracotta/10 transition-colors"
      >
        <div className="h-10 w-10 rounded-xl border border-dashed border-hearth-line flex items-center justify-center mr-3 group-hover:bg-terracotta/10 transition-colors">
          <Plus className="text-hearth-ink transition-colors" size={18} />
        </div>
        <div className="flex flex-col justify-center">
          <span
            className={cn(
              'font-bold text-hearth-ink transition-colors',
              isWide ? 'text-xs' : 'text-sm'
            )}
          >
            {t('planner.planSupper', 'Plan supper')}
          </span>
        </div>
      </button>
    </div>
  );
}

export function PlannerDayMealBody({
  day,
  isWide,
  isPast,
  isDragSource,
  onPivot,
  onOpenHostingOverview,
  onViewRecipe,
  startRecipeDrag,
  moveBySlot,
}: PlannerDayMealBodyProps) {
  const plan = day.plan ?? resolveDayPlan(day);
  const isHosting = plan.kind === 'hosting';
  const isHostingOpen = isHosting && plan.status === 'open';
  const isHostingChosen = isHosting && plan.status === 'chosen';
  const recipe =
    plan.kind === 'meal' || isHostingChosen ? (headlineDish(plan)?.recipe ?? null) : null;
  const recipeId = recipe?.id ?? null;
  const mealDishes =
    plan.kind === 'meal' ? plan.dishes : isHostingChosen ? (plan.dishes ?? []) : [];
  const hasPrepIndicator =
    !isPast && (Boolean(day.preparation) || mealDishes.some((dish) => Boolean(dish.preparation)));
  const isNonCooking = plan.kind === 'notCooking' || plan.kind === 'mystery';

  const showRightRail =
    (isHosting && !isPast) || (!isHosting && !isNonCooking && Boolean(recipeId)) || isDragSource;
  const showPivotButton =
    (isHostingChosen && !isPast && !day._isPending) ||
    (!isHosting && Boolean(recipeId) && !day._isPending);
  const showDragHandle = !isHostingChosen || !isPast;

  return (
    <>
      <div className="flex-1 min-w-0">
        {isHostingOpen ? (
          <HostingOpenMealBody
            plan={plan}
            isPast={isPast}
            onPivot={onPivot}
            onOpenHostingOverview={onOpenHostingOverview}
          />
        ) : isNonCooking ? (
          <NonCookingMealBody plan={plan} isPast={isPast} onPivot={onPivot} />
        ) : recipe && recipeId ? (
          <RecipeMealBody
            day={day}
            plan={plan}
            recipe={recipe}
            recipeId={recipeId}
            isWide={isWide}
            isPast={isPast}
            isHostingChosen={isHostingChosen}
            hasPrepIndicator={hasPrepIndicator}
            onViewRecipe={onViewRecipe}
          />
        ) : (
          <EmptyMealBody isWide={isWide} onPivot={onPivot} />
        )}
      </div>
      {showRightRail && (
        <div className="ml-1.5 -mr-2.5 pl-1 border-l border-chrome-line flex items-center self-stretch max-[360px]:mr-0 max-[360px]:self-end max-[360px]:border-l-0">
          {showPivotButton && (
            <motion.button
              initial={{ opacity: 0, scale: 0.8 }}
              animate={{ opacity: 1, scale: 1 }}
              whileTap={{ scale: 0.9 }}
              onClick={(e) => {
                e.stopPropagation();
                onPivot();
              }}
              className="flex min-h-12 min-w-12 items-center justify-center rounded-xl active:scale-90 transition-transform focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
              data-testid="change-recipe-button"
              title={t('planner.choosePathTitle', 'Change this recipe')}
              aria-label={t('planner.choosePathTitle', 'Change this recipe')}
            >
              <span
                aria-hidden="true"
                className="flex h-8 w-8 items-center justify-center rounded-xl bg-ochre-50 text-sunlight-ink"
              >
                <ArrowRightLeft size={16} />
              </span>
            </motion.button>
          )}
          {showDragHandle && <PlannerDragHandle start={startRecipeDrag} moveBySlot={moveBySlot} />}
        </div>
      )}
    </>
  );
}
