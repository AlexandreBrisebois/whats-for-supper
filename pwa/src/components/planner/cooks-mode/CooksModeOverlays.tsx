import { useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Sparkles, Utensils, X } from 'lucide-react';
import { useLocale } from '@/components/common/LocaleProvider';
import { HeroPhotoViewer } from '@/components/recipes/HeroPhotoViewer';
import { OriginalPhotosViewer } from '@/components/recipes/OriginalPhotosViewer';
import { RecipeDetailSheet } from '@/components/recipes/RecipeDetailSheet';
import { RecipeImportIssueSheet } from '@/components/recipes/RecipeImportIssueSheet';
import { Button } from '@/components/ui/button';
import { useDialogFocus } from '@/hooks/useDialogFocus';
import { useOverlayBackDismiss } from '@/hooks/useOverlayBackDismiss';
import type {
  IngredientContext,
  Recipe,
  RecipeImportIssueDraft,
  RecipeImportIssueReason,
} from '@/lib/api/recipes';
import { getImageUrl } from '@/lib/imageUtils';
import { formatSupperPlanDate } from '@/lib/planner/nonCooking';
import type { SupperDish } from '@/lib/planner/supperPlan';
import { t, tWithVars } from '@/locales';
import type { PostDishState } from './types';

export function CooksModeCelebrationOverlay({ showCelebration }: { showCelebration: boolean }) {
  const { locale } = useLocale();
  return (
    <AnimatePresence>
      {showCelebration && (
        <motion.div
          data-testid="cooks-mode-celebration"
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="absolute inset-0 flex flex-col items-center justify-center bg-cream z-10"
        >
          <Sparkles size={48} className="text-sunlight-ink mb-4" />
          <p className="font-heading text-3xl font-black text-ink-body">
            {t('cook.supperDoneTitle', "Supper's done!", locale)}
          </p>
          <p className="text-ink-muted mt-2 font-medium">
            {t('cook.supperDoneSubtitle', 'Nice work.', locale)}
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export interface CooksModeOverlaysProps {
  ingredientContext?: IngredientContext;
  recipeDetails: Recipe | null;
  activeRecipeId: string;
  supperDishes: SupperDish[];
  showDishesSheet: boolean;
  postDishState: PostDishState;
  showDetailId: string | null;
  editAnnouncement: string;
  reportContext: RecipeImportIssueReason | null;
  showOriginals: boolean;
  originalActionRef: RefObject<HTMLButtonElement | null>;
  showHeroPhoto: boolean;
  heroPhotoSrc: string | null;
  heroPhotoAlt: string;
  photoOpenRef: RefObject<HTMLButtonElement | null>;
  onCloseHeroPhoto: () => void;
  onSelectDish: (dish: SupperDish) => void;
  onCloseDishesSheet: () => void;
  onLeaveForNow: () => void;
  onCloseDetail: () => void;
  onCloseReport: () => void;
  onSaveImportIssue: (draft: RecipeImportIssueDraft) => Promise<void>;
  onResolveImportIssue: () => Promise<void>;
  onCloseOriginals: () => void;
}

function DishThumbnail({ image }: { image?: string | null }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const src = image ? getImageUrl(image) : null;
  const showImage = Boolean(src) && failedSrc !== src;
  return (
    <div className="relative flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-cream text-garden-ink">
      {showImage && src ? (
        <img
          src={src}
          alt=""
          onError={() => setFailedSrc(src)}
          className="h-full w-full object-cover"
        />
      ) : (
        <Utensils size={16} aria-hidden="true" />
      )}
    </div>
  );
}

function CooksModeDishesDialog({
  activeRecipeId,
  supperDishes,
  onSelectDish,
  onClose,
}: {
  activeRecipeId: string;
  supperDishes: SupperDish[];
  onSelectDish: (dish: SupperDish) => void;
  onClose: () => void;
}) {
  const { locale } = useLocale();
  const { panelRef, onKeyDown } = useDialogFocus(onClose);
  useOverlayBackDismiss({ onDismiss: onClose });

  return (
    <div
      className="fixed inset-0 z-[130] flex items-end justify-center bg-charcoal/45 p-4 backdrop-blur-sm sm:items-center"
      onClick={onClose}
    >
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cooks-mode-dishes-title"
        data-testid="cooks-mode-dishes-sheet"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-chrome-line bg-cream p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h3 id="cooks-mode-dishes-title" className="font-heading text-xl font-bold text-ink-body">
            {t('cook.dishesSheetTitle', 'Dishes in this supper', locale)}
          </h3>
          <button
            type="button"
            aria-label={t('common.close', 'Close', locale)}
            onClick={onClose}
            className="inline-flex h-12 w-12 items-center justify-center rounded-full border border-chrome-line bg-white text-ink-body hover:bg-charcoal-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
          >
            <X size={20} aria-hidden="true" />
          </button>
        </div>
        <ul className="flex flex-col gap-2">
          {supperDishes.map((dish, idx) => {
            const dishId = dish.recipe.id ?? `dish-${idx}`;
            const isCurrent = dish.recipe.id === activeRecipeId;
            const prepDate = dish.preparation?.preparedOn?.toString() ?? '';
            return (
              <li key={dishId}>
                <button
                  type="button"
                  data-testid={`cooks-mode-dish-option-${dishId}`}
                  aria-current={isCurrent ? 'true' : undefined}
                  onClick={() => {
                    onSelectDish(dish);
                    onClose();
                  }}
                  className={`flex min-h-12 w-full items-center gap-3 rounded-2xl border px-3 py-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body ${
                    isCurrent
                      ? 'border-hearth-line bg-terracotta-50 text-ink-body'
                      : 'border-chrome-line bg-white text-ink-body hover:bg-cream'
                  }`}
                >
                  <DishThumbnail image={dish.recipe.image} />
                  <div className="min-w-0 flex-1">
                    <p className="font-heading text-base font-bold text-ink-body break-words">
                      {dish.recipe.name || t('cook.untitledRecipe', 'Untitled Recipe', locale)}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs font-semibold">
                      {isCurrent && (
                        <span className="text-hearth-ink">
                          {t('cook.cookingNow', 'Cooking now', locale)}
                        </span>
                      )}
                      {prepDate && (
                        <span className="inline-flex items-center gap-1 text-garden-ink">
                          <Check size={12} aria-hidden="true" />
                          {tWithVars(
                            'cook.preparedOn',
                            'Prepared {{date}}',
                            {
                              date: formatSupperPlanDate(prepDate, locale),
                            },
                            locale
                          )}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}

function CooksModePostDishDialog({
  postDishState,
  remainingUnprepared,
  onSelectDish,
  onLeaveForNow,
}: {
  postDishState: NonNullable<PostDishState>;
  remainingUnprepared: SupperDish[];
  onSelectDish: (dish: SupperDish) => void;
  onLeaveForNow: () => void;
}) {
  const { locale } = useLocale();
  const { panelRef, onKeyDown } = useDialogFocus(onLeaveForNow);
  useOverlayBackDismiss({ onDismiss: onLeaveForNow });

  return (
    <div className="fixed inset-0 z-[130] flex items-end justify-center bg-charcoal/45 p-4 backdrop-blur-sm sm:items-center">
      <div
        ref={panelRef as React.RefObject<HTMLDivElement>}
        onKeyDown={onKeyDown}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cooks-mode-post-dish-title"
        data-testid="cooks-mode-post-dish-sheet"
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-3xl border border-chrome-line bg-cream p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] shadow-xl"
      >
        <h3
          id="cooks-mode-post-dish-title"
          className="font-heading text-xl font-bold text-ink-body break-words"
        >
          {postDishState.kind === 'already-prepared'
            ? tWithVars(
                'cook.dishAlreadyCooked',
                '{{dish}} is already cooked',
                {
                  dish: postDishState.dishName,
                },
                locale
              )
            : postDishState.kind === 'removed'
              ? tWithVars(
                  'cook.dishRemovedFromSupper',
                  "{{dish}} was removed from {{day}}'s supper",
                  {
                    dish: postDishState.dishName,
                    day: postDishState.supperDate
                      ? formatSupperPlanDate(postDishState.supperDate, locale)
                      : '',
                  },
                  locale
                )
              : tWithVars(
                  'cook.dishCompletedTitle',
                  '{{dish}} is done',
                  {
                    dish: postDishState.dishName,
                  },
                  locale
                )}
        </h3>
        {postDishState.kind === 'removed' && (
          <p className="mt-1 text-sm text-ink-muted">
            {t('cook.dishRemovedSavedHistory', 'We still saved that you cooked it.', locale)}
          </p>
        )}
        {remainingUnprepared.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-sm font-semibold text-ink-muted">
              {t('cook.whatsLeftTitle', "What's left for this supper", locale)}
            </p>
            <ul className="flex flex-col gap-2">
              {remainingUnprepared.map((dish, idx) => {
                const dishId = dish.recipe.id ?? `remaining-${idx}`;
                return (
                  <li key={dishId}>
                    <button
                      type="button"
                      data-testid={`cooks-mode-remaining-dish-${dishId}`}
                      onClick={() => onSelectDish(dish)}
                      className="flex min-h-12 w-full items-center gap-3 rounded-2xl border border-chrome-line bg-white px-3 py-2.5 text-left transition-colors hover:bg-terracotta-50 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink-body"
                    >
                      <DishThumbnail image={dish.recipe.image} />
                      <span className="min-w-0 flex-1 font-heading text-base font-bold text-ink-body break-words">
                        {dish.recipe.name || t('cook.untitledRecipe', 'Untitled Recipe', locale)}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        <div className="mt-5">
          <Button
            type="button"
            variant="secondary"
            data-testid="cooks-mode-leave-for-now"
            onClick={onLeaveForNow}
            className="min-h-12 w-full rounded-xl text-base font-semibold"
          >
            {t('cook.leaveForNow', 'Leave for now', locale)}
          </Button>
        </div>
      </div>
    </div>
  );
}

export function CooksModeOverlays({
  ingredientContext,
  recipeDetails,
  activeRecipeId,
  supperDishes,
  showDishesSheet,
  postDishState,
  showDetailId,
  editAnnouncement,
  reportContext,
  showOriginals,
  originalActionRef,
  showHeroPhoto,
  heroPhotoSrc,
  heroPhotoAlt,
  photoOpenRef,
  onCloseHeroPhoto,
  onSelectDish,
  onCloseDishesSheet,
  onLeaveForNow,
  onCloseDetail,
  onCloseReport,
  onSaveImportIssue,
  onResolveImportIssue,
  onCloseOriginals,
}: CooksModeOverlaysProps) {
  const remainingUnprepared = supperDishes.filter(
    (d) => d.recipe.id !== activeRecipeId && !d.preparation
  );

  return (
    <>
      {showDishesSheet && supperDishes.length > 1 && (
        <CooksModeDishesDialog
          activeRecipeId={activeRecipeId}
          supperDishes={supperDishes}
          onSelectDish={onSelectDish}
          onClose={onCloseDishesSheet}
        />
      )}

      {postDishState && (
        <CooksModePostDishDialog
          postDishState={postDishState}
          remainingUnprepared={remainingUnprepared}
          onSelectDish={onSelectDish}
          onLeaveForNow={onLeaveForNow}
        />
      )}

      {showDetailId && (
        <RecipeDetailSheet
          ingredientContext={ingredientContext}
          recipeId={showDetailId}
          onClose={onCloseDetail}
          onUseForDay={async () => {}}
        />
      )}
      <p className="sr-only" aria-live="polite">
        {editAnnouncement}
      </p>
      {reportContext && recipeDetails && (
        <RecipeImportIssueSheet
          issue={recipeDetails.importIssue ?? null}
          recipeId={recipeDetails.id}
          contextualReason={reportContext}
          canReportContentIssues={recipeDetails.canReimport}
          isReimporting={recipeDetails.importIssue?.isReimporting}
          reimportFailureMessage={recipeDetails.importIssue?.reimportFailureMessage}
          reimportFailureImportId={recipeDetails.importIssue?.reimportFailureImportId}
          onClose={onCloseReport}
          onSave={onSaveImportIssue}
          onResolve={onResolveImportIssue}
        />
      )}
      {showHeroPhoto && heroPhotoSrc && (
        <HeroPhotoViewer
          src={heroPhotoSrc}
          alt={heroPhotoAlt}
          returnFocus={photoOpenRef}
          onClose={onCloseHeroPhoto}
        />
      )}
      {showOriginals &&
        recipeDetails &&
        createPortal(
          <OriginalPhotosViewer
            recipeId={recipeDetails.id}
            imageCount={recipeDetails.imageCount}
            finishedDishIndex={recipeDetails.finishedDishIndex}
            modal
            onClose={() => {
              onCloseOriginals();
              requestAnimationFrame(() =>
                originalActionRef.current?.focus({ preventScroll: true })
              );
            }}
          />,
          document.body
        )}
    </>
  );
}
