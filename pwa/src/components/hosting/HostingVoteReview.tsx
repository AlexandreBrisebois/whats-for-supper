'use client';

import { useState } from 'react';
import { Check, ChevronDown, ChevronUp, Heart, Smartphone, X } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import type { HostingGuestDish, HostingGuestVoteChoice } from '@/lib/api/hosting-guest';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import {
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from './HostingDietaryRestrictionsField';

export interface HostingVoteReviewProps {
  guestName: string;
  dietaryRestrictions: string | null;
  dishes: HostingGuestDish[];
  newDishIds: string[];
  savingBanner?: boolean;
  locale: Locale;
  onSaveDietaryRestrictions: (dietaryRestrictions: string | null) => Promise<void>;
  onUpdateVote: (recipeId: string, vote: HostingGuestVoteChoice) => void;
  onVoteNewDishes: () => void;
  onPassThePhone: () => void;
}

export function HostingVoteReview({
  guestName,
  dietaryRestrictions,
  dishes,
  newDishIds,
  savingBanner = false,
  locale,
  onSaveDietaryRestrictions,
  onUpdateVote,
  onVoteNewDishes,
  onPassThePhone,
}: HostingVoteReviewProps) {
  const [mode, setMode] = useState<'wrapUp' | 'review'>('wrapUp');
  const [isEditingDietary, setIsEditingDietary] = useState(false);
  const [dietaryDraft, setDietaryDraft] = useState(dietaryRestrictions ?? '');
  const [isSavingDietary, setIsSavingDietary] = useState(false);
  const [dietarySaveFailed, setDietarySaveFailed] = useState(false);
  const [dietaryValidationError, setDietaryValidationError] = useState<string | null>(null);
  const [expandedIngredients, setExpandedIngredients] = useState<Record<string, boolean>>({});

  const showDietaryForm = !dietaryRestrictions || isEditingDietary;

  const handleOpenDietaryEdit = () => {
    setDietaryDraft(dietaryRestrictions ?? '');
    setDietarySaveFailed(false);
    setDietaryValidationError(null);
    setIsEditingDietary(true);
  };

  const handleCancelDietaryEdit = () => {
    setDietaryDraft(dietaryRestrictions ?? '');
    setDietarySaveFailed(false);
    setDietaryValidationError(null);
    setIsEditingDietary(false);
  };

  const handleSubmitDietary = async () => {
    if (isSavingDietary) return;
    if (!isDietaryRestrictionsValid(dietaryDraft)) {
      setDietaryValidationError(
        t(
          'hostingGuest.complete.dietaryTooLong',
          'Keep dietary restrictions under 200 characters',
          locale
        )
      );
      return;
    }

    setDietaryValidationError(null);
    setDietarySaveFailed(false);
    setIsSavingDietary(true);
    try {
      await onSaveDietaryRestrictions(normalizeDietaryRestrictions(dietaryDraft));
      setIsEditingDietary(false);
    } catch {
      setDietarySaveFailed(true);
    } finally {
      setIsSavingDietary(false);
    }
  };

  const toggleIngredients = (recipeId: string) => {
    setExpandedIngredients((prev) => ({
      ...prev,
      [recipeId]: !prev[recipeId],
    }));
  };

  if (mode === 'review') {
    return (
      <section
        data-testid="hosting-vote-review-list"
        className="flex w-full min-w-0 flex-col gap-4"
      >
        <h1 className="font-heading text-xl font-extrabold text-ink-body break-words">
          {tWithVars(
            'hostingGuest.review.heading',
            'My votes · {{name}}',
            { name: guestName },
            locale
          )}
        </h1>

        {savingBanner && (
          <div
            role="status"
            aria-live="polite"
            data-testid="hosting-saving-banner"
            className="rounded-full border border-sunlight-line bg-ochre-100 px-4 py-1.5 text-center text-xs font-semibold text-sunlight-ink"
          >
            {t('hostingGuest.voting.savingBanner', "Saving your picks… we'll keep trying", locale)}
          </div>
        )}

        <div className="flex flex-col gap-3">
          {dishes.map((dish) => {
            const isLiked = dish.myVote === 'like';
            const isPassed = dish.myVote === 'pass';
            const isExpanded = Boolean(expandedIngredients[dish.recipeId]);

            return (
              <article
                key={dish.recipeId}
                data-testid={`review-dish-${dish.recipeId}`}
                className="rounded-2xl border border-chrome-line bg-white p-4 shadow-sm"
              >
                <h2 className="font-heading text-base font-extrabold text-ink-body break-words">
                  {dish.title}
                </h2>

                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    aria-pressed={isLiked}
                    data-testid={`review-like-${dish.recipeId}`}
                    onClick={() => onUpdateVote(dish.recipeId, 'like')}
                    className={`flex min-h-12 min-w-0 items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
                      isLiked
                        ? 'border-garden-line bg-sage-50 text-garden-ink'
                        : 'border-chrome-line bg-white text-ink-body hover:bg-sage-50/50'
                    }`}
                  >
                    <Heart
                      size={16}
                      aria-hidden="true"
                      className="shrink-0"
                      fill={isLiked ? 'currentColor' : 'none'}
                    />
                    <span className="truncate">
                      {isLiked
                        ? t('hostingGuest.review.liked', 'Liked', locale)
                        : t('hostingGuest.review.like', 'Like', locale)}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={isPassed}
                    data-testid={`review-pass-${dish.recipeId}`}
                    onClick={() => onUpdateVote(dish.recipeId, 'pass')}
                    className={`flex min-h-12 min-w-0 items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body ${
                      isPassed
                        ? 'border-hearth-line bg-terracotta-50 text-hearth-ink'
                        : 'border-chrome-line bg-white text-ink-body hover:bg-terracotta-50/40'
                    }`}
                  >
                    <X size={16} aria-hidden="true" className="shrink-0" />
                    <span className="truncate">
                      {isPassed
                        ? t('hostingGuest.review.passed', 'Passed', locale)
                        : t('hostingGuest.review.pass', 'Pass', locale)}
                    </span>
                  </button>
                </div>

                <div className="mt-2">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    data-testid={`review-ingredients-toggle-${dish.recipeId}`}
                    onClick={() => toggleIngredients(dish.recipeId)}
                    className="inline-flex min-h-12 items-center gap-1.5 text-xs font-bold text-hearth-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                  >
                    <span>
                      {isExpanded
                        ? t('hostingGuest.review.hideIngredients', 'Hide ingredients', locale)
                        : t('hostingGuest.review.viewIngredients', 'View ingredients', locale)}
                    </span>
                    {isExpanded ? (
                      <ChevronUp size={15} aria-hidden="true" />
                    ) : (
                      <ChevronDown size={15} aria-hidden="true" />
                    )}
                  </button>

                  {isExpanded && (
                    <div
                      data-testid={`review-ingredients-list-${dish.recipeId}`}
                      className="mt-1 border-t border-chrome-line pt-2 text-xs text-ink-body"
                    >
                      {dish.ingredientLines.length > 0 ? (
                        <ul className="list-disc space-y-1 pl-4">
                          {dish.ingredientLines.map((line, index) => (
                            <li key={`${dish.recipeId}-ing-${index}`} className="break-words">
                              {line}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="text-ink-muted">
                          {t('hostingGuest.review.noIngredients', 'No ingredients listed.', locale)}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        <Button
          type="button"
          variant="primary"
          fullWidth
          onClick={() => setMode('wrapUp')}
          data-testid="hosting-review-done"
          className="gap-2"
        >
          <Check size={16} aria-hidden="true" />
          <span>{t('hostingGuest.review.done', 'Done', locale)}</span>
        </Button>
      </section>
    );
  }

  const newDishText =
    newDishIds.length === 1
      ? t('hostingGuest.complete.newDishOne', '1 new dish to vote on', locale)
      : tWithVars(
          'hostingGuest.complete.newDishOther',
          '{{count}} new dishes to vote on',
          { count: newDishIds.length },
          locale
        );

  const dietaryInlineError =
    dietaryValidationError ??
    (dietarySaveFailed
      ? t(
          'hostingGuest.complete.dietarySaveError',
          "Couldn't save your dietary restrictions right now.",
          locale
        )
      : null);

  return (
    <section
      data-testid="hosting-vote-complete"
      className="flex w-full min-w-0 flex-col gap-4 rounded-[1.75rem] border border-chrome-line bg-white p-6 shadow-card"
    >
      <div className="flex flex-col items-center text-center">
        <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border-2 border-garden-ink bg-sage-50 text-garden-ink">
          <Check size={22} aria-hidden="true" />
        </div>
        <h1 className="font-heading text-2xl font-extrabold text-ink-body break-words">
          {tWithVars(
            'hostingGuest.complete.title',
            'Thanks, {{name}}!',
            { name: guestName },
            locale
          )}
        </h1>
        <p className="mt-1.5 text-sm text-ink-muted">
          {t(
            'hostingGuest.complete.body',
            'The hosts will pick the menu. Check back on this link to see it.',
            locale
          )}
        </p>

        {savingBanner && (
          <div
            role="status"
            aria-live="polite"
            data-testid="hosting-saving-banner"
            className="mt-3 rounded-full border border-sunlight-line bg-ochre-100 px-4 py-1.5 text-xs font-semibold text-sunlight-ink"
          >
            {t('hostingGuest.voting.savingBanner', "Saving your picks… we'll keep trying", locale)}
          </div>
        )}
      </div>

      <div
        data-testid="hosting-guest-dietary-section"
        className="rounded-2xl border border-chrome-line bg-cream/60 p-4"
      >
        {showDietaryForm ? (
          <div className="space-y-3">
            <HostingDietaryRestrictionsField
              value={dietaryDraft}
              onChange={(next) => {
                setDietaryDraft(next);
                setDietarySaveFailed(false);
                if (dietaryValidationError && isDietaryRestrictionsValid(next)) {
                  setDietaryValidationError(null);
                }
              }}
              label={t('hostingGuest.complete.dietaryPrompt', 'Any dietary restrictions?', locale)}
              placeholder={t(
                'hostingGuest.complete.dietaryPlaceholder',
                'e.g. no peanuts, easy on the spice',
                locale
              )}
              helperText={t(
                'hostingGuest.complete.dietaryHelper',
                'Only the hosts see this.',
                locale
              )}
              error={dietaryInlineError}
              disabled={isSavingDietary}
              testId="hosting-wrapup-dietary-field"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {Boolean(dietaryRestrictions) && (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleCancelDietaryEdit}
                  disabled={isSavingDietary}
                  className="min-h-12 px-4"
                >
                  {t('hostingGuest.complete.dietaryCancel', 'Cancel', locale)}
                </Button>
              )}
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleSubmitDietary()}
                disabled={
                  isSavingDietary ||
                  (!dietaryRestrictions && normalizeDietaryRestrictions(dietaryDraft) === null)
                }
                data-testid="hosting-wrapup-dietary-save"
                className="min-h-12 px-4"
              >
                {isSavingDietary
                  ? t('hostingGuest.complete.dietarySaving', 'Saving…', locale)
                  : dietarySaveFailed
                    ? t('hostingGuest.tryAgain', 'Try again', locale)
                    : t('hostingGuest.complete.dietarySave', 'Save', locale)}
              </Button>
            </div>
          </div>
        ) : (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p
                data-testid="hosting-wrapup-dietary-summary"
                className="min-w-0 break-words text-sm font-semibold text-ink-body"
              >
                {tWithVars(
                  'hostingGuest.complete.dietarySummary',
                  'Dietary restrictions: {{text}}',
                  { text: dietaryRestrictions ?? '' },
                  locale
                )}
              </p>
              <button
                type="button"
                onClick={handleOpenDietaryEdit}
                data-testid="hosting-wrapup-dietary-edit"
                className="inline-flex min-h-12 min-w-12 items-center justify-center rounded-xl px-3 text-xs font-bold text-garden-ink hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingGuest.complete.dietaryEdit', 'Edit', locale)}
              </button>
            </div>
            <p className="text-xs font-medium text-garden-ink">
              {t('hostingGuest.complete.dietaryHelper', 'Only the hosts see this.', locale)}
            </p>
          </div>
        )}
      </div>

      {newDishIds.length > 0 && (
        <div
          data-testid="hosting-new-dishes-prompt"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sunlight-line bg-ochre-100 px-4 py-3"
        >
          <p className="min-w-0 flex-1 break-words text-sm font-bold text-sunlight-ink">
            {newDishText}
          </p>
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={onVoteNewDishes}
            data-testid="hosting-vote-new-dishes"
            className="min-h-12 min-w-20 px-5"
          >
            {t('hostingGuest.complete.voteNewDishes', 'Vote', locale)}
          </Button>
        </div>
      )}

      <div className="flex flex-col gap-3">
        <Button
          type="button"
          variant="secondary"
          fullWidth
          onClick={() => setMode('review')}
          data-testid="hosting-review-votes-btn"
        >
          {t('hostingGuest.complete.reviewVotes', 'Review & edit my votes', locale)}
        </Button>

        <button
          type="button"
          onClick={onPassThePhone}
          data-testid="hosting-pass-the-phone-btn"
          className="flex min-h-12 w-full min-w-0 items-center justify-center gap-2 rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-sm font-bold text-garden-ink transition-colors hover:bg-sage-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
        >
          <Smartphone size={18} aria-hidden="true" className="shrink-0" />
          <span className="break-words">
            {t('hostingGuest.complete.passThePhone', 'Pass the phone', locale)}
          </span>
        </button>
      </div>
    </section>
  );
}
