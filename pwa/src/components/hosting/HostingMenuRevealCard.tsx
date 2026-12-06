'use client';

import { useId, useState } from 'react';
import { CalendarDays, ChevronDown, ChevronUp, Utensils, UtensilsCrossed } from 'lucide-react';
import type { Locale } from '@/lib/i18n';
import { resolveGuestHeroUrl, type HostingGuestMenu } from '@/lib/api/hosting-guest';
import { t, tWithVars } from '@/locales';
import { Button } from '@/components/ui/button';
import { formatHostingDate, resolveOccasionTitle } from './HostingGuestShell';
import {
  HostingDietaryRestrictionsField,
  isDietaryRestrictionsValid,
  normalizeDietaryRestrictions,
} from './HostingDietaryRestrictionsField';

export interface HostingMenuRevealCardProps {
  menu: HostingGuestMenu;
  occasionTitle: string;
  supperDate: string;
  dateChanged?: boolean;
  dietaryRestrictions: string | null;
  locale: Locale;
  onSaveDietaryRestrictions: (dietaryRestrictions: string | null) => Promise<void>;
}

export function HostingMenuRevealCard({
  menu,
  occasionTitle,
  supperDate,
  dateChanged = false,
  dietaryRestrictions,
  locale,
  onSaveDietaryRestrictions,
}: HostingMenuRevealCardProps) {
  const ingredientsId = useId();
  const baseDishListId = useId();
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [failedDishSrcs, setFailedDishSrcs] = useState<Record<string, boolean>>({});
  const [ingredientsOpen, setIngredientsOpen] = useState(false);
  const [openDishIds, setOpenDishIds] = useState<Record<string, boolean>>({});

  const [isEditingDietary, setIsEditingDietary] = useState(false);
  const [dietaryDraft, setDietaryDraft] = useState(dietaryRestrictions ?? '');
  const [isSavingDietary, setIsSavingDietary] = useState(false);
  const [dietarySaveFailed, setDietarySaveFailed] = useState(false);
  const [dietaryValidationError, setDietaryValidationError] = useState<string | null>(null);

  const title = resolveOccasionTitle(occasionTitle, locale);
  const formattedDate = formatHostingDate(supperDate, locale);
  const heroSrc = resolveGuestHeroUrl(menu.heroUrl);
  const showImage = Boolean(heroSrc && failedSrc !== heroSrc);
  const otherDishes = (menu.dishes ?? []).slice(1);

  const handleOpenDietaryEditor = () => {
    setDietaryDraft(dietaryRestrictions ?? '');
    setDietarySaveFailed(false);
    setDietaryValidationError(null);
    setIsEditingDietary(true);
  };

  const handleCancelDietaryEditor = () => {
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
    <div
      data-testid="hosting-menu-reveal"
      className="flex w-full min-w-0 flex-col gap-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]"
    >
      <article className="w-full min-w-0 overflow-hidden rounded-[2rem] border border-chrome-line bg-white shadow-card">
        <div className="relative aspect-[16/10] w-full overflow-hidden bg-charcoal-100">
          {showImage ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={heroSrc}
              alt={menu.title}
              onError={() => setFailedSrc(heroSrc)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div
              data-testid="hosting-menu-reveal-image-fallback"
              className="flex h-full w-full items-center justify-center bg-charcoal-100 text-icon-affordance"
            >
              <UtensilsCrossed size={40} aria-hidden="true" />
            </div>
          )}

          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/35 to-transparent" />

          <span
            data-testid="hosting-menu-reveal-badge"
            className="absolute bottom-3 left-3 inline-flex max-w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-full border border-chrome-line bg-cream px-3 py-1.5 text-xs font-extrabold text-ink-body shadow-sm"
          >
            <Utensils size={14} aria-hidden="true" className="shrink-0 text-hearth-ink" />
            <span className="truncate">
              {t('hostingGuest.menuReveal.badge', "Menu's in!", locale)}
            </span>
          </span>
        </div>

        <div className="p-5">
          <h1 className="font-heading text-2xl font-extrabold leading-tight text-ink-body break-words">
            {tWithVars(
              'hostingGuest.menuReveal.heading',
              "We're having {{title}}!",
              { title: menu.title },
              locale
            )}
          </h1>

          <p className="mt-2.5 text-sm font-bold text-ink-body break-words">{title}</p>

          <div className="mt-1.5 flex flex-wrap items-center gap-2 text-sm font-semibold text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              <CalendarDays size={15} aria-hidden="true" className="shrink-0" />
              <span>{formattedDate}</span>
            </span>

            {dateChanged && (
              <span
                data-testid="hosting-date-changed-badge"
                className="inline-flex items-center rounded-full border border-sunlight-line bg-ochre-100 px-2.5 py-0.5 text-xs font-bold text-sunlight-ink"
              >
                {t('hostingGuest.dateChanged', 'Date changed', locale)}
              </span>
            )}
          </div>

          <div className="mt-4 border-t border-chrome-line pt-2">
            <button
              type="button"
              aria-expanded={ingredientsOpen}
              aria-controls={ingredientsId}
              data-testid="hosting-menu-reveal-ingredients-toggle"
              onClick={() => setIngredientsOpen((prev) => !prev)}
              className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-sm font-bold text-hearth-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <span>
                {ingredientsOpen
                  ? t('hostingGuest.review.hideIngredients', 'Hide ingredients', locale)
                  : t('hostingGuest.review.viewIngredients', 'View ingredients', locale)}
              </span>
              {ingredientsOpen ? (
                <ChevronUp size={16} aria-hidden="true" />
              ) : (
                <ChevronDown size={16} aria-hidden="true" />
              )}
            </button>

            <div id={ingredientsId} hidden={!ingredientsOpen}>
              {ingredientsOpen && (
                <div
                  data-testid="hosting-menu-reveal-ingredients-list"
                  className="mt-1 border-t border-chrome-line pt-2.5 text-xs text-ink-body"
                >
                  {menu.ingredientLines.length > 0 ? (
                    <ul className="list-disc space-y-1 pl-4">
                      {menu.ingredientLines.map((line, index) => (
                        <li key={`${menu.recipeId}-ing-${index}`} className="break-words">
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
          </div>

          {otherDishes.length > 0 && (
            <div
              data-testid="hosting-menu-reveal-other-dishes"
              className="mt-4 border-t border-chrome-line pt-3.5"
            >
              <p className="text-xs font-bold text-ink-muted">
                {t('hostingGuest.menuReveal.alsoOnMenu', 'Also on the menu', locale)}
              </p>
              <ul className="mt-2 divide-y divide-chrome-line">
                {otherDishes.map((dish, dishIdx) => {
                  const dishId = dish.recipeId || `dish-${dishIdx}`;
                  const dishHero = resolveGuestHeroUrl(dish.heroUrl);
                  const showDishImage = Boolean(dishHero && !failedDishSrcs[dishHero]);
                  const isDishOpen = Boolean(openDishIds[dishId]);
                  const dishPanelId = `${baseDishListId}-${dishId}`;

                  return (
                    <li key={dishId} className="py-2.5 first:pt-1 last:pb-0">
                      <div className="flex items-center gap-3">
                        {showDishImage ? (
                          <div className="h-[40px] w-[40px] shrink-0 overflow-hidden rounded-xl border border-chrome-line bg-charcoal-100">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={dishHero}
                              alt=""
                              aria-hidden="true"
                              onError={() =>
                                setFailedDishSrcs((prev) => ({ ...prev, [dishHero]: true }))
                              }
                              className="h-full w-full object-cover"
                            />
                          </div>
                        ) : (
                          <span
                            data-testid={`hosting-menu-reveal-dish-fallback-${dishId}`}
                            aria-hidden="true"
                            className="flex h-[40px] w-[40px] shrink-0 items-center justify-center rounded-xl border border-chrome-line bg-cream text-garden-ink"
                          >
                            <UtensilsCrossed size={16} />
                          </span>
                        )}
                        <p className="min-w-0 flex-1 break-words font-heading text-base font-bold leading-snug text-ink-body">
                          {dish.title}
                        </p>
                      </div>

                      <div className="mt-1">
                        <button
                          type="button"
                          aria-expanded={isDishOpen}
                          aria-controls={dishPanelId}
                          data-testid={`hosting-menu-reveal-dish-ingredients-toggle-${dishId}`}
                          onClick={() =>
                            setOpenDishIds((prev) => ({ ...prev, [dishId]: !prev[dishId] }))
                          }
                          className="inline-flex min-h-12 items-center gap-1.5 rounded-xl px-1 text-xs font-bold text-hearth-ink hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
                        >
                          <span>
                            {isDishOpen
                              ? t('hostingGuest.review.hideIngredients', 'Hide ingredients', locale)
                              : t(
                                  'hostingGuest.review.viewIngredients',
                                  'View ingredients',
                                  locale
                                )}
                          </span>
                          {isDishOpen ? (
                            <ChevronUp size={15} aria-hidden="true" />
                          ) : (
                            <ChevronDown size={15} aria-hidden="true" />
                          )}
                        </button>

                        <div id={dishPanelId} hidden={!isDishOpen}>
                          {isDishOpen && (
                            <div
                              data-testid={`hosting-menu-reveal-dish-ingredients-list-${dishId}`}
                              className="mt-1 border-t border-chrome-line pt-2 text-xs text-ink-body"
                            >
                              {dish.ingredientLines.length > 0 ? (
                                <ul className="list-disc space-y-1 pl-4">
                                  {dish.ingredientLines.map((line, index) => (
                                    <li key={`${dishId}-ing-${index}`} className="break-words">
                                      {line}
                                    </li>
                                  ))}
                                </ul>
                              ) : (
                                <p className="text-ink-muted">
                                  {t(
                                    'hostingGuest.review.noIngredients',
                                    'No ingredients listed.',
                                    locale
                                  )}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </article>

      <section
        data-testid="hosting-menu-reveal-dietary"
        className="w-full min-w-0 rounded-2xl border border-chrome-line bg-white p-4 shadow-sm"
      >
        {isEditingDietary ? (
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
              testId="hosting-menu-reveal-dietary-field"
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={handleCancelDietaryEditor}
                disabled={isSavingDietary}
                className="min-h-12 px-4"
              >
                {t('hostingGuest.complete.dietaryCancel', 'Cancel', locale)}
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void handleSubmitDietary()}
                disabled={
                  isSavingDietary ||
                  (!dietaryRestrictions && normalizeDietaryRestrictions(dietaryDraft) === null)
                }
                data-testid="hosting-menu-reveal-dietary-save"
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
        ) : dietaryRestrictions ? (
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p
                data-testid="hosting-menu-reveal-dietary-summary"
                className="min-w-0 flex-1 break-words text-sm font-semibold text-ink-body"
              >
                {tWithVars(
                  'hostingGuest.complete.dietarySummary',
                  'Dietary restrictions: {{text}}',
                  { text: dietaryRestrictions },
                  locale
                )}
              </p>
              <button
                type="button"
                onClick={handleOpenDietaryEditor}
                data-testid="hosting-menu-reveal-dietary-edit"
                className="inline-flex min-h-12 min-w-12 shrink-0 items-center justify-center rounded-xl px-3 text-xs font-bold text-garden-ink hover:bg-sage-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
              >
                {t('hostingGuest.complete.dietaryEdit', 'Edit', locale)}
              </button>
            </div>
            <p className="text-xs font-medium text-garden-ink">
              {t('hostingGuest.complete.dietaryHelper', 'Only the hosts see this.', locale)}
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            <button
              type="button"
              onClick={handleOpenDietaryEditor}
              data-testid="hosting-menu-reveal-dietary-add"
              className="flex min-h-12 w-full min-w-0 items-center justify-center rounded-2xl border border-garden-line bg-sage-50 px-4 py-3 text-sm font-bold text-garden-ink transition-colors hover:bg-sage-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-body"
            >
              <span className="break-words">
                {t('hostingGuest.menuReveal.addDietary', 'Add dietary restrictions', locale)}
              </span>
            </button>
            <p className="text-xs font-medium text-garden-ink">
              {t('hostingGuest.complete.dietaryHelper', 'Only the hosts see this.', locale)}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
